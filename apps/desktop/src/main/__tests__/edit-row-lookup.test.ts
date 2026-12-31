import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ConnectionConfig, EditOperation, EditResult } from '@shared/index'

type Handler = (event: unknown, args: unknown) => Promise<{ success: boolean; data: EditResult }>

const { handlers, recordAudit, queryInTransaction, pg, mysql, mssql } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  recordAudit: vi.fn(),
  queryInTransaction: vi.fn(),
  pg: vi.fn(),
  mysql: vi.fn(),
  mssql: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) }
}))
vi.mock('../db-adapter', () => ({ getAdapter: () => ({ queryInTransaction }) }))
vi.mock('../audit-service', () => ({ recordAudit }))
vi.mock('../lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))

type Run = (client: unknown) => unknown
vi.mock('../adapters/pg-pool-manager', () => ({
  withPgTransaction: (_: unknown, run: Run) => run({ query: pg })
}))
vi.mock('../adapters/mysql-pool-manager', () => ({
  withMySQLTransaction: (_: unknown, run: Run) => run({ execute: mysql })
}))
vi.mock('../adapters/mssql-pool-manager', () => ({
  withMSSQLTransaction: (_: unknown, run: Run) => run({})
}))
vi.mock('mssql', async (importOriginal) => {
  class Request {
    input = vi.fn()
    query = mssql
  }
  const actual = (await importOriginal<{ default: object }>()).default
  return { default: { ...actual, Request } }
})

import { registerQueryHandlers } from '../ipc/query-handlers'
import { PostgresAdapter } from '../adapters/postgres-adapter'
import { MySQLAdapter } from '../adapters/mysql-adapter'
import { MSSQLAdapter } from '../adapters/mssql-adapter'

const config = { id: 'c1', name: 'local', dbType: 'postgresql' } as unknown as ConnectionConfig

beforeEach(() => {
  vi.resetAllMocks()
})

describe('executeTransaction row lookup', () => {
  const statement = {
    sql: 'DELETE FROM t WHERE id = 1',
    params: [1],
    rowLookup: { sql: 'SELECT 1 FROM t WHERE id = 1', params: [1], error: 'no such row' }
  }
  const drivers = {
    postgresql: {
      adapter: new PostgresAdapter(),
      query: pg,
      affected: (n: number) => ({ rowCount: n, rows: [] }),
      found: (rows: unknown[]) => ({ rowCount: rows.length, rows })
    },
    mysql: {
      adapter: new MySQLAdapter(),
      query: mysql,
      affected: (n: number) => [{ affectedRows: n }],
      found: (rows: unknown[]) => [rows]
    },
    mssql: {
      adapter: new MSSQLAdapter(),
      query: mssql,
      affected: (n: number) => ({ rowsAffected: [n] }),
      found: (rows: unknown[]) => ({ recordset: rows })
    }
  }

  describe.each(Object.entries(drivers))('%s', (_, { adapter, query, affected, found }) => {
    it('fails when no row was affected and none has the key', async () => {
      query.mockResolvedValueOnce(affected(0)).mockResolvedValueOnce(found([]))
      await expect(adapter.executeTransaction(config, [statement])).rejects.toThrow('no such row')
    })

    it('accepts no affected row when the row is there', async () => {
      query.mockResolvedValueOnce(affected(0)).mockResolvedValueOnce(found([{ one: 1 }]))
      await expect(adapter.executeTransaction(config, [statement])).resolves.toBeDefined()
    })

    it('does not look for the row when one was affected', async () => {
      query.mockResolvedValueOnce(affected(1))
      await adapter.executeTransaction(config, [statement])
      expect(query).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    ['a trigger reported its own zero first', [0, 1]],
    ['NOCOUNT hides the counts', []]
  ])('does not look for the row on SQL Server when %s', async (_, rowsAffected) => {
    mssql.mockResolvedValueOnce({ rowsAffected })
    await new MSSQLAdapter().executeTransaction(config, [statement])
    expect(mssql).toHaveBeenCalledTimes(1)
  })

  // An AFTER trigger that writes a log row puts its own count ahead of the statement's
  it('looks for the row on SQL Server when the statement itself reports 0 after a trigger count', async () => {
    mssql.mockResolvedValueOnce({ rowsAffected: [1, 0] }).mockResolvedValueOnce({ recordset: [] })
    await expect(new MSSQLAdapter().executeTransaction(config, [statement])).rejects.toThrow(
      'no such row'
    )
  })
})

describe('executeTransaction looks up the rows of deletes first', () => {
  const remove = (key: number) => ({
    sql: `DELETE FROM t WHERE id = ${key}`,
    params: [key],
    rowLookup: {
      sql: `SELECT 1 FROM t WHERE id = ${key}`,
      params: [key],
      error: `no row ${key}`,
      before: true
    }
  })
  const drivers = [
    ['postgresql', new PostgresAdapter(), pg, (n: number) => ({ rowCount: n, rows: [] })],
    ['mysql', new MySQLAdapter(), mysql, (n: number) => [{ affectedRows: n }]],
    ['mssql', new MSSQLAdapter(), mssql, (n: number) => ({ rowsAffected: [n], recordset: [] })]
  ] as const
  const found = {
    postgresql: { rowCount: 1, rows: [{ one: 1 }] },
    mysql: [[{ one: 1 }]],
    mssql: { recordset: [{ one: 1 }] }
  }
  const missing = {
    postgresql: { rowCount: 0, rows: [] },
    mysql: [[]],
    mssql: { recordset: [] }
  }

  describe.each(drivers)('%s', (dbType, adapter, query, affected) => {
    // Row 99 is already gone: nothing may run, not even the delete of row 1
    it('runs no delete when the second one has no row', async () => {
      query.mockResolvedValueOnce(found[dbType]).mockResolvedValueOnce(missing[dbType])
      await expect(adapter.executeTransaction(config, [remove(1), remove(99)])).rejects.toThrow(
        'no row 99'
      )
      expect(query.mock.calls.map(([sql]) => sql)).toEqual([
        'SELECT 1 FROM t WHERE id = 1',
        'SELECT 1 FROM t WHERE id = 99'
      ])
    })

    // A soft delete (trigger) or a cascade reports 0 for a row that was there
    it('accepts a delete that reports 0 after its row was found', async () => {
      query
        .mockResolvedValueOnce(found[dbType])
        .mockResolvedValueOnce(found[dbType])
        .mockResolvedValueOnce(affected(1))
        .mockResolvedValueOnce(affected(0))
      await adapter.executeTransaction(config, [remove(1), remove(2)])
      expect(query.mock.calls.map(([sql]) => sql)).toEqual([
        'SELECT 1 FROM t WHERE id = 1',
        'SELECT 1 FROM t WHERE id = 2',
        'DELETE FROM t WHERE id = 1',
        'DELETE FROM t WHERE id = 2'
      ])
    })
  })
})

describe('db:execute inside a manual transaction', () => {
  const update = (key: number): EditOperation => ({
    type: 'update',
    id: `update-${key}`,
    primaryKeys: [{ column: 'id', value: key, dataType: 'integer' }],
    changes: [{ column: 'body', oldValue: 'a', newValue: 'b', dataType: 'text' }],
    originalRow: { id: key }
  })

  async function save(...operations: EditOperation[]): Promise<EditResult> {
    registerQueryHandlers()
    const context = { schema: 'public', table: 't', primaryKeyColumns: ['id'], columns: [] }
    const batch = { context, operations, sessionId: 's1' }
    return (await handlers.get('db:execute')!(null, { config, batch })).data
  }

  it('undoes the batch and keeps the transaction open when an edit matches no row', async () => {
    queryInTransaction.mockImplementation(async (_config, _session, sql: string, params) => ({
      rows: [],
      fields: [],
      rowCount: sql.startsWith('UPDATE') && params[1] === 1 ? 1 : 0
    }))

    const result = await save(update(1), update(99), update(2))

    expect(result).toMatchObject({ success: false, rowsAffected: 0, executedSql: [] })
    expect(result.errors?.[0].message).toMatch(/^Statement #2 matched no row/)
    expect(queryInTransaction.mock.calls.map(([, , sql]) => sql)).toEqual([
      'SAVEPOINT data_peek_edits',
      'UPDATE "t" SET "body" = $1 WHERE "id" = $2 RETURNING *',
      'UPDATE "t" SET "body" = $1 WHERE "id" = $2 RETURNING *',
      'SELECT 1 FROM "t" WHERE "id" = $1',
      'ROLLBACK TO SAVEPOINT data_peek_edits',
      'RELEASE SAVEPOINT data_peek_edits'
    ])
    expect(
      recordAudit.mock.calls.map(([entry]) => [entry.sql.split(' ')[0], entry.success])
    ).toEqual([
      ['UPDATE', true],
      ['ROLLBACK', true],
      ['UPDATE', false]
    ])
  })

  const remove = (key: number): EditOperation => ({
    type: 'delete',
    id: `delete-${key}`,
    primaryKeys: [{ column: 'id', value: key, dataType: 'integer' }],
    originalRow: { id: key }
  })
  const sent = () => queryInTransaction.mock.calls.map(([, , sql]) => sql)

  it('keeps the savepoint of a single edit and releases it after success', async () => {
    queryInTransaction.mockResolvedValue({ rows: [{ id: 1 }], fields: [], rowCount: 1 })

    expect((await save(update(1))).success).toBe(true)
    expect(sent()).toEqual([
      'SAVEPOINT data_peek_edits',
      'UPDATE "t" SET "body" = $1 WHERE "id" = $2 RETURNING *',
      'RELEASE SAVEPOINT data_peek_edits'
    ])
  })

  // A statement-level trigger fires even when the update matches no row
  it('undoes a single edit that matches no row, then releases the savepoint', async () => {
    queryInTransaction.mockResolvedValue({ rows: [], fields: [], rowCount: 0 })

    const result = await save(update(99))

    expect(result.success).toBe(false)
    expect(sent()).toEqual([
      'SAVEPOINT data_peek_edits',
      'UPDATE "t" SET "body" = $1 WHERE "id" = $2 RETURNING *',
      'SELECT 1 FROM "t" WHERE "id" = $1',
      'ROLLBACK TO SAVEPOINT data_peek_edits',
      'RELEASE SAVEPOINT data_peek_edits'
    ])
  })

  // Row-level security with a soft-delete trigger: the row is hidden once the delete ran
  it('looks up the keys of all deletes before the first statement', async () => {
    queryInTransaction.mockImplementation(async (_config, _session, sql: string) => ({
      rows: sql.startsWith('SELECT') ? [{ '?column?': 1 }] : [],
      fields: [],
      rowCount: 0
    }))

    const result = await save(remove(1), remove(2))

    expect(result.success).toBe(true)
    expect(sent()).toEqual([
      'SELECT 1 FROM "t" WHERE "id" = $1',
      'SELECT 1 FROM "t" WHERE "id" = $1',
      'SAVEPOINT data_peek_edits',
      'DELETE FROM "t" WHERE "id" = $1 RETURNING *',
      'DELETE FROM "t" WHERE "id" = $1 RETURNING *',
      'RELEASE SAVEPOINT data_peek_edits'
    ])
  })

  it('reports no success for deleting row 1 and a missing row 99', async () => {
    queryInTransaction.mockImplementation(async (_config, _session, sql: string, params) => ({
      rows: sql.startsWith('SELECT') && params[0] === 1 ? [{ '?column?': 1 }] : [],
      fields: [],
      rowCount: 1
    }))

    const result = await save(remove(1), remove(99))

    expect(result).toMatchObject({ success: false, rowsAffected: 0, executedSql: [] })
    expect(result.errors?.[0].message).toMatch(/^Statement #2 matched no row/)
    expect(sent()).toEqual([
      'SELECT 1 FROM "t" WHERE "id" = $1',
      'SELECT 1 FROM "t" WHERE "id" = $1'
    ])
  })
})
