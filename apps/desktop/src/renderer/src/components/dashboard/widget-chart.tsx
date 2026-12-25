import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Cell,
  ResponsiveContainer
} from 'recharts'
import {
  Button,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  type ChartConfig
} from '@data-peek/ui'
import { LayoutGridIcon, SpinnerIcon } from '@/components/icons'
import type { ChartWidgetConfig, QueryField } from '@shared/index'
import { lazy, Suspense, useMemo, useCallback, useState } from 'react'
import { seriesColors } from '@/lib/chart-palette'
import { parseCellDate } from '@/lib/sort-model'

const LazyVbiInlineChart = lazy(() =>
  import('@/components/vbi/vbi-inline-chart').then((m) => ({ default: m.VbiInlineChart }))
)
const LazyVbiVisualExplorer = lazy(() =>
  import('@/components/vbi/vbi-visual-explorer').then((m) => ({ default: m.VbiVisualExplorer }))
)

interface WidgetChartProps {
  config: ChartWidgetConfig
  data: Record<string, unknown>[]
  fields?: QueryField[]
}

/**
 * Detects the data type of the first non-null, non-undefined value in an array.
 *
 * Inspects the first present value and classifies it as a number, date, or string.
 *
 * @param values - Array of values to inspect
 * @returns `'number'` if the value is a number, `'date'` if the value is a `Date` instance or a string that parses as a date and matches a `YYYY-MM` prefix, `'string'` otherwise
 */
function detectDataType(values: unknown[]): 'number' | 'date' | 'string' {
  const sample = values.find((v) => v !== null && v !== undefined)
  if (typeof sample === 'number') return 'number'
  if (sample instanceof Date) return 'date'
  if (typeof sample === 'string') {
    if (!isNaN(Date.parse(sample)) && sample.match(/^\d{4}-\d{2}/)) {
      return 'date'
    }
  }
  return 'string'
}

/**
 * Format a value for display according to the specified output type.
 *
 * @param value - The value to format; may be a number, Date, date-string/number, or any other value
 * @param type - The target format: `'number'`, `'date'`, or `'string'`
 * @returns `'N/A'` if `value` is `null` or `undefined`; otherwise a locale-formatted number (max 2 decimals) when `type` is `'number'`, a locale date string when `type` is `'date'`, or the value converted to a string for `'string'`
 */
function formatValue(value: unknown, type: 'number' | 'date' | 'string'): string {
  if (value === null || value === undefined) return 'N/A'
  if (type === 'number' && typeof value === 'number') {
    return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  }
  if (type === 'date') {
    const date = typeof value === 'string' ? parseCellDate(value) : new Date(value as number | Date)
    return date.toLocaleDateString()
  }
  return String(value)
}

/**
 * Renders a responsive chart (bar, line, area, or pie) based on the provided configuration and data.
 *
 * The component auto-detects the x-axis value type (number, date, or string), formats axis labels and tooltips,
 * generates per-series labels and colors, and conditionally shows grid and legend entries.
 *
 * @param props.config - ChartWidgetConfig that specifies chartType, xKey, yKeys, optional colors, and display options.
 * @param props.data - Array of data records used as the chart dataset; each record must contain the configured xKey and yKeys.
 * @returns A JSX element containing the rendered chart configured according to `config` and populated with `data`.
 */
