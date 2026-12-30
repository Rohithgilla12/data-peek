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
      'ROLLBACK TO SAVEPOINT data_peek_edits'
    ])
    expect(
      recordAudit.mock.calls.map(([entry]) => [entry.sql.split(' ')[0], entry.success])
    ).toEqual([
      ['UPDATE', true],
      ['ROLLBACK', true],
      ['UPDATE', false]
    ])
  })

  it('sends nothing extra when a single edit finds its row', async () => {
    queryInTransaction.mockResolvedValue({ rows: [{ id: 1 }], fields: [], rowCount: 1 })

    expect((await save(update(1))).success).toBe(true)
    expect(queryInTransaction).toHaveBeenCalledTimes(1)
  })
})
