import { afterEach, describe, expect, it } from 'vitest'
import {
  VBI,
  getMissingRequiredChannels,
  transitionDimensionEncodings,
  transitionMeasureEncodings
} from '@visactor/vbi'
import {
  Builder as VSeedBuilder,
  isPivotTable,
  isTable,
  isVChart,
  registerAll,
  type VSeed
} from '@visactor/vseed'
import {
  VBI_ALL_CHART_TYPES,
  buildInitialVbiChartDsl,
  mapLegacyChartTypeToVbi,
  resolveVbiChartType
} from '../vbi-chart-catalog'
import {
  createResultRowsConnector,
  queryFieldsToColumnHints,
  type VbiResultRowsConnectorHandle
} from '../vbi-connector'

registerAll()

const SAMPLE_ROWS: Record<string, unknown>[] = [
  {
    quarter: '2025-Q1',
    region: 'NA',
    category: 'Database',
    revenue: 1200,
    profit: 420,
    orders: 40
  },
  {
    quarter: '2025-Q1',
    region: 'EU',
    category: 'Analytics',
    revenue: 900,
    profit: 310,
    orders: 28
  },
  {
    quarter: '2025-Q2',
    region: 'NA',
    category: 'Analytics',
    revenue: 1500,
    profit: 530,
    orders: 51
  },
  { quarter: '2025-Q2', region: 'EU', category: 'Database', revenue: 1100, profit: 390, orders: 35 }
]

