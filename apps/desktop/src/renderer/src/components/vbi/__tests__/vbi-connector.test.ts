import { describe, expect, it, afterEach, vi } from 'vitest'
import { VBI } from '@visactor/vbi'
import type { ConnectionConfig, IpcResponse, QueryField } from '@shared/index'
import {
  buildLivePushdownSql,
  createDataPeekLiveConnector,
  createResultRowsConnector,
  inferVbiSchema,
  isSafeNumericString,
  mapSqlTypeToVbiDataType,
  normalizeRowsForVQuery,
  queryFieldsToColumnHints,
  READ_ONLY_LIVE_MAX_ROWS,
  VbiTruncatedResultError,
  type DataPeekQueryExecutorResult,
  type VbiDataPeekLiveConnectorHandle,
  type VbiResultRowsConnectorHandle
} from '../vbi-connector'
import { buildInitialVbiChartDsl } from '../vbi-chart-catalog'

const PG_CONNECTION: ConnectionConfig = {
  id: 'conn-pg-1',
  name: 'Local Postgres',
  host: 'localhost',
  port: 5432,
  database: 'analytics',
  dbType: 'postgresql',
  dstPort: 5432
}

const MYSQL_CONNECTION: ConnectionConfig = {
  id: 'conn-mysql-1',
  name: 'Local MySQL',
  host: 'localhost',
  port: 3306,
  database: 'analytics',
  dbType: 'mysql',
  dstPort: 3306
}