export function WidgetChart({ config, data, fields }: WidgetChartProps) {
  const {
    chartType,
    xKey,
    yKeys,
    colors: suppliedColors,
    showLegend = true,
    showGrid = true,
    title,
    vbi
  } = config
  const [isExplorerOpen, setIsExplorerOpen] = useState(false)
  const colors = useMemo(
    () => seriesColors(Math.max(yKeys.length, data.length), suppliedColors),
    [yKeys.length, data.length, suppliedColors]
  )

  const xDataType = useMemo(() => {
    const xValues = data.map((d) => d[xKey])
    return detectDataType(xValues)
  }, [data, xKey])

  const chartConfig = useMemo(() => {
    const cfg: ChartConfig = {}
    yKeys.forEach((key, index) => {
      cfg[key] = {
        label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        color: colors[index % colors.length]
      }
    })
    return cfg
  }, [yKeys, colors])

  const formatXAxis = useCallback(
    (value: unknown) => {
      if (xDataType === 'date') {
        const date =
          typeof value === 'string' ? parseCellDate(value) : new Date(value as number | Date)
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      }
      const str = String(value)
      return str.length > 10 ? str.slice(0, 10) + '...' : str
    },
    [xDataType]
  )

  if (data.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        No data available
      </div>
    )
  }

  return (
    <div className="group relative h-full w-full min-h-0">
      <div className="absolute right-1 top-1 z-10 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-6 gap-1 px-2 text-2xs shadow-xs"
          onClick={() => setIsExplorerOpen(true)}
          title="Explore with interactive charts & pivot table"
          data-testid="widget-chart-vbi-explore"
        >
          <LayoutGridIcon className="size-3" />
          <span>Explore</span>
        </Button>
      </div>

      {vbi ? (
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
              <SpinnerIcon className="size-4 animate-spin text-primary" />
              <span>Loading chart...</span>
            </div>
          }
        >
          <LazyVbiInlineChart
            rows={data}
            columns={fields}
            xKey={xKey}
            yKeys={yKeys}
            chartType={vbi.chartType ?? chartType}
            isLegacyChartType={!vbi.chartType}
            dsl={vbi.dsl}
            minHeight={180}
            className="h-full w-full"
          />
        </Suspense>
      ) : (
        <ChartContainer config={chartConfig} className="h-full w-full min-h-0">
          {chartType === 'bar' && (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                {showGrid && (
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    className="stroke-border/30"
                  />
                )}
                <XAxis
                  dataKey={xKey}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatXAxis}
                  tick={{ fontSize: 10 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => formatValue(v, 'number')}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label) => formatValue(label, xDataType)}
                    />
                  }
                />
                {showLegend && yKeys.length > 1 && (
                  <ChartLegend
                    content={({ payload, verticalAlign }) => (
                      <ChartLegendContent
                        payload={
                          payload as { value?: string; dataKey?: string | number; color?: string }[]
                        }
                        verticalAlign={verticalAlign}
                      />
                    )}
                  />
                )}
                {yKeys.map((key, index) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    fill={colors[index % colors.length]}
                    radius={[2, 2, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          )}

          {chartType === 'line' && (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                {showGrid && (
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    className="stroke-border/30"
                  />
                )}
                <XAxis
                  dataKey={xKey}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatXAxis}
                  tick={{ fontSize: 10 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => formatValue(v, 'number')}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label) => formatValue(label, xDataType)}
                    />
                  }
                />
                {showLegend && yKeys.length > 1 && (
                  <ChartLegend
                    content={({ payload, verticalAlign }) => (
                      <ChartLegendContent
                        payload={
                          payload as { value?: string; dataKey?: string | number; color?: string }[]
                        }
                        verticalAlign={verticalAlign}
                      />
                    )}
                  />
                )}
                {yKeys.map((key, index) => (
                  <Line
                    key={key}
                    type="monotone"
                    dataKey={key}
                    stroke={colors[index % colors.length]}
                    strokeWidth={2}
                    dot={data.length <= 15}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}

          {chartType === 'area' && (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                <defs>
                  {yKeys.map((key, index) => (
                    <linearGradient
                      key={key}
                      id={`widget-gradient-${key}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="5%"
                        stopColor={colors[index % colors.length]}
                        stopOpacity={0.3}
                      />
                      <stop
                        offset="95%"
                        stopColor={colors[index % colors.length]}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  ))}
                </defs>
                {showGrid && (
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    className="stroke-border/30"
                  />
                )}
                <XAxis
                  dataKey={xKey}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatXAxis}
                  tick={{ fontSize: 10 }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => formatValue(v, 'number')}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label) => formatValue(label, xDataType)}
                    />
                  }
                />
                {showLegend && yKeys.length > 1 && (
                  <ChartLegend
                    content={({ payload, verticalAlign }) => (
                      <ChartLegendContent
                        payload={
                          payload as { value?: string; dataKey?: string | number; color?: string }[]
                        }
                        verticalAlign={verticalAlign}
                      />
                    )}
                  />
                )}
                {yKeys.map((key, index) => (
                  <Area
                    key={key}
                    type="monotone"
                    dataKey={key}
                    stroke={colors[index % colors.length]}
                    fill={`url(#widget-gradient-${key})`}
                    strokeWidth={2}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          )}

          {chartType === 'pie' && (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label) => formatValue(label, xDataType)}
                    />
                  }
                />
                <Pie
                  data={data}
                  dataKey={yKeys[0]}
                  nameKey={xKey}
                  cx="50%"
                  cy="50%"
                  outerRadius="80%"
                  innerRadius="40%"
                  paddingAngle={2}
                  label={({ name, percent }) =>
                    `${String(name).slice(0, 8)}${String(name).length > 8 ? '..' : ''} (${((percent ?? 0) * 100).toFixed(0)}%)`
                  }
                  labelLine={{ strokeWidth: 1 }}
                >
                  {data.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          )}
        </ChartContainer>
      )}

      <Dialog open={isExplorerOpen} onOpenChange={setIsExplorerOpen}>
        <DialogContent className="max-w-6xl sm:max-w-6xl p-4">
          <DialogHeader>
            <DialogTitle className="text-base">{title || 'Visual Explorer'}</DialogTitle>
            <DialogDescription className="font-sans text-xs">
              Explore query results across interactive charts, pivot tables, filters, and field
              mappings.
            </DialogDescription>
          </DialogHeader>
          {isExplorerOpen && (
            <Suspense
              fallback={
                <div className="flex h-[560px] items-center justify-center gap-2 text-xs text-muted-foreground">
                  <SpinnerIcon className="size-4 animate-spin text-primary" />
                  <span>Loading visual builder...</span>
                </div>
              }
            >
              <LazyVbiVisualExplorer
                rows={data}
                columns={fields}
                initialXKey={xKey}
                initialYKeys={yKeys}
                initialChartType={vbi?.chartType ?? chartType}
                isLegacyChartType={!vbi?.chartType}
                initialDsl={vbi?.dsl}
                title={title}
                height={620}
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