describe('VBI chart builder, encoding transitions, undo/redo, and VSeed output', () => {
  const handles: VbiResultRowsConnectorHandle[] = []

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()?.dispose()
    }
  })

  it('exposes all 36 VBI chart types and maps legacy Recharts types cleanly', () => {
    expect(VBI_ALL_CHART_TYPES.length).toBeGreaterThanOrEqual(36)
    expect(VBI_ALL_CHART_TYPES).toContain('pivotTable')
    expect(VBI_ALL_CHART_TYPES).toContain('dualAxis')
    expect(VBI_ALL_CHART_TYPES).toContain('heatmap')

    expect(mapLegacyChartTypeToVbi('bar')).toBe('column')
    expect(mapLegacyChartTypeToVbi('line')).toBe('line')
    expect(mapLegacyChartTypeToVbi('pie')).toBe('pie')
    expect(mapLegacyChartTypeToVbi('area')).toBe('area')
    expect(mapLegacyChartTypeToVbi('pivotTable')).toBe('pivotTable')

    // Native VBI `bar` (horizontal bar) is preserved when isLegacy = false
    expect(resolveVbiChartType('bar', false)).toBe('bar')
    expect(resolveVbiChartType('bar', true)).toBe('column')
  })

  it('preserves native VBI horizontal bar chartType & encodings while mapping legacy bar to column', () => {
    const handle = createResultRowsConnector(SAMPLE_ROWS)
    handles.push(handle)

    const nativeBarDsl = buildInitialVbiChartDsl({
      connectorId: handle.connectorId,
      schema: handle.getSchema(),
      xKey: 'quarter',
      yKeys: ['revenue'],
      chartType: 'bar',
      isLegacyChartType: false
    })
    expect(nativeBarDsl.chartType).toBe('bar')
    expect(nativeBarDsl.dimensions?.[0]).toMatchObject({ field: 'quarter', encoding: 'yAxis' })
    expect(nativeBarDsl.measures?.[0]).toMatchObject({ field: 'revenue', encoding: 'xAxis' })

    const legacyBarDsl = buildInitialVbiChartDsl({
      connectorId: handle.connectorId,
      schema: handle.getSchema(),
      xKey: 'quarter',
      yKeys: ['revenue'],
      chartType: 'bar',
      isLegacyChartType: true
    })
    expect(legacyBarDsl.chartType).toBe('column')
    expect(legacyBarDsl.dimensions?.[0]).toMatchObject({ field: 'quarter', encoding: 'xAxis' })
    expect(legacyBarDsl.measures?.[0]).toMatchObject({ field: 'revenue', encoding: 'yAxis' })
  })

  it('initializes SUM measures for PostgreSQL string-encoded numeric aggregates and unregisters builders cleanly', async () => {
    const pgRows = [
      { region: 'NA', total_revenue: '1200.50', order_count: '10' },
      { region: 'EU', total_revenue: '800.25', order_count: '5' }
    ]
    const handle = createResultRowsConnector(pgRows, {
      columns: queryFieldsToColumnHints([
        { name: 'region', dataType: 'text', dataTypeID: 25 },
        { name: 'total_revenue', dataType: 'numeric', dataTypeID: 1700 },
        { name: 'order_count', dataType: 'bigint', dataTypeID: 20 }
      ])
    })
    handles.push(handle)

    const dsl = buildInitialVbiChartDsl({
      connectorId: handle.connectorId,
      schema: handle.getSchema(),
      xKey: 'region',
      yKeys: ['total_revenue']
    })

    expect(dsl.measures?.[0]).toMatchObject({
      field: 'total_revenue',
      aggregate: { func: 'sum' }
    })

    const builder = VBI.chart.create(dsl)
    const uuid = builder.getUUID()
    expect(VBI.resources.chart.has(uuid)).toBe(true)

    const vseed = (await builder.buildVSeed()) as VSeed & { dataset?: Record<string, unknown>[] }
    const sum = (vseed.dataset ?? []).reduce((acc, row) => acc + Number(row['mea-1'] ?? 0), 0)
    expect(sum).toBe(2000.75)

    VBI.resources.chart.unregister(uuid)
    builder.undoManager.destroy()
    builder.doc.destroy()
    expect(VBI.resources.chart.has(uuid)).toBe(false)
  })

  it('evaluates VBI calculations end-to-end via builder.buildVSeed() without dropping rows', async () => {
    const handle = createResultRowsConnector([
      { region: 'NA', revenue: '300.00', cost: '120.00' },
      { region: 'EU', revenue: '150.00', cost: '50.00' }
    ])
    handles.push(handle)

    const builder = VBI.chart.create({
      connectorId: handle.connectorId,
      chartType: 'column',
      dimensions: [{ id: 'dim1', field: 'region', alias: 'Region', encoding: 'xAxis' }],
      measures: [
        {
          id: 'mea1',
          field: 'revenue',
          alias: 'Revenue',
          aggregate: { func: 'sum' },
          encoding: 'yAxis'
        },
        { id: 'mea2', field: 'cost', alias: 'Cost', aggregate: { func: 'sum' }, encoding: 'yAxis' }
      ],
      calculations: [
        { id: 'calc_profit', alias: 'Profit', expr: 'mea1 - mea2', encoding: 'yAxis' }
      ],
      theme: 'dark',
      locale: 'en-US',
      version: 0
    })

    const vseed = (await builder.buildVSeed()) as VSeed & { dataset?: Record<string, unknown>[] }
    expect(vseed.dataset).toHaveLength(2)
    const byRegion = new Map((vseed.dataset ?? []).map((r) => [r.dim1, r.calc_profit]))
    expect(byRegion.get('NA')).toBe(180)
    expect(byRegion.get('EU')).toBe(100)

    VBI.resources.chart.unregister(builder.getUUID())
    builder.undoManager.destroy()
    builder.doc.destroy()
  })

  it('supports DSL round-trip and Yjs UndoManager undo/redo across mutations', () => {
    const handle = createResultRowsConnector(SAMPLE_ROWS)
    handles.push(handle)

    const initialDsl = buildInitialVbiChartDsl({
      connectorId: handle.connectorId,
      schema: handle.getSchema(),
      xKey: 'quarter',
      yKeys: ['revenue', 'profit'],
      chartType: 'bar'
    })

    const builder = VBI.chart.create(initialDsl)
    builder.undoManager.clear()

    expect(builder.chartType.getChartType()).toBe('column')
    expect(builder.undoManager.canUndo()).toBe(false)

    // Mutation 1: switch chart type to pivotTable
    builder.chartType.changeChartType('pivotTable')
    expect(builder.chartType.getChartType()).toBe('pivotTable')
    expect(builder.undoManager.canUndo()).toBe(true)

    // Mutation 2: add a second dimension and a where filter
    builder.dimensions.add('region', () => {})
    builder.whereFilter.add('region', (node) => node.setOperator('=').setValue('NA'))

    const snapshot = builder.build()
    expect(snapshot.dimensions).toHaveLength(2)
    expect(snapshot.whereFilter.conditions).toHaveLength(1)

    // Undo filter
    expect(builder.undoManager.undo()).toBe(true)
    expect(builder.build().whereFilter.conditions).toHaveLength(0)

    // Undo second dimension
    expect(builder.undoManager.undo()).toBe(true)
    expect(builder.build().dimensions).toHaveLength(1)

    // Undo chartType change back to column
    expect(builder.undoManager.undo()).toBe(true)
    expect(builder.chartType.getChartType()).toBe('column')
    expect(builder.undoManager.canRedo()).toBe(true)

    // Redo chartType change back to pivotTable
    expect(builder.undoManager.redo()).toBe(true)
    expect(builder.chartType.getChartType()).toBe('pivotTable')

    // Full DSL round-trip via replaceDSL
    builder.replaceDSL(snapshot)
    expect(builder.build().chartType).toBe('pivotTable')
    expect(builder.build().dimensions).toHaveLength(2)
    expect(builder.build().whereFilter.conditions).toHaveLength(1)

    builder.undoManager.destroy()
  })

  it('preserves and transitions dimension & measure encodings across chart types', () => {
    const dimPreferences = new Map()
    const meaPreferences = new Map()

    const toPivotDims = transitionDimensionEncodings(
      'column',
      'pivotTable',
      [
        { id: 'd1', encoding: 'xAxis' },
        { id: 'd2', encoding: 'color' }
      ],
      dimPreferences
    )
    expect(toPivotDims).toEqual(['column', 'row'])

    const backToColumnDims = transitionDimensionEncodings(
      'pivotTable',
      'column',
      [
        { id: 'd1', encoding: toPivotDims[0] },
        { id: 'd2', encoding: toPivotDims[1] }
      ],
      dimPreferences
    )
    expect(backToColumnDims).toEqual(['xAxis', 'color'])

    const toBarMeasures = transitionMeasureEncodings(
      'column',
      'bar',
      [{ id: 'm1', encoding: 'yAxis' }],
      meaPreferences
    )
    expect(toBarMeasures[0]).toBe('xAxis')

    const toPieMeasures = transitionMeasureEncodings(
      'bar',
      'pie',
      [{ id: 'm1', encoding: toBarMeasures[0] }],
      meaPreferences
    )
    expect(toPieMeasures[0]).toBe('angle')

    // Missing required channels check
    const missingForScatter = getMissingRequiredChannels('scatter', {
      dimensions: [{ encoding: 'color' }],
      measures: [{ encoding: 'xAxis' }]
    })
    expect(missingForScatter.measures).toEqual(['yAxis'])
  })

  it('builds valid VSeed and VChart/VTable specs for PivotTable, Table, and diverse Canvas charts', async () => {
    const handle = createResultRowsConnector(SAMPLE_ROWS)
    handles.push(handle)

    const initialDsl = buildInitialVbiChartDsl({
      connectorId: handle.connectorId,
      schema: handle.getSchema(),
      xKey: 'quarter',
      yKeys: ['revenue', 'profit'],
      chartType: 'pivotTable'
    })

    const builder = VBI.chart.create(initialDsl)

    // 1. PivotTable spec
    const pivotVSeed = (await builder.buildVSeed()) as VSeed
    expect(isPivotTable(pivotVSeed)).toBe(true)
    const pivotSpec = VSeedBuilder.from({ ...pivotVSeed, theme: 'dark' }).build()
    expect(pivotSpec).toBeTruthy()

    // 2. Flat Table spec
    builder.chartType.changeChartType('table')
    const tableVSeed = (await builder.buildVSeed()) as VSeed
    expect(isTable(tableVSeed)).toBe(true)
    expect(VSeedBuilder.from({ ...tableVSeed, theme: 'light' }).build()).toBeTruthy()

    // 3. Multi-chart Canvas VChart specs
    const chartTypes = [
      'column',
      'bar',
      'line',
      'area',
      'pie',
      'donut',
      'scatter',
      'dualAxis',
      'radar'
    ]
    for (const nextType of chartTypes) {
      builder.chartType.changeChartType(nextType)
      const chartVSeed = (await builder.buildVSeed()) as VSeed
      expect(isVChart(chartVSeed), `expected isVChart for ${nextType}`).toBe(true)

      const darkSpec = VSeedBuilder.from({ ...chartVSeed, theme: 'dark' }).build()
      const lightSpec = VSeedBuilder.from({ ...chartVSeed, theme: 'light' }).build()
      expect(darkSpec).toBeTruthy()
      expect(lightSpec).toBeTruthy()
    }

    // 4. Verify whereFilter actually filters the in-memory VSeed dataset
    builder.chartType.changeChartType('column')
    builder.whereFilter.add('region', (node) => node.setOperator('=').setValue('NA'))
    const filteredVSeed = (await builder.buildVSeed()) as VSeed & {
      dataset?: Record<string, unknown>[]
    }
    expect(Array.isArray(filteredVSeed.dataset)).toBe(true)
    expect(filteredVSeed.dataset!.length).toBeGreaterThan(0)
    // Sum of revenue for NA in Q1 (1200) and Q2 (1500) = 2700 total (not 4700)
    const totalRevenue = filteredVSeed.dataset!.reduce((acc, row) => {
      const value = Number(row['mea-1'] ?? row.revenue ?? 0)
      return acc + (Number.isFinite(value) ? value : 0)
    }, 0)
    expect(totalRevenue).toBe(2700)

    builder.undoManager.destroy()
  })

  it('executes nested AND/OR tree filters, multi-channel mappings, aggregations, and queryMode', async () => {
    const handle = createResultRowsConnector([
      ...SAMPLE_ROWS,
      {
        quarter: '2025-Q2',
        region: 'APAC',
        category: 'Observability',
        revenue: 600,
        profit: 180,
        orders: 20
      }
    ])
    handles.push(handle)

    // Nested AND/OR whereFilter: (region = 'NA' OR region = 'EU') AND revenue >= 1100
    // Matching rows: NA Q1 (1200), NA Q2 (1500), EU Q2 (1100) => sum = 3800
    const builder = VBI.chart.create({
      connectorId: handle.connectorId,
      chartType: 'columnParallel',
      dimensions: [
        { id: 'dim-quarter', field: 'quarter', alias: 'Quarter', encoding: 'xAxis' },
        { id: 'dim-region', field: 'region', alias: 'Region', encoding: 'color' }
      ],
      measures: [
        {
          id: 'mea-rev',
          field: 'revenue',
          alias: 'Revenue',
          aggregate: { func: 'sum' },
          encoding: 'yAxis'
        }
      ],
      whereFilter: {
        id: 'root',
        op: 'and',
        conditions: [
          {
            id: 'grp-region',
            op: 'or',
            conditions: [
              { id: 'f-na', field: 'region', op: '=', value: 'NA' },
              { id: 'f-eu', field: 'region', op: '=', value: 'EU' }
            ]
          },
          { id: 'f-min-rev', field: 'revenue', op: '>=', value: 1100 }
        ]
      },
      theme: 'dark',
      locale: 'en-US',
      version: 0
    })

    const nestedFilteredSeed = (await builder.buildVSeed()) as VSeed & {
      dataset?: Record<string, unknown>[]
    }
    const nestedSum = (nestedFilteredSeed.dataset ?? []).reduce((acc, row) => {
      const value = Number(row['mea-rev'] ?? row.revenue ?? 0)
      return acc + (Number.isFinite(value) ? value : 0)
    }, 0)
    expect(nestedSum).toBe(3800)

    // Multi-channel scatter (xAxis, yAxis, size, color) + statistical avg aggregation + limit
    builder.replaceDSL({
      connectorId: handle.connectorId,
      chartType: 'scatter',
      dimensions: [{ id: 'dim-cat', field: 'category', alias: 'Category', encoding: 'color' }],
      measures: [
        {
          id: 'm-x',
          field: 'orders',
          alias: 'Avg Orders',
          aggregate: { func: 'avg' },
          encoding: 'xAxis'
        },
        {
          id: 'm-y',
          field: 'revenue',
          alias: 'Sum Revenue',
          aggregate: { func: 'sum' },
          encoding: 'yAxis'
        },
        {
          id: 'm-s',
          field: 'profit',
          alias: 'Max Profit',
          aggregate: { func: 'max' },
          encoding: 'size'
        }
      ],
      limit: 10,
      theme: 'dark',
      locale: 'en-US',
      version: 0
    })
    const scatterSeed = (await builder.buildVSeed()) as VSeed
    expect(isVChart(scatterSeed)).toBe(true)
    expect(VSeedBuilder.from(scatterSeed).build()).toBeTruthy()

    // Detail mode table
    builder.queryMode.setMode('detail')
    builder.chartType.changeChartType('table')
    const detailSeed = (await builder.buildVSeed()) as VSeed
    expect(isTable(detailSeed)).toBe(true)

    builder.undoManager.destroy()
  })
})