describe('vbi-connector', () => {
  const handles: Array<VbiResultRowsConnectorHandle | VbiDataPeekLiveConnectorHandle> = []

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

  it('scans past the first 25 rows when leading values are all null', async () => {
    const rows: Record<string, unknown>[] = Array.from({ length: 30 }, (_, i) => ({
      quarter: 'Q1',
      revenue: i < 28 ? null : i === 28 ? 100 : '250.50'
    }))

    const schema = inferVbiSchema(rows)
    expect(schema).toEqual([
      { name: 'quarter', type: 'string' },
      { name: 'revenue', type: 'number' }
    ])

    const handle = createResultRowsConnector(rows)
    handles.push(handle)
    const connector = await VBI.connectors.get(handle.connectorId)
    const result = await connector.query({
      schema: handle.getSchema(),
      queryDSL: {
        select: [
          { field: 'quarter', alias: 'quarter' },
          { field: 'revenue', alias: 'total', aggr: { func: 'sum' } }
        ],
        groupBy: ['quarter']
      }
    })
    expect(result.dataset).toEqual([{ quarter: 'Q1', total: 350.5 }])
  })

  it('recognizes string-encoded SQL numeric measures while preserving leading-zero codes and unsafe IDs', async () => {
    expect(isSafeNumericString('42.50')).toBe(true)
    expect(isSafeNumericString('-100')).toBe(true)
    expect(isSafeNumericString('0')).toBe(true)
    expect(isSafeNumericString('0.25')).toBe(true)
    expect(isSafeNumericString('123456')).toBe(true)
    // Leading-zero codes & >15-digit unsafe integer IDs must stay strings
    expect(isSafeNumericString('00123')).toBe(false)
    expect(isSafeNumericString('02138')).toBe(false)
    expect(isSafeNumericString('9007199254740993123')).toBe(false)
    expect(isSafeNumericString('1234567890123456')).toBe(false)

    const rows: Record<string, unknown>[] = [
      {
        region: 'NA',
        zip_code: '02138',
        snowflake_id: '7234567890123456789',
        total_revenue: '42.50',
        order_count: '15'
      },
      {
        region: 'NA',
        zip_code: '00123',
        snowflake_id: '7234567890123456790',
        total_revenue: '-2.50',
        order_count: '5'
      }
    ]

    const schema = inferVbiSchema(rows)
    expect(schema).toEqual([
      { name: 'region', type: 'string' },
      { name: 'zip_code', type: 'string' },
      { name: 'snowflake_id', type: 'string' },
      { name: 'total_revenue', type: 'number' },
      { name: 'order_count', type: 'number' }
    ])

    const handle = createResultRowsConnector(rows)
    handles.push(handle)
    const connector = await VBI.connectors.get(handle.connectorId)
    const grouped = await connector.query({
      schema: handle.getSchema(),
      queryDSL: {
        select: [
          { field: 'region', alias: 'region' },
          { field: 'total_revenue', alias: 'sum_rev', aggr: { func: 'sum' } },
          { field: 'order_count', alias: 'sum_orders', aggr: { func: 'sum' } }
        ],
        groupBy: ['region']
      }
    })
    expect(grouped.dataset).toEqual([{ region: 'NA', sum_rev: 40, sum_orders: 20 }])
  })

  it('maps native Data-Peek QueryField metadata across PostgreSQL, MySQL, SQLite, MSSQL, and ClickHouse', () => {
    const pgFields: QueryField[] = [
      { name: 'id', dataType: 'varchar(32)', dataTypeID: 1043 },
      { name: 'count_val', dataType: 'bigint', dataTypeID: 20 },
      { name: 'amount', dataType: 'numeric(10,2)', dataTypeID: 1700 },
      { name: 'price', dataType: 'money', dataTypeID: 790 },
      { name: 'oid_only', dataType: 'unknown(1700)', dataTypeID: 1700 },
      { name: 'created', dataType: 'timestamptz', dataTypeID: 1184 },
      { name: 'tags', dataType: 'integer[]', dataTypeID: 1007 },
      { name: 'span', dataType: 'int4range', dataTypeID: 3904 },
      { name: 'active', dataType: 'boolean', dataTypeID: 16 }
    ]

    const schema = inferVbiSchema(
      [
        {
          id: '100',
          count_val: '42',
          amount: '42.50',
          price: '$1,234.56',
          oid_only: '99.95',
          created: '2025-01-01T00:00:00Z',
          tags: [1, 2],
          span: '[1,5)',
          active: true
        }
      ],
      queryFieldsToColumnHints(pgFields)
    )

    expect(schema).toEqual([
      { name: 'id', type: 'string' },
      { name: 'count_val', type: 'number' },
      { name: 'amount', type: 'number' },
      { name: 'price', type: 'number' },
      { name: 'oid_only', type: 'number' },
      { name: 'created', type: 'timestamp' },
      { name: 'tags', type: 'string' },
      { name: 'span', type: 'string' },
      { name: 'active', type: 'string' }
    ])

    // Cross-dialect SQL type mapping checks
    expect(mapSqlTypeToVbiDataType('NEWDECIMAL')).toBe('number')
    expect(mapSqlTypeToVbiDataType('INT UNSIGNED')).toBe('number')
    expect(mapSqlTypeToVbiDataType('smallmoney')).toBe('number')
    expect(mapSqlTypeToVbiDataType('datetime2')).toBe('datetime')
    expect(mapSqlTypeToVbiDataType('datetimeoffset')).toBe('datetime')
    expect(mapSqlTypeToVbiDataType('Nullable(UInt64)')).toBe('number')
    expect(mapSqlTypeToVbiDataType('LowCardinality(String)')).toBe('string')
    expect(mapSqlTypeToVbiDataType('Nullable(Decimal(18, 4))')).toBe('number')
    expect(mapSqlTypeToVbiDataType('DateTime64(3)')).toBe('datetime')
    expect(mapSqlTypeToVbiDataType('Date32')).toBe('date')
    expect(mapSqlTypeToVbiDataType('Array(Int64)')).toBe('string')

    // Partial column hints still discover remaining row keys
    const partialSchema = inferVbiSchema(
      [{ id: '00123', revenue: '42.50', extra_metric: 10 }],
      [{ name: 'revenue', dataType: 'numeric' }]
    )
    expect(partialSchema).toEqual([
      { name: 'revenue', type: 'number' },
      { name: 'id', type: 'string' },
      { name: 'extra_metric', type: 'number' }
    ])
  })

  it('normalizes bigint, money strings, Date, boolean, and JSON values cleanly for VQuery', () => {
    const schema = inferVbiSchema(
      [
        {
          total: BigInt(900),
          price: '$1,234.56',
          blank_num: '   ',
          when: new Date('2025-06-01T00:00:00.000Z'),
          flag: true,
          payload: { a: 1 }
        }
      ],
      [
        { name: 'total', type: 'bigint' },
        { name: 'price', dataType: 'money' },
        { name: 'blank_num', dataType: 'numeric' },
        { name: 'when', type: 'timestamp' },
        { name: 'flag', type: 'boolean' },
        { name: 'payload', type: 'jsonb' }
      ]
    )

    const normalized = normalizeRowsForVQuery(
      [
        {
          total: BigInt(900),
          price: '$1,234.56',
          blank_num: '   ',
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
        price: 1234.56,
        blank_num: null,
        when: '2025-06-01T00:00:00.000Z',
        flag: 'true',
        payload: '{"a":1}'
      }
    ])
  })

  it('preserves rows and calculated measures for wildcard wrapping queries (VBI calculations)', async () => {
    const handle = createResultRowsConnector([
      { region: 'NA', revenue: 100, cost: 40 },
      { region: 'NA', revenue: 200, cost: 80 },
      { region: 'EU', revenue: 150, cost: 50 }
    ])
    handles.push(handle)

    const connector = await VBI.connectors.get(handle.connectorId)
    const schema = await connector.discoverSchema()

    const result = await connector.query({
      schema,
      queryDSL: {
        from: {
          select: [
            { field: 'region', alias: 'dim1' },
            { field: 'revenue', alias: 'mea1', aggr: { func: 'sum' } },
            { field: 'cost', alias: 'mea2', aggr: { func: 'sum' } }
          ],
          groupBy: ['region']
        },
        select: ['*', { alias: 'calc_profit', expr: 'mea1 - mea2' }],
        orderBy: [{ field: 'dim1', order: 'asc' }]
      }
    })

    expect(result.dataset).toEqual([
      { dim1: 'EU', mea1: 150, mea2: 50, calc_profit: 100 },
      { dim1: 'NA', mea1: 300, mea2: 120, calc_profit: 180 }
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

  describe('createDataPeekLiveConnector', () => {
    it('compiles live MySQL CTE pushdown SQL via @visactor/vquery and normalizes DECIMAL strings', async () => {
      const schema = [
        { name: 'region', type: 'string' as const },
        { name: 'revenue', type: 'number' as const }
      ]
      const compiledSql = buildLivePushdownSql(
        'SELECT region, revenue FROM sales;',
        'mysql',
        {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'total_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['region'],
          orderBy: [{ field: 'total_rev', order: 'desc' }],
          limit: 5
        },
        schema
      )

      expect(compiledSql).toContain('WITH `__vbi_base__` AS (')
      expect(compiledSql).toContain('SELECT region, revenue FROM sales')
      expect(compiledSql).toContain('sum(`revenue`) as `total_rev`')
      expect(buildLivePushdownSql('SELECT 1', 'postgresql', { select: ['region'] }, schema)).toBe(
        null
      )

      const executeQuery = vi.fn(async (_conn: ConnectionConfig, sql: string) => {
        if (sql.includes('LIMIT 1')) {
          return {
            success: true,
            data: {
              rows: [{ region: 'NA', revenue: '100.50' }],
              fields: [
                { name: 'region', dataType: 'varchar', dataTypeID: 253 },
                { name: 'revenue', dataType: 'newdecimal', dataTypeID: 246 }
              ]
            }
          }
        }
        return {
          success: true,
          data: {
            rows: [
              { region: 'NA', total_rev: '350.50' },
              { region: 'EU', total_rev: '120.00' }
            ]
          }
        }
      })

      const handle = createDataPeekLiveConnector({
        connection: MYSQL_CONNECTION,
        baseSql: 'SELECT region, revenue FROM sales;',
        executeQuery
      })
      handles.push(handle)

      const connector = await VBI.connectors.get(handle.connectorId)
      const discovered = await connector.discoverSchema()
      expect(discovered).toEqual([
        { name: 'region', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])

      const result = await connector.query({
        schema: discovered,
        queryDSL: {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'total_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['region']
        }
      })

      expect(result.dataset).toEqual([
        { region: 'NA', total_rev: 350.5 },
        { region: 'EU', total_rev: 120 }
      ])
      expect(executeQuery).toHaveBeenCalledTimes(2)
      expect(executeQuery.mock.calls[1][1]).toContain('WITH `__vbi_base__` AS (')
    })

    it('falls back cleanly from MySQL CTE pushdown to hybrid VQuery in auto mode', async () => {
      const executeQuery = vi.fn(async (_conn: ConnectionConfig, sql: string) => {
        if (sql.startsWith('WITH `__vbi_base__`')) {
          return { success: false, error: 'CTE syntax error on MySQL 5.7' }
        }
        return {
          success: true,
          data: {
            rows: [
              { region: 'NA', revenue: '100.25' },
              { region: 'NA', revenue: '200.75' }
            ],
            fields: [
              { name: 'region', dataType: 'varchar' },
              { name: 'revenue', dataType: 'decimal' }
            ]
          }
        }
      })

      const handle = createDataPeekLiveConnector({
        connection: MYSQL_CONNECTION,
        baseSql: 'SELECT region, revenue FROM sales',
        fields: [
          { name: 'region', dataType: 'varchar' },
          { name: 'revenue', dataType: 'decimal' }
        ],
        executeQuery
      })
      handles.push(handle)

      const connector = await VBI.connectors.get(handle.connectorId)
      const result = await connector.query({
        schema: await connector.discoverSchema(),
        queryDSL: {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'total_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['region']
        }
      })

      expect(result.dataset).toEqual([{ region: 'NA', total_rev: 301 }])
    })

    it('falls back to hybrid schema discovery in auto mode when MySQL LIMIT 1 probe fails', async () => {
      const executeQuery = vi.fn(async (_conn: ConnectionConfig, sql: string) => {
        if (sql.includes('LIMIT 1')) {
          return { success: false, error: 'Duplicate column name in derived table' }
        }
        return {
          success: true,
          data: {
            rows: [{ region: 'EU', revenue: '75.50' }],
            fields: [
              { name: 'region', dataType: 'varchar' },
              { name: 'revenue', dataType: 'decimal' }
            ]
          }
        }
      })

      const handle = createDataPeekLiveConnector({
        connection: MYSQL_CONNECTION,
        baseSql: 'SELECT region, revenue FROM sales',
        executeQuery
      })
      handles.push(handle)

      const connector = await VBI.connectors.get(handle.connectorId)
      const schema = await connector.discoverSchema()
      expect(schema).toEqual([
        { name: 'region', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])
    })

    it('runs hybrid PostgreSQL execution using native QueryField metadata, caches base fetch, and supports invalidate()', async () => {
      let callCount = 0
      const executeQuery = vi.fn(async () => {
        callCount += 1
        return {
          success: true,
          data: {
            rows:
              callCount === 1
                ? [
                    { region: 'NA', revenue: '100.50' },
                    { region: 'NA', revenue: '200.25' },
                    { region: 'EU', revenue: '50.00' }
                  ]
                : [{ region: 'APAC', revenue: '999.00' }],
            fields: [
              { name: 'region', dataType: 'text', dataTypeID: 25 },
              { name: 'revenue', dataType: 'numeric', dataTypeID: 1700 }
            ]
          }
        }
      })

      const handle = createDataPeekLiveConnector({
        connection: PG_CONNECTION,
        baseSql: 'SELECT region, revenue FROM orders',
        executeQuery
      })
      handles.push(handle)

      const connector = await VBI.connectors.get(handle.connectorId)
      const schema = await connector.discoverSchema()
      expect(schema).toEqual([
        { name: 'region', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])

      const first = await connector.query({
        schema,
        queryDSL: {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'sum_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['region'],
          orderBy: [{ field: 'region', order: 'asc' }]
        }
      })
      expect(first.dataset).toEqual([
        { region: 'EU', sum_rev: 50 },
        { region: 'NA', sum_rev: 300.75 }
      ])
      // Base query was executed only once and reused between discoverSchema and query
      expect(executeQuery).toHaveBeenCalledTimes(1)

      // Invalidate forces re-fetch on next query
      handle.invalidate()
      const refreshed = await connector.query({
        schema,
        queryDSL: {
          select: [
            { field: 'region', alias: 'region' },
            { field: 'revenue', alias: 'sum_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['region']
        }
      })
      expect(refreshed.dataset).toEqual([{ region: 'APAC', sum_rev: 999 }])
      expect(executeQuery).toHaveBeenCalledTimes(2)
    })

    it('rejects non-read-only SQL by default and propagates AbortSignal to cancelQuery', async () => {
      expect(() =>
        createDataPeekLiveConnector({
          connection: PG_CONNECTION,
          baseSql: 'DELETE FROM orders WHERE id = 1'
        })
      ).toThrow(/read-only/i)

      const cancelQuery = vi.fn(async () => ({ success: true, data: { cancelled: true } }))
      const controller = new AbortController()
      const executeQuery = vi.fn(
        async (_conn: ConnectionConfig, _sql: string, _execId?: string) => {
          controller.abort(new Error('user cancelled'))
          return { success: true, data: { rows: [] } }
        }
      )

      const handle = createDataPeekLiveConnector({
        connection: PG_CONNECTION,
        baseSql: 'SELECT region, revenue FROM orders',
        fields: [
          { name: 'region', dataType: 'text' },
          { name: 'revenue', dataType: 'numeric' }
        ],
        executeQuery,
        cancelQuery
      })
      handles.push(handle)

      const connector = await VBI.connectors.get(handle.connectorId)
      await expect(
        connector.query({
          schema: await connector.discoverSchema(),
          signal: controller.signal,
          queryDSL: { select: [{ field: 'region', alias: 'region' }] }
        })
      ).rejects.toThrow('user cancelled')

      expect(cancelQuery).toHaveBeenCalledTimes(1)
    })

    it('preserves row value inference for SQLite unknown expression types while retaining genuine text hints', () => {
      const sqliteFields: QueryField[] = [
        { name: 'region', dataType: 'text' },
        { name: 'code', dataType: 'text' },
        { name: 'total', dataType: 'unknown' }
      ]
      const rows: Record<string, unknown>[] = [
        { region: 'NA', code: '100', total: 10 },
        { region: 'EU', code: '200', total: 20 }
      ]

      expect(mapSqlTypeToVbiDataType('unknown')).toBeNull()
      const schema = inferVbiSchema(rows, queryFieldsToColumnHints(sqliteFields))
      expect(schema).toEqual([
        { name: 'region', type: 'string' },
        { name: 'code', type: 'string' },
        { name: 'total', type: 'number' }
      ])

      const initialDsl = buildInitialVbiChartDsl({
        connectorId: 'sqlite-expr-test',
        schema,
        xKey: 'region',
        yKeys: ['total'],
        chartType: 'bar'
      })
      const measures = initialDsl.measures as Array<{ field: string; aggregate?: { func: string } }>
      expect(measures[0]?.field).toBe('total')
      expect(measures[0]?.aggregate?.func).toBe('sum')
    })

    it('preserves unsafe integer identifiers losslessly even when native bigint metadata is supplied', async () => {
      const pgFields: QueryField[] = [
        { name: 'snowflake_id', dataType: 'bigint', dataTypeID: 20 },
        { name: 'bigint_primitive_id', dataType: 'bigint', dataTypeID: 20 },
        { name: 'revenue', dataType: 'bigint', dataTypeID: 20 }
      ]
      const rows: Record<string, unknown>[] = [
        {
          snowflake_id: '7234567890123456789',
          bigint_primitive_id: 7234567890123456789n,
          revenue: '100'
        },
        {
          snowflake_id: '7234567890123456790',
          bigint_primitive_id: 7234567890123456790n,
          revenue: '250'
        }
      ]

      const hints = queryFieldsToColumnHints(pgFields)
      const schema = inferVbiSchema(rows, hints)
      expect(schema).toEqual([
        { name: 'snowflake_id', type: 'string' },
        { name: 'bigint_primitive_id', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])

      const normalized = normalizeRowsForVQuery(rows, schema)
      expect(normalized[0].snowflake_id).toBe('7234567890123456789')
      expect(normalized[1].snowflake_id).toBe('7234567890123456790')
      expect(normalized[0].snowflake_id).not.toBe(normalized[1].snowflake_id)
      expect(normalized[0].revenue).toBe(100)

      const handle = createResultRowsConnector(rows, { columns: hints })
      handles.push(handle)
      const connector = await VBI.connectors.get(handle.connectorId)
      const grouped = await connector.query({
        schema: handle.getSchema(),
        queryDSL: {
          select: [
            { field: 'snowflake_id', alias: 'snowflake_id' },
            { field: 'revenue', alias: 'total', aggr: { func: 'sum' } }
          ],
          groupBy: ['snowflake_id'],
          orderBy: [{ field: 'snowflake_id', order: 'asc' }]
        }
      })
      expect(grouped.dataset).toEqual([
        { snowflake_id: '7234567890123456789', total: 100 },
        { snowflake_id: '7234567890123456790', total: 250 }
      ])
    })

    it('rejects truncated base-query and pushdown results instead of returning partial aggregates', async () => {
      const cappedRows = Array.from({ length: READ_ONLY_LIVE_MAX_ROWS }, (_, i) => ({
        region: 'NA',
        amount: 1,
        idx: i
      }))

      // 1. PostgreSQL hybrid base query truncated (rowCount > rows.length)
      const pgHandle = createDataPeekLiveConnector({
        connection: PG_CONNECTION,
        baseSql: 'SELECT region, amount FROM orders',
        executeQuery: vi.fn(async () => ({
          success: true,
          data: {
            rows: cappedRows,
            rowCount: READ_ONLY_LIVE_MAX_ROWS + 1,
            fields: [
              { name: 'region', dataType: 'text', dataTypeID: 25 },
              { name: 'amount', dataType: 'integer', dataTypeID: 23 }
            ]
          }
        }))
      })
      handles.push(pgHandle)
      const pgConnector = await VBI.connectors.get(pgHandle.connectorId)
      await expect(pgConnector.discoverSchema()).rejects.toThrow(VbiTruncatedResultError)

      // 2. MySQL pushdown grouped result truncated (>500 groups) in 'auto' mode must NOT fall back silently
      const mysqlExec = vi.fn(async (_conn: ConnectionConfig, sql: string) => {
        if (sql.includes('LIMIT 1')) {
          return {
            success: true,
            data: {
              rows: [{ region: 'R0', amount: 1 }],
              rowCount: 1,
              fields: [
                { name: 'region', dataType: 'varchar' },
                { name: 'amount', dataType: 'int' }
              ]
            }
          }
        }
        return {
          success: true,
          data: {
            rows: cappedRows,
            rowCount: READ_ONLY_LIVE_MAX_ROWS + 25
          }
        }
      })
      const mysqlHandle = createDataPeekLiveConnector({
        connection: MYSQL_CONNECTION,
        baseSql: 'SELECT region, amount FROM orders',
        executeQuery: mysqlExec
      })
      handles.push(mysqlHandle)
      const mysqlConnector = await VBI.connectors.get(mysqlHandle.connectorId)
      const mysqlSchema = await mysqlConnector.discoverSchema()
      await expect(
        mysqlConnector.query({
          schema: mysqlSchema,
          queryDSL: {
            select: [
              { field: 'region', alias: 'region' },
              { field: 'amount', alias: 'total', aggr: { func: 'sum' } }
            ],
            groupBy: ['region']
          }
        })
      ).rejects.toThrow(VbiTruncatedResultError)
      // Probe (1) + pushdown (1); must NOT execute a 3rd hybrid fallback query
      expect(mysqlExec).toHaveBeenCalledTimes(2)

      // 3. ClickHouse read-only hybrid query hitting MCP_MAX_ROWS cap with rowCount === 500
      const chConnection: ConnectionConfig = {
        ...PG_CONNECTION,
        id: 'conn-ch-1',
        name: 'Local ClickHouse',
        dbType: 'clickhouse'
      }
      const chHandle = createDataPeekLiveConnector({
        connection: chConnection,
        baseSql: 'SELECT region, amount FROM events',
        executeQuery: vi.fn(async () => ({
          success: true,
          data: {
            rows: cappedRows,
            rowCount: READ_ONLY_LIVE_MAX_ROWS,
            fields: [
              { name: 'region', dataType: 'String' },
              { name: 'amount', dataType: 'Int64' }
            ]
          }
        }))
      })
      handles.push(chHandle)
      const chConnector = await VBI.connectors.get(chHandle.connectorId)
      await expect(chConnector.discoverSchema()).rejects.toThrow(VbiTruncatedResultError)
    })

    it('discards stale fetch completions, stale fetch failures, and stale schema probes superseded by invalidate()', async () => {
      let resolveFetchA!: (value: unknown) => void
      let resolveFetchB!: (value: unknown) => void
      let call = 0

      const executeQuery = vi.fn(
        () =>
          new Promise<{
            success: boolean
            data: { rows: Record<string, unknown>[]; fields: QueryField[]; rowCount: number }
          }>((resolve) => {
            call += 1
            if (call === 1) {
              resolveFetchA = resolve as (value: unknown) => void
            } else {
              resolveFetchB = resolve as (value: unknown) => void
            }
          })
      )

      const handle = createDataPeekLiveConnector({
        connection: PG_CONNECTION,
        baseSql: 'SELECT region, revenue FROM orders',
        executeQuery
      })
      handles.push(handle)
      const connector = await VBI.connectors.get(handle.connectorId)
      const queryDSL = {
        select: [
          { field: 'region', alias: 'region' },
          { field: 'revenue', alias: 'sum_rev', aggr: { func: 'sum' as const } }
        ],
        groupBy: ['region']
      }
      const knownSchema = [
        { name: 'region', type: 'string' as const },
        { name: 'revenue', type: 'number' as const }
      ]

      // 1. Start Fetch A, invalidate, then start Fetch B
      const promiseA = connector.query({ schema: knownSchema, queryDSL })
      handle.invalidate()
      const promiseB = connector.query({ schema: knownSchema, queryDSL })

      // 2. Fetch B completes first with refreshed rows
      resolveFetchB({
        success: true,
        data: {
          rows: [{ region: 'APAC', revenue: '999' }],
          rowCount: 1,
          fields: [
            { name: 'region', dataType: 'text', dataTypeID: 25 },
            { name: 'revenue', dataType: 'numeric', dataTypeID: 1700 }
          ]
        }
      })
      expect((await promiseB).dataset).toEqual([{ region: 'APAC', sum_rev: 999 }])

      // 3. Stale Fetch A completes AFTER Fetch B — must NOT overwrite cached rows
      resolveFetchA({
        success: true,
        data: {
          rows: [{ region: 'OLD', revenue: '1' }],
          rowCount: 1,
          fields: [
            { name: 'region', dataType: 'text', dataTypeID: 25 },
            { name: 'revenue', dataType: 'numeric', dataTypeID: 1700 }
          ]
        }
      })
      expect((await promiseA).dataset).toEqual([{ region: 'APAC', sum_rev: 999 }])

      // 4. Subsequent query must still read Fetch B's refreshed dataset
      const afterStale = await connector.query({ schema: knownSchema, queryDSL })
      expect(afterStale.dataset).toEqual([{ region: 'APAC', sum_rev: 999 }])
      expect(executeQuery).toHaveBeenCalledTimes(2)

      // 5. Stale rejection must NOT clear the active generation's promise
      let rejectOld!: (err: Error) => void
      let resolveNew!: (val: IpcResponse<DataPeekQueryExecutorResult>) => void
      let errCall = 0
      const errHandle = createDataPeekLiveConnector({
        connection: PG_CONNECTION,
        baseSql: 'SELECT region, revenue FROM orders',
        executeQuery: vi.fn(
          () =>
            new Promise<IpcResponse<DataPeekQueryExecutorResult>>((resolve, reject) => {
              errCall += 1
              if (errCall === 1) rejectOld = reject
              else resolveNew = resolve
            })
        )
      })
      handles.push(errHandle)
      const errConnector = await VBI.connectors.get(errHandle.connectorId)
      const failingOld = errConnector.query({ schema: knownSchema, queryDSL })
      errHandle.invalidate()
      const succeedingNew = errConnector.query({ schema: knownSchema, queryDSL })

      rejectOld(new Error('old query failed'))
      await expect(failingOld).rejects.toThrow('old query failed')

      resolveNew({
        success: true,
        data: {
          rows: [{ region: 'EU', revenue: '42' }],
          rowCount: 1,
          fields: [
            { name: 'region', dataType: 'text', dataTypeID: 25 },
            { name: 'revenue', dataType: 'numeric', dataTypeID: 1700 }
          ]
        }
      })
      expect((await succeedingNew).dataset).toEqual([{ region: 'EU', sum_rev: 42 }])

      // 6. Stale schema probe superseded by invalidate() must not write stale schema
      let resolveProbe1!: (val: IpcResponse<DataPeekQueryExecutorResult>) => void
      let resolveProbe2!: (val: IpcResponse<DataPeekQueryExecutorResult>) => void
      let probeCall = 0
      const probeHandle = createDataPeekLiveConnector({
        connection: MYSQL_CONNECTION,
        baseSql: 'SELECT * FROM sales',
        strategy: 'sql',
        executeQuery: vi.fn(
          () =>
            new Promise<IpcResponse<DataPeekQueryExecutorResult>>((resolve) => {
              probeCall += 1
              if (probeCall === 1) resolveProbe1 = resolve
              else resolveProbe2 = resolve
            })
        )
      })
      handles.push(probeHandle)
      const probeConnector = await VBI.connectors.get(probeHandle.connectorId)
      const probe1 = probeConnector.discoverSchema()
      probeHandle.invalidate()
      const probe2 = probeConnector.discoverSchema()

      resolveProbe2({
        success: true,
        data: {
          rows: [{ fresh_col: 1 }],
          rowCount: 1,
          fields: [{ name: 'fresh_col', dataType: 'int' }]
        }
      })
      expect(await probe2).toEqual([{ name: 'fresh_col', type: 'number' }])

      resolveProbe1({
        success: true,
        data: {
          rows: [{ stale_col: 'old' }],
          rowCount: 1,
          fields: [{ name: 'stale_col', dataType: 'varchar' }]
        }
      })
      expect(await probe1).toEqual([{ name: 'fresh_col', type: 'number' }])
      expect(probeHandle.getSchema()).toEqual([{ name: 'fresh_col', type: 'number' }])
    })
  })
})
