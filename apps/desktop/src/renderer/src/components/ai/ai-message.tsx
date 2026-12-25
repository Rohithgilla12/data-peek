import * as React from 'react'
import {
  AiIcon,
  ArrowElbowDownRightIcon,
  BookmarkAddIcon,
  CheckIcon,
  CopyIcon,
  DashboardIcon,
  NotebookIcon,
  PinIcon,
  SpinnerIcon,
  UserIcon,
  WarningIcon
} from '@/components/icons'
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@data-peek/ui'
import { buildWidgetConfig, widgetNameFor, type WidgetSourceData } from '@/lib/ai-widget'
import { AISQLPreview } from './ai-sql-preview'
import { AIChart, type ChartData } from './ai-chart'
import { AIMetricCard, type MetricData } from './ai-metric-card'
import { AISchemaCard } from './ai-schema-card'
import { AIQueryResult } from './ai-query-result'
import { AIReport } from './ai-report'
import type {
  AIChatMessage,
  AIResponseData,
  AIQueryData,
  AIChartData,
  AIMetricData,
  AISchemaData,
  AIReportData
} from './ai-chat-panel'
import type { ConnectionConfig, QueryField, SchemaInfo } from '@data-peek/shared'
import { isReadOnlySql } from '@data-peek/shared'

interface AIMessageProps {
  message: AIChatMessage
  onOpenInTab: (sql: string) => void
  onSuggestionClick?: (prompt: string) => void
  connection?: ConnectionConfig | null
  schemas?: SchemaInfo[]
}

// Query result state type
interface QueryResultState {
  columns: Array<{ name: string; type: string }>
  rows: Record<string, unknown>[]
  totalRows: number
  duration: number
}

