import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { ConnectionConfig, EditContext, EditOperation } from '@shared/index'
import { SQLiteAdapter } from '../adapters/sqlite-adapter'
import { buildQuery } from '../sql-builder'

// better-sqlite3 is compiled for Electron's ABI; under plain node the whole
// suite skips. Run for real via `pnpm test:electron`.
const sqliteAvailable = (() => {
  try {
    new Database(':memory:').close()
    return true
  } catch {
    return false
  }
})()

// Neighbouring ids that all round to 1790000000000000000 as a JS number.
const IDS = ['1790000000000000000', '1790000000000000001', '1790000000000000002']

describe.skipIf(!sqliteAvailable)('SQLiteAdapter integers past 2^53', () => {
  let dir: string
  let config: ConnectionConfig
  const adapter = new SQLiteAdapter()
  const context: EditContext = {
    schema: 'main',
    table: 'messages',
    primaryKeyColumns: ['id'],
    columns: []
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sqlite-big-integers-'))
    config = {
      id: 'test-connection',
      name: 'Test SQLite',
      host: '',
      port: 0,
      database: join(dir, 'test.db'),
      dbType: 'sqlite',
      dstPort: 0
    }
    const db = new Database(config.database)
    db.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT)')
    for (const id of IDS) db.exec(`INSERT INTO messages VALUES (${id}, 'original')`)
    db.close()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function readMessages(): Promise<Record<string, unknown>[]> {
    return (await adapter.query(config, 'SELECT id, body FROM messages ORDER BY id')).rows
  }

  async function apply(operation: EditOperation): Promise<number> {
    const statement = buildQuery(operation, context, 'sqlite')
    return (await adapter.executeTransaction(config, [statement])).rowsAffected
  }

  it('returns them exactly from every read path', async () => {
    const sql = 'SELECT id FROM messages ORDER BY id'
    const expected = IDS.map((id) => ({ id }))

    expect((await adapter.query(config, sql)).rows).toEqual(expected)
    expect((await adapter.queryReadOnly(config, sql)).rows).toEqual(expected)
    expect((await adapter.queryMultiple(config, sql)).results[0].rows).toEqual(expected)
  })

  it('keeps integers that fit, reals, text and NULL as they were', async () => {
    const { rows } = await adapter.query(
      config,
      `SELECT 42 AS small, 9007199254740991 AS max_safe, -9007199254740991 AS min_safe,
              9007199254740992 AS above, -9007199254740992 AS below,
              1.5 AS real, 'x' AS text, NULL AS empty`
    )

    expect(rows).toEqual([
      {
        small: 42,
        max_safe: Number.MAX_SAFE_INTEGER,
        min_safe: Number.MIN_SAFE_INTEGER,
        above: '9007199254740992',
        below: '-9007199254740992',
        real: 1.5,
        text: 'x',
        empty: null
      }
    ])
  })

  it('reports the exact rowid of an insert', async () => {
    const { results } = await adapter.queryMultiple(
      config,
      "INSERT INTO messages VALUES (1790000000000000003, 'new')"
    )

    expect(results[0].rows).toEqual([{ changes: 1, lastInsertRowid: '1790000000000000003' }])
  })

  it('updates only the row whose key was read', async () => {
    const row = (await readMessages())[1]
    const affected = await apply({
      type: 'update',
      id: 'op',
      primaryKeys: [{ column: 'id', value: row.id, dataType: 'integer' }],
      changes: [{ column: 'body', oldValue: 'original', newValue: 'edited', dataType: 'text' }],
      originalRow: row
    })

    expect(affected).toBe(1)
    expect((await readMessages()).map((r) => r.body)).toEqual(['original', 'edited', 'original'])
  })

  it('deletes only the row whose key was read', async () => {
    const row = (await readMessages())[1]
    const affected = await apply({
      type: 'delete',
      id: 'op',
      primaryKeys: [{ column: 'id', value: row.id, dataType: 'integer' }],
      originalRow: row
    })

    expect(affected).toBe(1)
    expect((await readMessages()).map((r) => r.id)).toEqual([IDS[0], IDS[2]])
  })

  describe('keys in a column with no declared type', () => {
    const [FIRST, SECOND, THIRD] = IDS

    function seedUntyped(...keys: string[]): void {
      const db = new Database(config.database)
      db.exec('DROP TABLE messages; CREATE TABLE messages (id PRIMARY KEY, body TEXT)')
      for (const key of keys) db.exec(`INSERT INTO messages VALUES (${key}, 'original')`)
      db.close()
    }

    const update = (value: unknown): EditOperation => ({
      type: 'update',
      id: 'op',
      primaryKeys: [{ column: 'id', value, dataType: 'text' }],
      changes: [{ column: 'body', oldValue: 'original', newValue: 'edited', dataType: 'text' }],
      originalRow: { id: value, body: 'original' }
    })

    const remove = (value: unknown): EditOperation => ({
      type: 'delete',
      id: 'op',
      primaryKeys: [{ column: 'id', value, dataType: 'text' }],
      originalRow: { id: value, body: 'original' }
    })

    it('updates only the row whose integer key was read', async () => {
      seedUntyped(FIRST, SECOND, THIRD)
      const row = (await readMessages())[1]

      expect(await apply(update(row.id))).toBe(1)
      expect((await readMessages()).map((r) => r.body)).toEqual(['original', 'edited', 'original'])
    })

    it('deletes only the row whose integer key was read', async () => {
      seedUntyped(FIRST, SECOND, THIRD)
      const row = (await readMessages())[1]

      expect(await apply(remove(row.id))).toBe(1)
      expect((await readMessages()).map((r) => r.id)).toEqual([FIRST, THIRD])
    })

    it.each([
      ['the digits of a large integer', SECOND],
      ['a large integer with a leading zero', `0${SECOND}`],
      ['more digits than SQLite can store as an integer', '99999999999999999999']
    ])('still matches a text key that holds %s', async (_, key) => {
      seedUntyped(`'${key}'`, FIRST)

      expect(await apply(update(key))).toBe(1)
      expect(await readMessages()).toEqual([
        { id: FIRST, body: 'original' },
        { id: key, body: 'edited' }
      ])
    })

    it('does not match an integer key from text with a leading zero', async () => {
      seedUntyped(SECOND)

      expect(await apply(update(`0${SECOND}`))).toBe(0)
    })

    it.each([
      ['update', update],
      ['delete', remove]
    ])(
      'refuses to %s when the key matches both an integer and a text key',
      async (_, operation) => {
        seedUntyped(SECOND, `'${SECOND}'`)

        await expect(apply(operation(SECOND))).rejects.toThrow(/more than one row/)
        expect((await readMessages()).map((r) => r.body)).toEqual(['original', 'original'])
      }
    )

    it('refuses to update when a constraint would skip one of the two matching rows', async () => {
      const db = new Database(config.database)
      db.exec(`DROP TABLE messages;
        CREATE TABLE messages (id PRIMARY KEY, body TEXT UNIQUE ON CONFLICT IGNORE);
        INSERT INTO messages VALUES (${SECOND}, 'integer'), ('${SECOND}', 'text')`)
      db.close()

      await expect(apply(update(SECOND))).rejects.toThrow(/more than one row/)
      expect((await readMessages()).map((r) => r.body)).toEqual(['integer', 'text'])
    })
  })
})
