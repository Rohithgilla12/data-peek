import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { ConnectionConfig, EditOperation, EditResult } from '@shared/index'

type Handler = (event: unknown, args: unknown) => Promise<{ success: boolean; data: EditResult }>

const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, Handler>() }))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) }
}))
vi.mock('../lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))
vi.mock('../audit-service', () => ({ recordAudit: vi.fn() }))

import { SQLiteAdapter } from '../adapters/sqlite-adapter'
vi.mock('../db-adapter', () => ({ getAdapter: () => new SQLiteAdapter() }))

import { registerQueryHandlers } from '../ipc/query-handlers'

// better-sqlite3 is compiled for Electron's ABI; under plain node the whole
// suite skips. Run for real via `pnpm test:electron`, where a failed load is an error.
const sqliteAvailable = (() => {
  try {
    new Database(':memory:').close()
    return true
  } catch (error) {
    if (process.versions.electron) throw error
    return false
  }
})()

const update = (key: number): EditOperation => ({
  type: 'update',
  id: `update-${key}`,
  primaryKeys: [{ column: 'id', value: key, dataType: 'integer' }],
  changes: [{ column: 'body', oldValue: 'original', newValue: 'edited', dataType: 'text' }],
  originalRow: { id: key }
})

const remove = (key: number): EditOperation => ({
  type: 'delete',
  id: `delete-${key}`,
  primaryKeys: [{ column: 'id', value: key, dataType: 'integer' }],
  originalRow: { id: key }
})

describe.skipIf(!sqliteAvailable)('db:execute when an edit matches no row', () => {
  let dir: string
  let config: ConnectionConfig

  function exec(sql: string): void {
    const db = new Database(config.database)
    db.exec(sql)
    db.close()
  }

  function readRows(): unknown[] {
    const db = new Database(config.database)
    const rows = db.prepare('SELECT id, body FROM notes ORDER BY id').raw().all()
    db.close()
    return rows
  }

  async function save(...operations: EditOperation[]): Promise<EditResult> {
    const context = { schema: 'main', table: 'notes', primaryKeyColumns: ['id'], columns: [] }
    return (await handlers.get('db:execute')!(null, { config, batch: { context, operations } }))
      .data
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sqlite-edit-row-lookup-'))
    config = {
      id: 'test-connection',
      name: 'Test SQLite',
      host: '',
      port: 0,
      database: join(dir, 'test.db'),
      dbType: 'sqlite',
      dstPort: 0
    }
    exec(`
      CREATE TABLE notes (
        id INTEGER PRIMARY KEY,
        body TEXT,
        parent_id INTEGER REFERENCES notes (id) ON DELETE CASCADE
      );
      INSERT INTO notes VALUES (1, 'original', NULL), (2, 'original', 1);
    `)
    handlers.clear()
    registerQueryHandlers()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it.each([
    ['update', update(99)],
    ['delete', remove(99)]
  ])('reports an error for the %s and saves nothing else in the batch', async (_, operation) => {
    const result = await save(update(1), operation)

    expect(result.success).toBe(false)
    expect(result.errors?.[0].message).toMatch(/^Statement #2 matched no row/)
    expect(readRows()).toEqual([
      [1, 'original'],
      [2, 'original']
    ])
  })

  it('does not report success for deleting row 1 and a missing row 99', async () => {
    const result = await save(remove(1), remove(99))

    expect(result.success).toBe(false)
    expect(result.errors?.[0].message).toMatch(/^Statement #2 matched no row/)
    expect(readRows()).toHaveLength(2)
  })

  it('accepts a delete that a trigger turns into a soft delete', async () => {
    exec(`
      CREATE TRIGGER soft_delete BEFORE DELETE ON notes BEGIN
        UPDATE notes SET body = 'deleted' WHERE id = OLD.id;
        SELECT RAISE(IGNORE);
      END;
    `)

    expect((await save(remove(1))).success).toBe(true)
    expect(readRows()).toEqual([
      [1, 'deleted'],
      [2, 'original']
    ])
  })

  it('accepts deleting a row together with one that its delete cascades to', async () => {
    expect((await save(remove(1), remove(2))).success).toBe(true)
    expect(readRows()).toEqual([])
  })
})