export function AIMessage({
  message,
  onOpenInTab,
  onSuggestionClick,
  connection,
  schemas = []
}: AIMessageProps) {
  const [copiedContent, setCopiedContent] = React.useState(false)
  const [chartData, setChartData] = React.useState<Record<string, unknown>[] | null>(null)
  const [chartFields, setChartFields] = React.useState<QueryField[] | undefined>(undefined)
  const [chartLoading, setChartLoading] = React.useState(false)
  const [chartError, setChartError] = React.useState<string | null>(null)
  const [metricValue, setMetricValue] = React.useState<number | string | null>(null)
  const [metricLoading, setMetricLoading] = React.useState(false)
  const [metricError, setMetricError] = React.useState<string | null>(null)
  const [queryResult, setQueryResult] = React.useState<QueryResultState | null>(null)
  const [queryExecuting, setQueryExecuting] = React.useState(false)
  const [queryError, setQueryError] = React.useState<string | null>(null)

  const [pinBusy, setPinBusy] = React.useState(false)
  const [pinResult, setPinResult] = React.useState<string | null>(null)

  const isUser = message.role === 'user'

  // SQL-bearing responses (query/chart/metric) can be pinned into artifacts.
  const rd = message.responseData
  const pinnableSql =
    rd && (rd.type === 'query' || rd.type === 'chart' || rd.type === 'metric') ? rd.sql : null

  const toWidgetSource = (): WidgetSourceData => {
    if (rd?.type === 'chart') {
      return {
        type: 'chart',
        message: message.content,
        chartType: rd.chartType,
        xKey: rd.xKey,
        yKeys: rd.yKeys,
        title: rd.title
      }
    }
    if (rd?.type === 'metric') {
      return { type: 'metric', message: message.content, label: rd.label, format: rd.format }
    }
    return { type: 'query', message: message.content }
  }

  const saveQuery = async () => {
    if (!pinnableSql) return
    setPinBusy(true)
    try {
      const now = Date.now()
      await window.api.savedQueries.add({
        id: crypto.randomUUID(),
        name: (message.content || 'AI query').slice(0, 60),
        query: pinnableSql,
        tags: [],
        connectionId: connection?.id,
        usageCount: 0,
        createdAt: now,
        updatedAt: now
      })
      setPinResult('Saved to Saved Queries')
    } catch {
      setPinResult('Save failed')
    } finally {
      setPinBusy(false)
    }
  }

  const pinToDashboard = async () => {
    if (!pinnableSql || !connection) return
    setPinBusy(true)
    try {
      const run = await window.api.db.queryReadOnly(connection, pinnableSql)
      const rows = (run.success && (run.data as { rows?: Record<string, unknown>[] })?.rows) || []
      const cols = rows[0] ? Object.keys(rows[0]) : []
      const source = toWidgetSource()
      const { config, w, h } = buildWidgetConfig(source, cols)

      const list = await window.api.dashboards.list()
      let dash = list.success && list.data && list.data.length > 0 ? list.data[0] : null
      if (!dash) {
        const created = await window.api.dashboards.create({
          name: 'AI Dashboard',
          tags: [],
          widgets: [],
          layoutCols: 12
        })
        dash = created.success ? (created.data ?? null) : null
      }
      if (!dash) throw new Error('no dashboard')

      await window.api.dashboards.addWidget(dash.id, {
        name: widgetNameFor(source),
        dataSource: { type: 'inline', sql: pinnableSql, connectionId: connection.id },
        config,
        layout: { x: 0, y: 0, w, h, minW: 2, minH: 2 },
        aiGenerated: true
      })
      setPinResult(`Added to ${dash.name}`)
    } catch {
      setPinResult('Pin failed')
    } finally {
      setPinBusy(false)
    }
  }

  const addToNotebook = async () => {
    if (!pinnableSql || !connection) return
    setPinBusy(true)
    try {
      const list = await window.api.notebooks.list()
      let nb =
        list.success && list.data
          ? (list.data.find((n) => n.connectionId === connection.id) ?? null)
          : null
      if (!nb) {
        const created = await window.api.notebooks.create({
          title: 'AI Notebook',
          connectionId: connection.id
        })
        nb = created.success ? (created.data ?? null) : null
      }
      if (!nb) throw new Error('no notebook')

      const full = await window.api.notebooks.get(nb.id)
      const order = full.success && full.data ? full.data.cells.length : 0
      await window.api.notebooks.addCell(nb.id, { type: 'sql', content: pinnableSql, order })
      setPinResult(`Added to ${nb.title}`)
    } catch {
      setPinResult('Add failed')
    } finally {
      setPinBusy(false)
    }
  }

  const handleCopyContent = () => {
    navigator.clipboard.writeText(message.content)
    setCopiedContent(true)
    setTimeout(() => setCopiedContent(false), 1500)
  }

  // Execute query inline and show results in chat. Runs the app starts on its own
  // use the read-only path; only an explicit Run click may use the read-write one.
  const handleExecuteInline = React.useCallback(
    async (sql: string, readOnly = false) => {
      if (!connection || queryExecuting) return

      setQueryExecuting(true)
      setQueryError(null)

      const startTime = performance.now()

      try {
        const response = readOnly
          ? await window.api.db.queryReadOnly(connection, sql)
          : await window.api.db.query(connection, sql)
        const duration = Math.round(performance.now() - startTime)

        if (response.success && response.data) {
          const data = response.data as {
            rows: Record<string, unknown>[]
            fields?: Array<{ name: string; dataTypeID?: number }>
          }

          // Extract column info from fields or first row
          const columns: Array<{ name: string; type: string }> =
            data.fields?.map((f) => ({
              name: f.name,
              type: f.dataTypeID ? `type_${f.dataTypeID}` : 'unknown'
            })) ||
            (data.rows[0]
              ? Object.keys(data.rows[0]).map((key) => ({
                  name: key,
                  type: typeof data.rows[0][key]
                }))
              : [])

          setQueryResult({
            columns,
            rows: data.rows,
            totalRows: data.rows.length,
            duration
          })
        } else {
          setQueryError(response.error || 'Query failed')
        }
      } catch (err) {
        setQueryError(err instanceof Error ? err.message : 'Unknown error')
      } finally {
        setQueryExecuting(false)
      }
    },
    [connection, queryExecuting]
  )

  // Auto-run read-only queries (SELECT/CTE/SHOW/EXPLAIN) the assistant returns so
  // results show without a manual click. Writes and anything flagged for
  // confirmation still wait for the explicit Run button.
  React.useEffect(() => {
    if (isUser) return
    const rd = message.responseData
    if (rd?.type !== 'query') return
    if (rd.requiresConfirmation || !isReadOnlySql(rd.sql)) return
    if (!connection || queryResult || queryExecuting || queryError) return
    void handleExecuteInline(rd.sql, true)
  }, [
    isUser,
    message.responseData,
    connection,
    queryResult,
    queryExecuting,
    queryError,
    handleExecuteInline
  ])

  // Fetch chart data when chart response is received
  React.useEffect(() => {
    if (
      message.responseData?.type === 'chart' &&
      connection &&
      !chartData &&
      !chartLoading &&
      !chartError
    ) {
      const fetchChartData = async () => {
        setChartLoading(true)
        try {
          // Model-written SQL that runs without a click: read-only path only.
          const sql = (message.responseData as AIChartData).sql
          if (!isReadOnlySql(sql)) throw new Error('Not run: the query is not read-only')
          const response = await window.api.db.queryReadOnly(connection, sql)
          if (response.success && response.data) {
            const data = response.data as {
              rows: Record<string, unknown>[]
              fields?: QueryField[]
            }
            setChartData(data.rows)
            setChartFields(data.fields)
          } else {
            setChartError(response.error || 'Failed to fetch chart data')
          }
        } catch (err) {
          setChartError(err instanceof Error ? err.message : 'Unknown error')
        } finally {
          setChartLoading(false)
        }
      }
      fetchChartData()
    }
  }, [message.responseData, connection, chartData, chartLoading, chartError])

  // Fetch metric value when metric response is received
  React.useEffect(() => {
    if (
      message.responseData?.type === 'metric' &&
      connection &&
      metricValue === null &&
      !metricLoading &&
      !metricError
    ) {
      const fetchMetricData = async () => {
        setMetricLoading(true)
        try {
          // Model-written SQL that runs without a click: read-only path only.
          const sql = (message.responseData as AIMetricData).sql
          if (!isReadOnlySql(sql)) throw new Error('Not run: the query is not read-only')
          const response = await window.api.db.queryReadOnly(connection, sql)
          if (response.success && response.data) {
            const data = response.data as { rows: Record<string, unknown>[] }
            const firstRow = data.rows[0]
            const value = firstRow ? Object.values(firstRow)[0] : null
            setMetricValue(value as number | string | null)
          } else {
            setMetricError(response.error || 'Failed to fetch metric')
          }
        } catch (err) {
          setMetricError(err instanceof Error ? err.message : 'Unknown error')
        } finally {
          setMetricLoading(false)
        }
      }
      fetchMetricData()
    }
  }, [message.responseData, connection, metricValue, metricLoading, metricError])

  // Render response data based on type
  const renderResponseData = (data: AIResponseData) => {
    if (!data) return null

    switch (data.type) {
      case 'query': {
        const queryData = data as AIQueryData
        return (
          <div className="space-y-2 mt-3">
            {queryData.warning && (
              <div className="flex items-start gap-2 p-2 rounded-lg bg-warning/10 border border-warning/30 text-warning">
                <WarningIcon className="size-4 shrink-0 mt-0.5" />
                <span className="font-sans text-xs">{queryData.warning}</span>
              </div>
            )}
            <AISQLPreview
              sql={queryData.sql}
              explanation={queryData.explanation}
              onExecute={() => handleExecuteInline(queryData.sql)}
              onOpenInTab={() => onOpenInTab(queryData.sql)}
              isExecuting={queryExecuting}
              requiresConfirmation={queryData.requiresConfirmation}
            />

            {/* Query Error */}
            {queryError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4">
                <div className="flex items-start gap-2 text-destructive">
                  <WarningIcon className="size-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium">Query failed</p>
                    <p className="text-xs opacity-70 mt-1">{queryError}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Query Results */}
            {queryResult && (
              <AIQueryResult
                columns={queryResult.columns}
                rows={queryResult.rows}
                totalRows={queryResult.totalRows}
                duration={queryResult.duration}
                onOpenInTab={() => onOpenInTab(queryData.sql)}
              />
            )}
          </div>
        )
      }

      case 'chart': {
        const chartResponseData = data as AIChartData

        if (chartLoading) {
          return (
            <div className="rounded-xl border border-border/50 bg-muted/20 p-8 mt-3">
              <div className="flex flex-col items-center justify-center gap-2">
                <SpinnerIcon className="size-6 animate-spin text-primary" />
                <span className="text-sm text-muted-foreground">Loading chart data...</span>
              </div>
            </div>
          )
        }

        if (chartError) {
          return (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 mt-3">
              <div className="flex items-start gap-2 text-destructive">
                <WarningIcon className="size-4 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Failed to load chart data</p>
                  <p className="text-xs opacity-70 mt-1">{chartError}</p>
                </div>
              </div>
            </div>
          )
        }

        if (chartData && chartData.length > 0) {
          const chartDataForComponent: ChartData = {
            title: chartResponseData.title,
            description: chartResponseData.description,
            chartType: chartResponseData.chartType,
            data: chartData,
            fields: chartFields,
            xKey: chartResponseData.xKey,
            yKeys: chartResponseData.yKeys
          }

          return (
            <div className="mt-3">
              <AIChart chartData={chartDataForComponent} />
            </div>
          )
        }

        return (
          <div className="rounded-xl border border-border/50 bg-muted/20 p-4 mt-3 text-center text-sm text-muted-foreground">
            No data to visualize
          </div>
        )
      }

      case 'metric': {
        const metricResponseData = data as AIMetricData
        const metricDataForCard: MetricData = {
          label: metricResponseData.label,
          value: metricValue,
          format: metricResponseData.format,
          isLoading: metricLoading,
          error: metricError
        }

        return (
          <div className="mt-3 max-w-xs">
            <AIMetricCard metric={metricDataForCard} />
          </div>
        )
      }

      case 'schema': {
        const schemaData = data as AISchemaData

        // Find matching tables in the schemas prop
        const matchedTables = schemaData.tables
          .map((tableName) => {
            for (const schema of schemas) {
              const table = schema.tables.find(
                (t) =>
                  t.name.toLowerCase() === tableName.toLowerCase() ||
                  `${schema.name}.${t.name}`.toLowerCase() === tableName.toLowerCase()
              )
              if (table) {
                return {
                  name: table.name,
                  columns: table.columns.map((c) => ({
                    name: c.name,
                    type: c.dataType,
                    nullable: c.isNullable,
                    isPrimaryKey: c.isPrimaryKey
                  }))
                }
              }
            }
            return null
          })
          .filter(Boolean) as Array<{
          name: string
          columns: Array<{
            name: string
            type: string
            nullable: boolean
            isPrimaryKey: boolean
          }>
        }>

        if (matchedTables.length === 0) {
          return (
            <div className="mt-3 text-sm text-muted-foreground">
              Tables not found: {schemaData.tables.join(', ')}
            </div>
          )
        }

        return (
          <div className="space-y-2 mt-3">
            {matchedTables.map((table) => (
              <AISchemaCard key={table.name} table={table} />
            ))}
          </div>
        )
      }

      case 'report': {
        const reportData = data as AIReportData
        return (
          <AIReport
            widgets={reportData.widgets}
            connection={connection}
            onOpenInTab={onOpenInTab}
          />
        )
      }

      default:
        return null
    }
  }

  return (
    <div
      className={cn(
        'group flex items-start gap-3',
        'animate-in fade-in-0 slide-in-from-bottom-2 duration-200'
      )}
    >
      {/* Avatar */}
      <div
        className={cn(
          'flex items-center justify-center size-7 rounded-full shrink-0',
          isUser ? 'bg-muted border border-border' : 'bg-primary/10 border border-primary/20'
        )}
      >
        {isUser ? (
          <UserIcon className="size-3.5 text-muted-foreground" />
        ) : (
          <AiIcon className="size-3.5 text-primary" />
        )}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 space-y-1">
        {/* Text content */}
        {message.content && (
          <div className="relative group/content">
            <div
              className={cn(
                'font-sans text-sm leading-relaxed',
                isUser ? 'text-foreground' : 'text-foreground/90'
              )}
            >
              {/* Simple markdown-like rendering for bold and code */}
              {message.content.split(/(\*\*.*?\*\*|`.*?`)/g).map((part, i) => {
                if (part.startsWith('**') && part.endsWith('**')) {
                  return (
                    <strong key={i} className="font-semibold">
                      {part.slice(2, -2)}
                    </strong>
                  )
                }
                if (part.startsWith('`') && part.endsWith('`')) {
                  return (
                    <code
                      key={i}
                      className="px-1 py-0.5 rounded bg-muted font-mono text-xs text-primary"
                    >
                      {part.slice(1, -1)}
                    </code>
                  )
                }
                return part
              })}
              {/* Streaming caret while prose is still arriving */}
              {!isUser && message.streaming && (
                <span className="inline-block w-1 h-3.5 ml-0.5 -mb-0.5 bg-primary/80 animate-pulse align-middle" />
              )}
            </div>

            {/* Copy button */}
            {!isUser && message.content.length > 20 && (
              <button
                type="button"
                aria-label="Copy message"
                onClick={handleCopyContent}
                className="absolute -right-1 -top-1 opacity-0 group-hover/content:opacity-100 transition-opacity p-1 rounded bg-muted hover:bg-muted/80"
              >
                {copiedContent ? (
                  <CheckIcon className="size-3 text-success" />
                ) : (
                  <CopyIcon className="size-3 text-muted-foreground" />
                )}
              </button>
            )}
          </div>
        )}

        {/* Live streaming activity: a grounding/tool step, or "Thinking…" before
            any prose has arrived. Hidden once prose is streaming with no active step. */}
        {!isUser && message.streaming && (message.activity || !message.content) && (
          <div className="flex items-center gap-1.5 text-2xs text-primary/90">
            <SpinnerIcon className="size-3 animate-spin" />
            {message.activity ?? 'Thinking…'}
          </div>
        )}

        {/* Grounded-against-DB indicator (BYOH agentic mode queried the live DB) */}
        {!isUser && message.grounded && (
          <div className="flex items-center gap-1 text-2xs text-success/90">
            <CheckIcon className="size-3" />
            Grounded against your database
          </div>
        )}

        {/* Response data (query, chart, metric, schema) */}
        {message.responseData && renderResponseData(message.responseData)}

        {/* Pin to a dashboard / notebook / saved query */}
        {!isUser && !message.streaming && pinnableSql && connection && (
          <div className="flex items-center gap-2 mt-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={pinBusy}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  {pinBusy ? (
                    <SpinnerIcon className="size-3 animate-spin" />
                  ) : (
                    <PinIcon className="size-3" />
                  )}
                  Pin
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48">
                <DropdownMenuItem onClick={saveQuery}>
                  <BookmarkAddIcon className="size-3.5" />
                  Save query
                </DropdownMenuItem>
                <DropdownMenuItem onClick={pinToDashboard}>
                  <DashboardIcon className="size-3.5" />
                  Add to dashboard
                </DropdownMenuItem>
                <DropdownMenuItem onClick={addToNotebook}>
                  <NotebookIcon className="size-3.5" />
                  Add to notebook cell
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {pinResult && (
              <span className="inline-flex items-center gap-1 text-2xs text-success/90">
                <CheckIcon className="size-3" />
                {pinResult}
              </span>
            )}
          </div>
        )}

        {/* Follow-up suggestion chips */}
        {!isUser &&
          !message.streaming &&
          onSuggestionClick &&
          message.suggestions &&
          message.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {message.suggestions.slice(0, 3).map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSuggestionClick(s)}
                  className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-xs text-primary/90 hover:bg-primary/10 hover:border-primary/40 transition-colors"
                >
                  <ArrowElbowDownRightIcon className="size-3 opacity-60" />
                  {s}
                </button>
              ))}
            </div>
          )}

        {/* Timestamp */}
        <p className="text-2xs text-muted-foreground/50 mt-1">
          {message.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
    </div>
  )
}
