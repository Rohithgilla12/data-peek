import { describe, expect, it, afterEach } from 'vitest'
import { VBI } from '@visactor/vbi'
import {
  createResultRowsConnector,
  inferVbiSchema,
  normalizeRowsForVQuery,
  type VbiResultRowsConnectorHandle
} from '../vbi-connector'

describe('vbi-connector', () => {
  const handles: VbiResultRowsConnectorHandle[] = []

  afterEach(async () => {
    while (handles.length > 0) {
      const handle = handles.pop()
      await handle?.dispose()
    }
  })

  it('infers column types from row values across nullable first rows', () => {
    const schema = inferVbiSchema([
      { region: null, revenue: null, order_date: null, created_at: null, meta: { ok: true } },
      {
        region: 'NA',
        revenue: 1250.5,
        order_date: '2025-03-15',
        created_at: '2025-03-15T10:30:00Z',
        meta: { ok: false }
      }
    ])

    expect(schema).toEqual([
      { name: 'region', type: 'string' },
      { name: 'revenue', type: 'number' },
      { name: 'order_date', type: 'date' },
      { name: 'created_at', type: 'timestamp' },
      { name: 'meta', type: 'string' }
    ])
  })

  it('prefers explicit SQL type hints over value heuristics', () => {
    const schema = inferVbiSchema(
      [{ id: '100', amount: '42.50', created: '2025-01-01', active: true }],
      [
        { name: 'id', type: 'varchar(32)' },
        { name: 'amount', type: 'numeric(10,2)' },
        { name: 'created', type: 'timestamp with time zone' },
        { name: 'active', type: 'boolean' }
      ]
    )

    expect(schema).toEqual([
      { name: 'id', type: 'string' },
      { name: 'amount', type: 'number' },
      { name: 'created', type: 'timestamp' },
      { name: 'active', type: 'string' }
    ])
  })

  it('normalizes bigint, Date, boolean, and JSON values cleanly for VQuery', () => {
    const schema = inferVbiSchema(
      [
        {
          total: BigInt(900),
          when: new Date('2025-06-01T00:00:00.000Z'),
          flag: true,
          payload: { a: 1 }
        }
      ],
      [
        { name: 'total', type: 'bigint' },
        { name: 'when', type: 'timestamp' },
        { name: 'flag', type: 'boolean' },
        { name: 'payload', type: 'jsonb' }
      ]
    )

    const normalized = normalizeRowsForVQuery(
      [
        {
          total: BigInt(900),
          when: new Date('2025-06-01T00:00:00.000Z'),
          flag: true,
          payload: { a: 1 }
        }
      ],
      schema
    )

    expect(normalized).toEqual([
      {
        total: 900,
        when: '2025-06-01T00:00:00.000Z',
        flag: 'true',
        payload: '{"a":1}'
      }
    ])
  })

  it('executes in-memory group-by, aggregations, filters, and row updates via VQuery', async () => {
    const handle = createResultRowsConnector([
      { region: 'NA', revenue: 100, orders: 2 },
      { region: 'NA', revenue: 250, orders: 5 },
      { region: 'EU', revenue: 150, orders: 3 }
    ])
    handles.push(handle)

    expect(VBI.connectors.has(handle.connectorId)).toBe(true)

    const connector = await VBI.connectors.get(handle.connectorId)
    const schema = await connector.discoverSchema()
    expect(schema).toHaveLength(3)

    const grouped = await connector.query({
      schema,
      queryDSL: {
        select: [
          { field: 'region', alias: 'region' },
          { field: 'revenue', alias: 'total_revenue', aggr: { func: 'sum' } }
        ],
        groupBy: ['region'],
        orderBy: [{ field: 'region', order: 'asc' }]
      }
    })

    expect(grouped.dataset).toEqual([
      { region: 'EU', total_revenue: 150 },
      { region: 'NA', total_revenue: 350 }
    ])

    // Refresh rows in place and verify VQuery rebuilds the in-memory dataset
    handle.updateRows([
      { region: 'EU', revenue: 500, orders: 10 },
      { region: 'APAC', revenue: 300, orders: 6 }
    ])

    const updated = await connector.query({
      schema: handle.getSchema(),
      queryDSL: {
        select: [
          { field: 'region', alias: 'region' },
          { field: 'revenue', alias: 'total_revenue', aggr: { func: 'sum' } }
        ],
        groupBy: ['region'],
        orderBy: [{ field: 'region', order: 'asc' }]
      }
    })

    expect(updated.dataset).toEqual([
      { region: 'APAC', total_revenue: 300 },
      { region: 'EU', total_revenue: 500 }
    ])
  })

  it('unregisters connector cleanly on dispose()', async () => {
    const handle = createResultRowsConnector([{ region: 'NA', revenue: 10 }])
    const id = handle.connectorId

    expect(VBI.connectors.has(id)).toBe(true)
    await handle.dispose()
    expect(VBI.connectors.has(id)).toBe(false)
    // Calling dispose twice is idempotent
    await expect(handle.dispose()).resolves.toBeUndefined()
  })

  it('serializes concurrent initial queries without DATASET_ALREADY_EXISTS race', async () => {
    const handle = createResultRowsConnector([
      { region: 'NA', category: 'DB', revenue: 100 },
      { region: 'EU', category: 'BI', revenue: 200 },
      { region: 'APAC', category: 'DB', revenue: 300 }
    ])
    handles.push(handle)

    const connector = await VBI.connectors.get(handle.connectorId)
    const schema = await connector.discoverSchema()

    const [sumResult, distinctRegions, distinctCategories] = await Promise.all([
      connector.query({
        schema,
        queryDSL: {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'revenue', aggr: { func: 'sum' } }
          ],
          groupBy: ['region'],
          orderBy: [{ field: 'region', order: 'asc' }]
        }
      }),
      connector.query({
        schema,
        queryDSL: {
          select: [{ field: 'region', alias: 'region' }],
          groupBy: ['region'],
          orderBy: [{ field: 'region', order: 'asc' }]
        }
      }),
      connector.query({
        schema,
        queryDSL: {
          select: [{ field: 'category', alias: 'category' }],
          groupBy: ['category'],
          orderBy: [{ field: 'category', order: 'asc' }]
        }
      })
    ])

    expect(sumResult.dataset).toEqual([
      { region: 'APAC', revenue: 300 },
      { region: 'EU', revenue: 200 },
      { region: 'NA', revenue: 100 }
    ])
    expect(distinctRegions.dataset).toHaveLength(3)
    expect(distinctCategories.dataset).toHaveLength(2)
  })

  it('honors AbortSignal cancellation in connector.query()', async () => {
    const handle = createResultRowsConnector([{ region: 'NA', revenue: 100 }])
    handles.push(handle)

    const connector = await VBI.connectors.get(handle.connectorId)
    const schema = await connector.discoverSchema()
    const controller = new AbortController()
    controller.abort(new Error('cancelled by test'))

    await expect(
      connector.query({
        schema,
        signal: controller.signal,
        queryDSL: {
          select: [{ field: 'region', alias: 'region' }]
        }
      })
    ).rejects.toThrow('cancelled by test')
  })
})
