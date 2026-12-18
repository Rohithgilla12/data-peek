import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { ConnectionConfig } from '@shared/index'
import { SQLiteAdapter } from '../adapters/sqlite-adapter'

// Plain Node can skip an incompatible native binding. Electron runs this
// suite explicitly through pnpm test:electron and requires the binding.
const sqliteAvailable = (() => {
  try {
    new Database(':memory:').close()
    return true
  } catch (error) {
    if (process.env.ELECTRON_RUN_AS_NODE === '1') throw error
    return false
  }
})()

describe.skipIf(!sqliteAvailable)('SQLiteAdapter.queryMultiple row detection', () => {
  let dir: string
  let config: ConnectionConfig
  const adapter = new SQLiteAdapter()

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sqlite-query-multiple-'))
    const dbPath = join(dir, 'test.db')
    config = {
      id: 'test-connection',
      name: 'Test SQLite',
      host: '',
      port: 0,
      database: dbPath,
      dbType: 'sqlite',
      dstPort: 0
    }
    const db = new Database(dbPath)
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        age INTEGER
      );
      INSERT INTO users (name, email, age) VALUES
        ('Alice', 'alice@example.com', 30),
        ('Bob', 'bob@example.com', 25),
        ('Charlie', 'charlie@example.com', 35);
    `)
    db.close()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('returns rows for a SELECT that follows a comment', async () => {
    const result = await adapter.queryMultiple(
      config,
      '-- every user\nSELECT name FROM users ORDER BY id'
    )

    expect(result.results[0].isDataReturning).toBe(true)
    expect(result.results[0].rows.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Charlie'])
  })

  it('runs a data-modifying CTE as a write', async () => {
    const result = await adapter.queryMultiple(
      config,
      "WITH ids AS (SELECT id FROM users WHERE name = 'Bob') UPDATE users SET age = 26 WHERE id IN (SELECT id FROM ids)"
    )

    expect(result.results[0].isDataReturning).toBe(false)
    expect(result.results[0].rowCount).toBe(1)
  })

  it('runs a write whose text contains the word RETURNING as a write', async () => {
    const result = await adapter.queryMultiple(
      config,
      "INSERT INTO users (name, email) VALUES ('RETURNING', 'returning@test.com')"
    )

    expect(result.results[0].isDataReturning).toBe(false)
    expect(result.results[0].rowCount).toBe(1)
  })

  it('runs a PRAGMA assignment that returns no rows', async () => {
    const result = await adapter.queryMultiple(config, 'PRAGMA user_version = 3')

    expect(result.results[0].isDataReturning).toBe(false)
  })
})
