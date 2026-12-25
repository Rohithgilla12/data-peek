import {
  getAvailableChartTypes,
  getRecommendedDimensionEncodingsForChartType,
  getRecommendedMeasureEncodingsForChartType,
  type VBIChartDSLInput,
  type VBIDimension,
  type VBIMeasure
} from '@visactor/vbi'
import type { DatasetColumn } from '@visactor/vquery'

export interface VbiChartCategory {
  id: string
  label: string
  chartTypes: readonly string[]
}

export const VBI_ALL_CHART_TYPES: readonly string[] = getAvailableChartTypes()

const AVAILABLE_CHART_SET = new Set<string>(VBI_ALL_CHART_TYPES)

export const VBI_QUICK_CHART_TYPES = [
  'column',
  'bar',
  'line',
  'area',
  'pie',
  'scatter',
  'pivotTable',
  'table'
] as const

export const VBI_CHART_LABELS: Record<string, string> = {
  table: 'Table',
  pivotTable: 'Pivot Table',
  column: 'Column',
  columnParallel: 'Grouped Column',
  columnPercent: '100% Column',
  bar: 'Bar',
  barParallel: 'Grouped Bar',
  barPercent: '100% Bar',
  line: 'Line',
  area: 'Area',
  areaPercent: '100% Area',
  dualAxis: 'Dual Axis',
  waterfall: 'Waterfall',
  scatter: 'Scatter',
  pie: 'Pie',
  donut: 'Donut',
  rose: 'Rose',
  roseParallel: 'Grouped Rose',
  radar: 'Radar',
  gauge: 'Gauge',
  gaugeSegment: 'Segmented Gauge',
  funnel: 'Funnel',
  heatmap: 'Heatmap',
  boxplot: 'Box Plot',
  histogram: 'Histogram',
  treeMap: 'Treemap',
  sunburst: 'Sunburst',
  circlePacking: 'Circle Packing',
  sankey: 'Sankey',
  hierarchySankey: 'Hierarchy Sankey',
  raceBar: 'Race Bar',
  raceColumn: 'Race Column',
  raceLine: 'Race Line',
  raceScatter: 'Race Scatter',
  racePie: 'Race Pie',
  raceDonut: 'Race Donut'
}

export const VBI_CHART_CATEGORIES: readonly VbiChartCategory[] = [
  {
    id: 'table',
    label: 'Table & Pivot',
    chartTypes: ['pivotTable', 'table']
  },
  {
    id: 'bar',
    label: 'Bar & Column',
    chartTypes: [
      'column',
      'columnParallel',
      'columnPercent',
      'bar',
      'barParallel',
      'barPercent',
      'waterfall'
    ]
  },
  {
    id: 'line',
    label: 'Line & Area',
    chartTypes: ['line', 'area', 'areaPercent', 'dualAxis']
  },
  {
    id: 'part',
    label: 'Part-to-Whole',
    chartTypes: ['pie', 'donut', 'rose', 'roseParallel', 'funnel', 'radar', 'gauge', 'gaugeSegment']
  },
  {
    id: 'distribution',
    label: 'Distribution & Correlation',
    chartTypes: ['scatter', 'heatmap', 'boxplot', 'histogram']
  },
  {
    id: 'hierarchy',
    label: 'Hierarchy & Flow',
    chartTypes: ['treeMap', 'sunburst', 'circlePacking', 'sankey', 'hierarchySankey']
  },
  {
    id: 'race',
    label: 'Animated Race',
    chartTypes: ['raceBar', 'raceColumn', 'raceLine', 'raceScatter', 'racePie', 'raceDonut']
  }
]

export const VBI_WHERE_OPERATORS = [
  { value: '=', label: '=' },
  { value: '!=', label: '!=' },
  { value: '>', label: '>' },
  { value: '>=', label: '>=' },
  { value: '<', label: '<' },
  { value: '<=', label: '<=' },
  { value: 'contains', label: 'contains' },
  { value: 'not contains', label: 'not contains' },
  { value: 'icontains', label: 'icontains' }
] as const

export const VBI_AGGREGATE_LABELS: Record<string, string> = {
  sum: 'SUM',
  avg: 'AVG',
  count: 'COUNT',
  countDistinct: 'DISTINCT',
  min: 'MIN',
  max: 'MAX',
  median: 'MEDIAN',
  variance: 'VAR',
  variancePop: 'VARP',
  stddev: 'STDDEV',
  quantile: 'P50'
}

export function formatChartTypeLabel(chartType: string): string {
  if (VBI_CHART_LABELS[chartType]) {
    return VBI_CHART_LABELS[chartType]
  }
  return chartType.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())
}

/**
 * Resolves a chart type into a valid VBI chart type.
 * When `isLegacy` is `true`, legacy Recharts `'bar'` (vertical bars) is mapped to VBI `'column'`.
 * When `isLegacy` is `false`, explicit native VBI chart types (including horizontal `'bar'`) are
 * preserved verbatim.
 */
