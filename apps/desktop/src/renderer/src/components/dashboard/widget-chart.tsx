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
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type ChartConfig
} from '@data-peek/ui'
import { LayoutGridIcon, SaveIcon, SpinnerIcon, UndoIcon } from '@/components/icons'
import type { ChartWidgetConfig, QueryField, Widget } from '@shared/index'
import { lazy, Suspense, useEffect, useMemo, useCallback, useRef, useState } from 'react'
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
  onSaveVbi?: (vbi: ChartWidgetConfig['vbi']) => Promise<void>
}

export function buildSavedVbiConfig(
  dsl: Record<string, unknown>
): NonNullable<ChartWidgetConfig['vbi']> {
  const { connectorId: _ephemeralConnectorId, ...persistedDsl } = dsl
  const chartType = typeof dsl.chartType === 'string' ? dsl.chartType : undefined
  return {
    ...(chartType ? { chartType } : {}),
    dsl: persistedDsl
  }
}

export async function runScopedExplorerMutation(options: {
  getCurrentSession: () => number
  execute: () => Promise<void>
  onStart: () => void
  onSuccess: () => void
  onError: (message: string) => void
  onFinally: () => void
  fallbackErrorMessage: string
}): Promise<boolean> {
  const initiatingSession = options.getCurrentSession()
  options.onStart()
  try {
    await options.execute()
    if (options.getCurrentSession() !== initiatingSession) {
      return false
    }
    options.onSuccess()
    return true
  } catch (err) {
    if (options.getCurrentSession() === initiatingSession) {
      options.onError(err instanceof Error ? err.message : options.fallbackErrorMessage)
    }
    return false
  } finally {
    if (options.getCurrentSession() === initiatingSession) {
      options.onFinally()
    }
  }
}

export async function persistWidgetVbiConfig(options: {
  widget: Widget
  dashboardId: string
  vbi: ChartWidgetConfig['vbi']
  updateWidget: (
    dashboardId: string,
    widgetId: string,
    updates: { config: ChartWidgetConfig }
  ) => Promise<{ success: boolean; error?: string }>
}): Promise<void> {
  const { widget, dashboardId, vbi, updateWidget } = options
  if (widget.config.widgetType !== 'chart') return
  const currentConfig = widget.config as ChartWidgetConfig
  const nextConfig: ChartWidgetConfig = { ...currentConfig }
  if (vbi) {
    nextConfig.vbi = vbi
  } else {
    delete nextConfig.vbi
  }
  const result = await updateWidget(dashboardId, widget.id, { config: nextConfig })
  if (!result.success) {
    throw new Error(result.error || 'Failed to save widget visualization')
  }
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
export function WidgetChart({ config, data, fields, onSaveVbi }: WidgetChartProps) {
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
  const [draftDsl, setDraftDsl] = useState<Record<string, unknown> | null>(null)
  const [isSavingVbi, setIsSavingVbi] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const exploreButtonRef = useRef<HTMLButtonElement>(null)
  const explorerSessionRef = useRef(0)

  useEffect(() => {
    if (data.length === 0) {
      explorerSessionRef.current += 1
      setIsExplorerOpen(false)
      setDraftDsl(null)
      setSaveError(null)
      setIsSavingVbi(false)
    }
  }, [data.length])

  const handleExplorerOpenChange = useCallback(
    (open: boolean) => {
      if (!open && isSavingVbi) return
      explorerSessionRef.current += 1
      setIsExplorerOpen(open)
      if (!open) {
        setDraftDsl(null)
        setSaveError(null)
      }
    },
    [isSavingVbi]
  )

  const handleDraftDslChange = useCallback((dsl: unknown) => {
    if (dsl && typeof dsl === 'object') {
      setDraftDsl({ ...(dsl as Record<string, unknown>) })
    }
  }, [])

  const handleSaveToWidget = useCallback(async () => {
    if (!onSaveVbi || !draftDsl || isSavingVbi) return
    const payload = buildSavedVbiConfig(draftDsl)
    await runScopedExplorerMutation({
      getCurrentSession: () => explorerSessionRef.current,
      execute: () => onSaveVbi(payload),
      onStart: () => {
        setIsSavingVbi(true)
        setSaveError(null)
      },
      onSuccess: () => {
        explorerSessionRef.current += 1
        setIsExplorerOpen(false)
        setDraftDsl(null)
        setIsSavingVbi(false)
      },
      onError: (message) => {
        setSaveError(message)
      },
      onFinally: () => {
        setIsSavingVbi(false)
      },
      fallbackErrorMessage: 'Failed to save widget visualization'
    })
  }, [onSaveVbi, draftDsl, isSavingVbi])

  const handleResetToStandard = useCallback(async () => {
    if (!onSaveVbi || isSavingVbi) return
    await runScopedExplorerMutation({
      getCurrentSession: () => explorerSessionRef.current,
      execute: () => onSaveVbi(undefined),
      onStart: () => {
        setIsSavingVbi(true)
        setSaveError(null)
      },
      onSuccess: () => {
        explorerSessionRef.current += 1
        setIsExplorerOpen(false)
        setDraftDsl(null)
        setIsSavingVbi(false)
      },
      onError: (message) => {
        setSaveError(message)
      },
      onFinally: () => {
        setIsSavingVbi(false)
      },
      fallbackErrorMessage: 'Failed to reset widget chart'
    })
  }, [onSaveVbi, isSavingVbi])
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
          ref={exploreButtonRef}
          type="button"
          variant="secondary"
          size="sm"
          className="h-6 gap-1 px-2 text-2xs shadow-xs"
          onClick={() => handleExplorerOpenChange(true)}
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

      <Dialog open={isExplorerOpen} onOpenChange={handleExplorerOpenChange}>
        <DialogContent
          className="flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-6xl sm:max-w-6xl flex-col gap-3 overflow-hidden p-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            exploreButtonRef.current?.focus()
          }}
        >
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-base">{title || 'Visual Explorer'}</DialogTitle>
            <DialogDescription className="font-sans text-xs">
              Explore query results across interactive charts, pivot tables, filters, and field
              mappings.
            </DialogDescription>
          </DialogHeader>
          {isExplorerOpen && (
            <div className="min-h-0 flex-1 overflow-auto">
              <Suspense
                fallback={
                  <div className="flex h-[min(560px,60vh)] items-center justify-center gap-2 text-xs text-muted-foreground">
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
                  height="min(580px, calc(100vh - 13rem))"
                  className="min-h-[300px]"
                  onDslChange={onSaveVbi ? handleDraftDslChange : undefined}
                />
              </Suspense>
            </div>
          )}
          {saveError && (
            <div className="shrink-0 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              <span className="font-sans">{saveError}</span>
            </div>
          )}
          {onSaveVbi && (
            <DialogFooter className="shrink-0 flex items-center gap-2 sm:justify-between">
              <div>
                {vbi && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground hover:text-foreground"
                    disabled={isSavingVbi}
                    onClick={handleResetToStandard}
                    data-testid="widget-chart-vbi-reset"
                  >
                    <UndoIcon className="size-3.5" />
                    Reset to Standard Chart
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSavingVbi}
                  onClick={() => handleExplorerOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  disabled={!draftDsl || isSavingVbi}
                  onClick={handleSaveToWidget}
                  data-testid="widget-chart-vbi-save"
                >
                  {isSavingVbi ? (
                    <>
                      <SpinnerIcon className="size-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <SaveIcon className="size-3.5" />
                      Save to Widget
                    </>
                  )}
                </Button>
              </div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
