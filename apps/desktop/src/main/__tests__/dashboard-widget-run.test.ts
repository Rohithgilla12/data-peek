import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ConnectionConfig, Widget } from '@shared/index'

const adapter = {
  queryReadOnly: vi.fn(),
  queryMultiple: vi.fn()
}

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })
}))
vi.mock('../db-adapter', () => ({ getAdapter: vi.fn(() => adapter) }))
vi.mock('../storage', () => ({
  DpStorage: { create: vi.fn(async () => ({ get: () => [], set: vi.fn() })) }
}))

import {
  initDashboardService,
  executeWidget,
  WIDGET_MAX_ROWS,
  WIDGET_TIMEOUT_MS
} from '../dashboard-service'

const connection = { id: 'conn-1', name: 'prod', dbType: 'postgresql' } as ConnectionConfig

const widget = (sql: string): Widget =>
  ({
    id: 'w1',
    name: 'Orders',
    dataSource: { type: 'inline', sql, connectionId: 'conn-1' },
    config: {},
    layout: { x: 0, y: 0, w: 4, h: 3 },
    createdAt: 0,
    updatedAt: 0
  }) as unknown as Widget

describe('executeWidget', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    adapter.queryReadOnly.mockResolvedValue({ rows: [{ n: 1 }], fields: [], rowCount: 1 })
    await initDashboardService({ get: () => [connection] } as never, { get: () => [] } as never)
  })

  it("runs the widget's SQL through the adapter's read-only path", async () => {
    const result = await executeWidget(widget('SELECT count(*) AS n FROM orders'))
    expect(result.success).toBe(true)
    expect(result.data).toEqual([{ n: 1 }])
    expect(adapter.queryMultiple).not.toHaveBeenCalled()
    expect(adapter.queryReadOnly).toHaveBeenCalledWith(
      connection,
      'SELECT count(*) AS n FROM orders',
      expect.objectContaining({ timeoutMs: WIDGET_TIMEOUT_MS, maxRows: WIDGET_MAX_ROWS })
    )
  })

  it.each([
    ['a write', 'DELETE FROM users'],
    ['a write chained after a read', 'SELECT 1; DELETE FROM users'],
    ['a write hidden behind a comment marker in a string', "SELECT '--'; DELETE FROM users"]
  ])('refuses %s without touching the database', async (_label, sql) => {
    const result = await executeWidget(widget(sql))
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/read-only|single statement/i)
    expect(adapter.queryReadOnly).not.toHaveBeenCalled()
    expect(adapter.queryMultiple).not.toHaveBeenCalled()
  })

  it('caps the rows it returns', async () => {
    const rows = Array.from({ length: WIDGET_MAX_ROWS + 5 }, (_, i) => ({ i }))
    adapter.queryReadOnly.mockResolvedValue({ rows, fields: [], rowCount: rows.length })
    const result = await executeWidget(widget('SELECT i FROM big'))
    expect(result.data).toHaveLength(WIDGET_MAX_ROWS)
  })
})