export function resolveVbiChartType(chartType?: string, isLegacy = false): string {
  if (!chartType) return 'column'
  if (isLegacy && chartType === 'bar') return 'column'
  if (AVAILABLE_CHART_SET.has(chartType)) return chartType
  return 'column'
}

/**
 * Maps legacy Data-Peek Recharts chart types (`bar | line | pie | area`) into their
 * semantic VBI equivalents, while passing through any valid VBI chart type unchanged.
 */
export function mapLegacyChartTypeToVbi(chartType?: string): string {
  return resolveVbiChartType(chartType, true)
}

export interface InitialVbiDslOptions {
  connectorId: string
  schema: DatasetColumn[]
  xKey?: string
  yKeys?: string[]
  chartType?: string
  /**
   * When `true` (default), treats `'bar'` as a legacy Recharts vertical bar chart (`'column'`).
   * Pass `false` when `chartType` is an explicit native VBI chart type (e.g. `config.vbi.chartType`).
   */
  isLegacyChartType?: boolean
  theme?: 'light' | 'dark'
  limit?: number
}

const SINGLE_MEASURE_DEFAULT_TYPES = new Set([
  'pie',
  'donut',
  'funnel',
  'gauge',
  'gaugeSegment',
  'heatmap',
  'histogram',
  'boxplot'
])

const MULTI_DIMENSION_DEFAULT_TYPES = new Set(['pivotTable', 'heatmap', 'sankey'])

/**
 * Builds a valid initial `VBIChartDSLInput` from inferred result-row schema and optional
 * legacy `xKey`/`yKeys` hints, assigning chart-appropriate encodings via VBI metadata.
 */
export function buildInitialVbiChartDsl(options: InitialVbiDslOptions): VBIChartDSLInput {
  const {
    connectorId,
    schema,
    xKey,
    yKeys,
    isLegacyChartType = true,
    theme = 'dark',
    limit
  } = options
  const vbiChartType = resolveVbiChartType(options.chartType, isLegacyChartType)
  const columnMap = new Map(schema.map((col) => [col.name, col]))

  const nonNumericColumns = schema.filter((col) => col.type !== 'number')
  const numericColumns = schema.filter((col) => col.type === 'number')

  const dimensionNames: string[] = []
  if (xKey && columnMap.has(xKey)) {
    dimensionNames.push(xKey)
  }

  const desiredDimCount = MULTI_DIMENSION_DEFAULT_TYPES.has(vbiChartType) ? 2 : 1
  for (const col of nonNumericColumns) {
    if (dimensionNames.length >= desiredDimCount) break
    if (!dimensionNames.includes(col.name)) {
      dimensionNames.push(col.name)
    }
  }
  if (dimensionNames.length === 0 && schema.length > 0) {
    dimensionNames.push(schema[0].name)
  }

  const measureNames: string[] = []
  if (yKeys && yKeys.length > 0) {
    for (const key of yKeys) {
      if (columnMap.has(key) && !measureNames.includes(key)) {
        measureNames.push(key)
      }
    }
  }

  if (measureNames.length === 0) {
    const desiredMeasureCount =
      vbiChartType === 'scatter' || vbiChartType === 'dualAxis'
        ? 2
        : SINGLE_MEASURE_DEFAULT_TYPES.has(vbiChartType)
          ? 1
          : Math.min(2, numericColumns.length)

    for (const col of numericColumns) {
      if (measureNames.length >= desiredMeasureCount) break
      if (!dimensionNames.includes(col.name)) {
        measureNames.push(col.name)
      }
    }
    if (measureNames.length === 0 && numericColumns.length > 0) {
      measureNames.push(numericColumns[0].name)
    }
  }

  const dimEncodings = getRecommendedDimensionEncodingsForChartType(
    vbiChartType,
    dimensionNames.length
  )
  const dimensions: VBIDimension[] = dimensionNames.map((field, index) => ({
    id: `dim-${index + 1}`,
    field,
    alias: field,
    encoding: dimEncodings[index]
  }))

  let measures: VBIMeasure[]
  if (measureNames.length > 0) {
    const meaEncodings = getRecommendedMeasureEncodingsForChartType(
      vbiChartType,
      measureNames.length
    )
    measures = measureNames.map((field, index) => {
      const col = columnMap.get(field)
      const func = col?.type === 'number' ? 'sum' : 'count'
      return {
        id: `mea-${index + 1}`,
        field,
        alias: field,
        aggregate: { func },
        encoding: meaEncodings[index]
      }
    })
  } else if (schema.length > 0) {
    const [encoding] = getRecommendedMeasureEncodingsForChartType(vbiChartType, 1)
    measures = [
      {
        id: 'mea-1',
        field: schema[0].name,
        alias: `${schema[0].name}_count`,
        aggregate: { func: 'count' },
        encoding
      }
    ]
  } else {
    measures = []
  }

  return {
    connectorId,
    chartType: vbiChartType,
    dimensions,
    measures,
    theme,
    locale: 'en-US',
    ...(limit ? { limit } : {}),
    version: 0
  }
}
