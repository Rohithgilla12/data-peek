import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIcon,
  DownloadIcon,
  ErrorIcon,
  HideResultsIcon,
  LayoutGridIcon,
  ShowResultsIcon,
  PlayIcon,
  ShareIcon,
  SpinnerIcon,
  TimerIcon,
  WandIcon
} from '@/components/icons'
import {
  Button,
  keys,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@data-peek/ui'

const LazyVbiVisualExplorer = lazy(() =>
  import('@/components/vbi/vbi-visual-explorer').then((m) => ({ default: m.VbiVisualExplorer }))
)

import { DataTable, type DataTableFilter, type DataTableSort } from '@/components/data-table'
import { EditableDataTable } from '@/components/editable-data-table'
import { TelemetryPanel } from '@/components/telemetry-panel'
import { PerfIndicatorPanel } from '@/components/perf-indicator-panel'
import { MaskingToolbar } from '@/components/masking-toolbar'
import { ExportMenuItems } from '@/components/export-menu-items'
import { TimeMachineStrip } from '@/components/time-machine/time-machine-strip'
import { TimeMachineView } from '@/components/time-machine/time-machine-view'
import { useTimeMachineStore } from '@/stores/time-machine-store'
import { useCapabilities } from '@/hooks/use-capabilities'

import { isExecutableTab, type Tab } from '@/stores/tab-store'
import { useSettingsStore } from '@/stores/settings-store'
import { resolveEffectiveMaskedColumns, useMaskingStore } from '@/stores/masking-store'
import type { TelemetryViewMode } from '@/stores/telemetry-store'
import type { ConnectionWithStatus } from '@/stores/connection-store'
import type { DataTableColumn as EditableColumn } from '@/components/editable-data-table'
import type { DataTableColumn as ResultColumn } from '@/components/data-table'
import type {
  StatementResult,
  EditContext,
  ForeignKeyInfo,
  QueryTelemetry,
  BenchmarkResult,
  PerformanceAnalysisResult
} from '@data-peek/shared'
import {
  MASKED_PLACEHOLDER,
  type ExportData,
  type ExportDestination,
  type ExportFormat
} from '@/lib/export'
import type { VbiColumnHint } from '@/components/vbi/vbi-connector'
import type { SortScope } from '@/lib/sort-scope'

/**
 * Replaces masked column values with `MASKED_PLACEHOLDER` before passing rows
 * to the Visual Explorer so sensitive columns (e.g. email, password, SSN) are
 * never leaked in charts or pivot tables while masking is active.
 */
export function applyColumnMasksToRows(
  rows: Record<string, unknown>[],
  maskedColumns: ReadonlySet<string>
): Record<string, unknown>[] {
  if (maskedColumns.size === 0 || rows.length === 0) return rows
  return rows.map((row) => {
    const maskedRow: Record<string, unknown> = { ...row }
    for (const column of maskedColumns) {
      if (column in maskedRow) {
        maskedRow[column] = MASKED_PLACEHOLDER
      }
    }
    return maskedRow
  })
}

/**
 * Marks masked column hints as text so redacted `[MASKED]` values remain
 * displayable strings even when the underlying SQL column was numeric or a date.
 */
export function applyColumnMasksToFields(
  columns: readonly VbiColumnHint[] | undefined,
  maskedColumns: ReadonlySet<string>
): VbiColumnHint[] | undefined {
  if (!columns || columns.length === 0) return undefined
  if (maskedColumns.size === 0) return [...columns]
  return columns.map((col) =>
    maskedColumns.has(col.name) ? { name: col.name, dataType: 'text' } : col
  )
}

type Percentile = 'avg' | 'p90' | 'p95' | 'p99'

interface QueryResultsProps {
  tabId: string
  tab: Tab
  tabConnection: ConnectionWithStatus | null | undefined
  isResultsCollapsed: boolean
  setIsResultsCollapsed: (v: boolean) => void
  hasMultipleResults: boolean
  /** Present when AI is available: rewrite the failed query from its error. */
  onFixWithAi?: (error: string) => void
  statementResults: StatementResult[]
  activeStatementResult: StatementResult | undefined
  activeResultIndex: number
  setActiveResultIndex: (tabId: string, idx: number) => void
  getEditContext: () => EditContext | null
  getColumnsForEditing: () => EditableColumn[]
  paginatedRows: Record<string, unknown>[]
  setTableFilters: (f: DataTableFilter[]) => void
  setTableSorting: (s: DataTableSort[]) => void
  hasActiveFiltersOrSorting: boolean
  handleApplyToQuery: () => void
  sortScope: SortScope
  isSortingOnServer: boolean
  handleSortWholeSet: () => void
  handleFKClick: (fk: ForeignKeyInfo, value: unknown) => void
  handleFKOpenTab: (fk: ForeignKeyInfo, value: unknown) => void
  handleColumnStatsClick: (col: ResultColumn) => void
  handleRunQuery: () => void
  handleTablePreviewPaginationChange: (page: number, pageSize: number) => Promise<void>
  getActiveResultColumns: () => { name: string; dataType: string }[]
  getColumnsWithFKInfo: () => ResultColumn[]
  getAllRows: () => Record<string, unknown>[]
  telemetry: QueryTelemetry | null | undefined
  benchmark: BenchmarkResult | null | undefined
  autoCommit?: boolean
  hasActiveTransaction?: boolean
  onTransactionStart?: () => void
  showTelemetryPanel: boolean
  setShowTelemetryPanel: (v: boolean) => void
  showConnectionOverhead: boolean
  setShowConnectionOverhead: (v: boolean) => void
  selectedPercentile: Percentile
  setSelectedPercentile: (v: Percentile) => void
  viewMode: TelemetryViewMode
  setViewMode: (v: TelemetryViewMode) => void
  perfAnalysis: PerformanceAnalysisResult | null | undefined
  showPerfPanel: boolean
  setShowPerfPanel: (v: boolean) => void
  handleAnalyzePerformance: () => void
  isPerfAnalyzing: boolean
  showCritical: boolean
  showWarning: boolean
  showInfo: boolean
  toggleSeverityFilter: (severity: 'info' | 'warning' | 'critical') => void
  setShareResultsOpen: (v: boolean) => void
  getCurrentExportData: () => ExportData | null
  handleExport: (
    format: ExportFormat,
    destination: ExportDestination,
    data: ExportData,
    filename: string
  ) => void
  generateExportFilename: (tableName?: string) => string
}

export function QueryResults({
  tabId,
  tab,
  tabConnection,
  isResultsCollapsed,
  setIsResultsCollapsed,
  hasMultipleResults,
  statementResults,
  activeStatementResult,
  activeResultIndex,
  setActiveResultIndex,
  getEditContext,
  getColumnsForEditing,
  paginatedRows,
  setTableFilters,
  setTableSorting,
  hasActiveFiltersOrSorting,
  handleApplyToQuery,
  sortScope,
  isSortingOnServer,
  handleSortWholeSet,
  handleFKClick,
  handleFKOpenTab,
  handleColumnStatsClick,
  handleRunQuery,
  handleTablePreviewPaginationChange,
  getActiveResultColumns,
  getColumnsWithFKInfo,
  getAllRows,
  telemetry,
  benchmark,
  autoCommit,
  hasActiveTransaction,
  onTransactionStart,
  showTelemetryPanel,
  setShowTelemetryPanel,
  showConnectionOverhead,
  setShowConnectionOverhead,
  selectedPercentile,
  setSelectedPercentile,
  viewMode,
  setViewMode,
  perfAnalysis,
  showPerfPanel,
  setShowPerfPanel,
  handleAnalyzePerformance,
  isPerfAnalyzing,
  showCritical,
  showWarning,
  showInfo,
  toggleSeverityFilter,
  setShareResultsOpen,
  getCurrentExportData,
  handleExport,
  generateExportFilename,
  onFixWithAi
}: QueryResultsProps) {
  const can = useCapabilities(tabConnection?.dbType)
  const executable = isExecutableTab(tab) ? tab : null
  const tabResult = executable?.result
  const tabMultiResult = executable?.multiResult
  const tabError = executable?.error
  const tabQuery = executable?.query ?? ''
  const pageSize = executable?.pageSize ?? 50
  const tableName = tab.type === 'table-preview' ? tab.tableName : undefined
  const hasResults = !!tabResult || !!tabMultiResult
  const [isVisualizeOpen, setIsVisualizeOpen] = useState(false)
  const visualizeButtonRef = useRef<HTMLButtonElement>(null)
  const timeMachineEnabled = useSettingsStore((s) => s.timeMachineEnabled)
  const tabManualMasks = useMaskingStore((s) => s.maskedColumns[tabId])
  const autoMaskRules = useMaskingStore((s) => s.autoMaskRules)
  const autoMaskEnabled = useMaskingStore((s) => s.autoMaskEnabled)
  // Boolean selector so the whole results pane doesn't re-render on every
  // Time Machine loading flip — only the view transition matters here.
  const timeMachineViewing = useTimeMachineStore((s) => {
    const st = s.states[tabId]
    return !!st?.snapshot && st.selectedRunId !== null
  })

  const allResultRows = useMemo(() => (hasResults ? getAllRows() : []), [hasResults, getAllRows])
  const canVisualize =
    hasResults && allResultRows.length > 0 && activeStatementResult?.isDataReturning !== false

  useEffect(() => {
    setIsVisualizeOpen(false)
  }, [tabId, activeResultIndex])

  useEffect(() => {
    if (!canVisualize) {
      setIsVisualizeOpen(false)
    }
  }, [canVisualize])

  const activeStatementFields = activeStatementResult?.fields
  const legacyResultColumns = tabResult?.columns
  const rawVisualizeColumns = useMemo(() => {
    if (activeStatementFields && activeStatementFields.length > 0) {
      return activeStatementFields
    }
    return legacyResultColumns
  }, [activeStatementFields, legacyResultColumns])

  const effectiveMaskedColumns = useMemo(() => {
    if (!canVisualize) return new Set<string>()
    const columnNames = new Set<string>()
    if (rawVisualizeColumns) {
      for (const col of rawVisualizeColumns) {
        columnNames.add(col.name)
      }
    }
    for (const row of allResultRows) {
      for (const key of Object.keys(row)) {
        columnNames.add(key)
      }
    }
    return resolveEffectiveMaskedColumns(
      tabManualMasks,
      autoMaskRules,
      autoMaskEnabled,
      Array.from(columnNames)
    )
  }, [
    canVisualize,
    rawVisualizeColumns,
    allResultRows,
    tabManualMasks,
    autoMaskRules,
    autoMaskEnabled
  ])

  const visualizeRows = useMemo(
    () => (isVisualizeOpen ? applyColumnMasksToRows(allResultRows, effectiveMaskedColumns) : []),
    [isVisualizeOpen, allResultRows, effectiveMaskedColumns]
  )

  const visualizeColumns = useMemo(
    () => applyColumnMasksToFields(rawVisualizeColumns, effectiveMaskedColumns),
    [rawVisualizeColumns, effectiveMaskedColumns]
  )

  const visualizeTitle = tableName
    ? `${tableName} — Visual Explorer`
    : `${tab.title} — Visual Explorer`

  const runExport = (format: ExportFormat, destination: ExportDestination) => {
    const data = getCurrentExportData()
    if (!data) return
    handleExport(format, destination, data, generateExportFilename(tableName))
  }

  return (
    <div
      className={`flex flex-col overflow-hidden transition-all duration-200 ${
        isResultsCollapsed ? 'h-10 shrink-0' : 'flex-1'
      }`}
    >
      {isResultsCollapsed ? (
        <div className="flex items-center justify-between h-10 border-t border-border/40 bg-muted/30 px-3">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() => setIsResultsCollapsed(false)}
              title="Show results panel"
            >
              <ShowResultsIcon className="size-3.5" />
            </Button>
            {tabError ? (
              <span className="flex items-center gap-1.5 text-xs text-destructive">
                <ErrorIcon className="size-3" />
                Query Error
              </span>
            ) : hasResults ? (
              <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                {hasMultipleResults ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-success" />
                      {statementResults.length} statements
                    </span>
                    <span className="text-muted-foreground/60">
                      {tabMultiResult?.totalDurationMs}ms
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full bg-success" />
                      {tabResult?.rowCount ?? 0} rows
                    </span>
                    <span className="text-muted-foreground/60">{tabResult?.durationMs}ms</span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">No results</span>
            )}
          </div>
          <span className="text-2xs text-muted-foreground/50">Results collapsed</span>
        </div>
      ) : (
        <>
          {timeMachineEnabled && tab.type === 'query' && (
            <TimeMachineStrip tabId={tabId} connectionId={tabConnection?.id} sql={tabQuery} />
          )}
          {timeMachineEnabled && timeMachineViewing ? (
            <div className="flex-1 overflow-hidden p-3">
              <TimeMachineView tabId={tabId} pageSize={pageSize} />
            </div>
          ) : tabError ? (
            <div className="flex-1 flex items-center justify-center p-4">
              <div className="max-w-md text-center space-y-2">
                <ErrorIcon className="size-8 text-destructive mx-auto" />
                <h3 className="font-medium text-destructive">Query Error</h3>
                <p className="text-sm text-muted-foreground">{tabError}</p>
                {onFixWithAi && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 h-7 gap-1.5 text-xs"
                    onClick={() => onFixWithAi(tabError)}
                  >
                    <WandIcon className="size-3.5" /> Fix with AI
                  </Button>
                )}
              </div>
            </div>
          ) : hasResults ? (
            <>
              {hasMultipleResults && (
                <div className="flex items-center gap-1 border-b border-border/40 bg-muted/10 px-3 py-1.5 shrink-0 overflow-x-auto">
                  {statementResults.map((stmt, idx) => {
                    const isActive = idx === activeResultIndex
                    const label = stmt.isDataReturning
                      ? `Result ${idx + 1} (${stmt.rowCount} rows)`
                      : `Statement ${idx + 1} (${stmt.rowCount} affected)`

                    return (
                      <button
                        type="button"
                        key={stmt.statementIndex}
                        onClick={() => setActiveResultIndex(tabId, idx)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'hover:bg-muted text-muted-foreground hover:text-foreground'
                        }`}
                        title={stmt.statement.slice(0, 100)}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            stmt.isDataReturning ? 'bg-success' : 'bg-primary'
                          } ${isActive ? 'opacity-80' : ''}`}
                        />
                        {label}
                        <span className={`text-2xs ${isActive ? 'opacity-70' : 'opacity-50'}`}>
                          {stmt.durationMs}ms
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="flex-1 overflow-hidden p-3">
                {(() => {
                  const editContext = getEditContext()
                  const isTablePreview = tab.type === 'table-preview'
                  if (editContext && (isTablePreview ? !hasMultipleResults : true)) {
                    return (
                      <EditableDataTable
                        key={`result-${activeResultIndex}`}
                        tabId={tabId}
                        columns={getColumnsForEditing()}
                        data={
                          isTablePreview && tab.totalRowCount != null
                            ? ((tabResult?.rows ?? []) as Record<string, unknown>[])
                            : (paginatedRows as Record<string, unknown>[])
                        }
                        pageSize={pageSize}
                        canEdit={true}
                        editContext={editContext}
                        connection={tabConnection}
                        onFiltersChange={setTableFilters}
                        onSortingChange={setTableSorting}
                        onApplyToQuery={hasActiveFiltersOrSorting ? handleApplyToQuery : undefined}
                        sortScope={sortScope}
                        isSortingOnServer={isSortingOnServer}
                        onSortWholeSet={
                          sortScope.kind === 'partial' && sortScope.serverSortable
                            ? handleSortWholeSet
                            : undefined
                        }
                        onForeignKeyClick={handleFKClick}
                        onForeignKeyOpenTab={handleFKOpenTab}
                        onColumnStatsClick={tabConnection ? handleColumnStatsClick : undefined}
                        onChangesCommitted={handleRunQuery}
                        autoCommit={autoCommit}
                        hasActiveTransaction={hasActiveTransaction}
                        onTransactionStart={onTransactionStart}
                        serverCurrentPage={isTablePreview ? tab.currentPage : undefined}
                        serverTotalRowCount={isTablePreview ? tab.totalRowCount : undefined}
                        onServerPaginationChange={
                          isTablePreview ? handleTablePreviewPaginationChange : undefined
                        }
                      />
                    )
                  }
                  return null
                })() || (
                  <DataTable
                    key={`result-${activeResultIndex}`}
                    tabId={tabId}
                    columns={
                      hasMultipleResults
                        ? getActiveResultColumns().map((col) => ({
                            name: col.name,
                            dataType: col.dataType
                          }))
                        : getColumnsWithFKInfo()
                    }
                    data={getAllRows()}
                    pageSize={pageSize}
                    onFiltersChange={setTableFilters}
                    onSortingChange={setTableSorting}
                    onApplyToQuery={hasActiveFiltersOrSorting ? handleApplyToQuery : undefined}
                    sortScope={sortScope}
                    isSortingOnServer={isSortingOnServer}
                    onSortWholeSet={
                      sortScope.kind === 'partial' && sortScope.serverSortable
                        ? handleSortWholeSet
                        : undefined
                    }
                    onForeignKeyClick={handleFKClick}
                    onForeignKeyOpenTab={handleFKOpenTab}
                    onColumnStatsClick={tabConnection ? handleColumnStatsClick : undefined}
                  />
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border/40 bg-muted/20 px-3 py-1.5 shrink-0">
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0"
                    onClick={() => setIsResultsCollapsed(true)}
                    title="Collapse results panel"
                  >
                    <HideResultsIcon className="size-3.5" />
                  </Button>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground tabular-nums">
                    {hasMultipleResults ? (
                      <>
                        <span className="flex items-center gap-1.5">
                          <span className="size-1.5 rounded-full bg-success" />
                          {activeStatementResult?.rowCount ?? 0}{' '}
                          {activeStatementResult?.isDataReturning ? 'rows' : 'affected'}
                        </span>
                        <span className="text-muted-foreground/60">
                          {statementResults.length} statements
                        </span>
                        <span>{tabMultiResult?.totalDurationMs}ms total</span>
                      </>
                    ) : (
                      <>
                        <span className="flex items-center gap-1.5">
                          <span className="size-1.5 rounded-full bg-success" />
                          {tabResult?.rowCount ?? 0} rows returned
                        </span>
                        <span>{tabResult?.durationMs}ms</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {(telemetry || benchmark) && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant={showTelemetryPanel ? 'secondary' : 'ghost'}
                            size="sm"
                            className="gap-1.5 h-7"
                            onClick={() => setShowTelemetryPanel(!showTelemetryPanel)}
                          >
                            <TimerIcon className="size-3.5" />
                            Telemetry
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          <p className="text-xs">
                            {showTelemetryPanel ? 'Hide' : 'Show'} query performance breakdown
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  {tabResult && can.performanceAnalysis && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant={showPerfPanel ? 'secondary' : 'ghost'}
                            size="sm"
                            className="gap-1.5 h-7"
                            onClick={
                              perfAnalysis
                                ? () => setShowPerfPanel(!showPerfPanel)
                                : handleAnalyzePerformance
                            }
                            disabled={isPerfAnalyzing}
                          >
                            {isPerfAnalyzing ? (
                              <SpinnerIcon className="size-3.5 animate-spin" />
                            ) : (
                              <ActivityIcon className="size-3.5" />
                            )}
                            {perfAnalysis &&
                              perfAnalysis.issueCount.critical + perfAnalysis.issueCount.warning >
                                0 && (
                                <Badge
                                  variant="secondary"
                                  className={`h-4 px-1.5 text-2xs ${
                                    perfAnalysis.issueCount.critical > 0
                                      ? 'bg-destructive/10 text-destructive'
                                      : 'bg-warning/10 text-warning'
                                  }`}
                                >
                                  {perfAnalysis.issueCount.critical +
                                    perfAnalysis.issueCount.warning}
                                </Badge>
                              )}
                            Analyze
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          <p className="text-xs">
                            {perfAnalysis
                              ? showPerfPanel
                                ? 'Hide performance analysis'
                                : 'Show performance analysis'
                              : 'Analyze query for performance issues'}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  <MaskingToolbar tabId={tabId} />
                  {canVisualize && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            ref={visualizeButtonRef}
                            variant="outline"
                            size="sm"
                            className="gap-1.5 h-7"
                            onClick={() => setIsVisualizeOpen(true)}
                            data-testid="query-results-visualize"
                          >
                            <LayoutGridIcon className="size-3.5" />
                            Visualize
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top">
                          <p className="text-xs">
                            Explore results with interactive charts &amp; pivot table
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="gap-1.5 h-7"
                          onClick={() => setShareResultsOpen(true)}
                        >
                          <ShareIcon className="size-3.5" />
                          Share
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        <p className="text-xs">Share results as an image</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" className="gap-1.5 h-7">
                        <DownloadIcon className="size-3.5" />
                        Export
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-36">
                      <ExportMenuItems onSelect={runExport} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              {showTelemetryPanel && (telemetry || benchmark) && (
                <TelemetryPanel
                  telemetry={telemetry}
                  benchmark={benchmark}
                  showConnectionOverhead={showConnectionOverhead}
                  onToggleConnectionOverhead={setShowConnectionOverhead}
                  selectedPercentile={selectedPercentile}
                  onSelectPercentile={setSelectedPercentile}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  onClose={() => setShowTelemetryPanel(false)}
                />
              )}

              {showPerfPanel && perfAnalysis && (
                <PerfIndicatorPanel
                  analysis={perfAnalysis}
                  onClose={() => setShowPerfPanel(false)}
                  onReanalyze={handleAnalyzePerformance}
                  isAnalyzing={isPerfAnalyzing}
                  showCritical={showCritical}
                  showWarning={showWarning}
                  showInfo={showInfo}
                  onToggleSeverity={toggleSeverityFilter}
                />
              )}

              <Dialog open={isVisualizeOpen && canVisualize} onOpenChange={setIsVisualizeOpen}>
                <DialogContent
                  className="flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-6xl sm:max-w-6xl flex-col gap-3 overflow-hidden p-4"
                  onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    visualizeButtonRef.current?.focus()
                  }}
                >
                  <DialogHeader className="shrink-0">
                    <DialogTitle className="text-base">{visualizeTitle}</DialogTitle>
                    <DialogDescription className="font-sans text-xs">
                      Explore query results across interactive charts, pivot tables, filters, and
                      field mappings.
                      {effectiveMaskedColumns.size > 0
                        ? ` Masked columns (${effectiveMaskedColumns.size}) are redacted as ${MASKED_PLACEHOLDER}.`
                        : ''}
                    </DialogDescription>
                  </DialogHeader>
                  {isVisualizeOpen && canVisualize && (
                    <div className="min-h-0 flex-1 overflow-auto">
                      <Suspense
                        fallback={
                          <div className="flex h-[min(560px,65vh)] items-center justify-center gap-2 text-xs text-muted-foreground">
                            <SpinnerIcon className="size-4 animate-spin text-primary" />
                            <span>Loading visual builder...</span>
                          </div>
                        }
                      >
                        <LazyVbiVisualExplorer
                          rows={visualizeRows}
                          columns={visualizeColumns}
                          title={tableName ?? tab.title}
                          height="min(620px, calc(100vh - 9.5rem))"
                          className="min-h-[300px]"
                        />
                      </Suspense>
                    </div>
                  )}
                </DialogContent>
              </Dialog>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center space-y-3 max-w-sm">
                <div className="size-10 rounded-full bg-muted/50 flex items-center justify-center mx-auto">
                  <PlayIcon className="size-5 text-muted-foreground" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm text-muted-foreground">
                    {tabQuery.trim() ? 'Ready to execute' : 'Write a query to get started'}
                  </p>
                  <p className="font-sans text-xs text-muted-foreground/60">
                    {tabQuery.trim()
                      ? `Press ${keys.mod}+Enter to run your query`
                      : 'Browse the schema explorer to view tables, or type a SQL query above'}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-4 pt-1">
                  <div className="flex items-center gap-1.5 text-2xs text-muted-foreground/50">
                    <kbd className="rounded bg-muted/80 px-1.5 py-0.5 font-mono">
                      {keys.mod}Enter
                    </kbd>
                    <span>Run</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-2xs text-muted-foreground/50">
                    <kbd className="rounded bg-muted/80 px-1.5 py-0.5 font-mono">
                      {keys.mod}
                      {keys.shift}F
                    </kbd>
                    <span>Format</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-2xs text-muted-foreground/50">
                    <kbd className="rounded bg-muted/80 px-1.5 py-0.5 font-mono">{keys.mod}K</kbd>
                    <span>Search</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
