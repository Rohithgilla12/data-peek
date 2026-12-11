import { AddRowSheet, type ForeignKeyValue } from '@/components/add-row-sheet'
import { EditToolbar } from '@/components/edit-toolbar'
import { EditableCell } from '@/components/editable-cell'
import { FKCellValue } from '@/components/fk-cell-value'
import { JsonCellValue } from '@/components/json-cell-value'
import { RowContextMenu } from '@/components/row-context-menu'
import { SqlPreviewModal } from '@/components/sql-preview-modal'
import {
  Badge,
  Button,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@data-peek/ui'

import {
  generateLimitClause,
  buildFullyQualifiedTableRef,
  quoteIdentifier
} from '@/lib/sql-helpers'
import { useClickCopy } from '@/hooks'
import { getTypeColor } from '@/lib/type-colors'
import { useEditStore } from '@/stores/edit-store'
import { useSettingsStore } from '@/stores/settings-store'
import { useMaskingStore } from '@/stores/masking-store'
import { PaginationControls } from '@/components/pagination-controls'
import { SmartFilterBar, chipMatchesRow, type FilterChip } from '@/components/smart-filter-bar'
import { SmartSortBar } from '@/components/sort/smart-sort-bar'
import { applySorts, toggleColumnSort, type SortChip } from '@/lib/sort-model'
import type { SortScope } from '@/lib/sort-scope'
import type { ColumnInfo, ConnectionConfig, EditContext, ForeignKeyInfo } from '@data-peek/shared'
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef
} from '@tanstack/react-table'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowsDownUpIcon,
  ChartBarIcon,
  CloseIcon,
  CopyIcon,
  LinkIcon,
  LockIcon,
  MoreIcon,
  TrashIcon,
  UndoIcon,
  UnlockIcon
} from '@/components/icons'
import { useHotkeys, type UseHotkeyDefinition } from '@tanstack/react-hotkeys'
import * as React from 'react'
import {
  CellGridInspector,
  CellGridOverlays,
  CellSelectionStats,
  GridFindBar,
  type CellPosition,
  type CellSnapshot,
  useCellGrid,
  useGridFind,
  useGridMetrics
} from '@/components/cell-grid'
import { WatchDecorationOverlay } from '@/components/cell-grid/watch-decoration-overlay'
import { useWatchStore } from '@/stores/watch-store'
import {
  INLINE_ADDED_ROW_STYLE,
  INLINE_CHANGED_CELL_STYLE,
  inlineDiffPlan,
  isInlineChangedCell,
  resolveInlineRowDecoration,
  selectInlineWatchDiff
} from '@/lib/watch-inline-diff'

const VIRTUALIZATION_THRESHOLD = 50
const ROW_HEIGHT = 37

export interface DataTableColumn {
  name: string
  dataType: string
  foreignKey?: ForeignKeyInfo
  isPrimaryKey?: boolean
  isNullable?: boolean
  enumValues?: string[]
}

export interface DataTableFilter {
  column: string
  value: string
}

// Re-exported rather than redeclared: the two tables feed the same `onSortingChange`
// consumers, and a second copy of the shape silently drifted out of sync once already.
import type { DataTableSort } from '@/components/data-table'
export type { DataTableSort }

interface EditableDataTableProps<TData> {
  tabId: string
  columns: DataTableColumn[]
  data: TData[]
  pageSize?: number
  /** Whether this table can be edited (table-preview only) */
  canEdit?: boolean
  /** Edit context for building SQL */
  editContext?: EditContext | null
  /** Connection for executing edits */
  connection?: ConnectionConfig | null
  onFiltersChange?: (filters: DataTableFilter[]) => void
  onSortingChange?: (sorting: DataTableSort[]) => void
  /** Push the active filters into the query's WHERE clause. Filter bar only. */
  onApplyToQuery?: () => void
  /**
   * Whether a client-side sort covers every row, or only the loaded slice.
   * Defaults to `complete` over `data` — correct for callers that hand the table
   * the entire result set. Paginated callers must pass their real scope.
   */
  sortScope?: SortScope
  /** True while a server-side sort re-run is debouncing or in flight. */
  isSortingOnServer?: boolean
  /** Rewrite ORDER BY and re-run so the sort covers rows not yet loaded. */
  onSortWholeSet?: () => void
  onPageSizeChange?: (size: number) => void
  onForeignKeyClick?: (foreignKey: ForeignKeyInfo, value: unknown) => void
  onForeignKeyOpenTab?: (foreignKey: ForeignKeyInfo, value: unknown) => void
  /** Called when user requests column statistics */
  onColumnStatsClick?: (column: DataTableColumn) => void
  /** Called after changes are successfully committed */
  onChangesCommitted?: () => void
  autoCommit?: boolean
  hasActiveTransaction?: boolean
  onTransactionStart?: () => void
  /** Server-side pagination: current page (1-indexed) */
  serverCurrentPage?: number
  /** Server-side pagination: total row count from database */
  serverTotalRowCount?: number | null
  /** Server-side pagination: called when page or pageSize changes */
  onServerPaginationChange?: (page: number, pageSize: number) => void
}

function MaskedEditCell({
  hoverToPeek,
  children
}: {
  hoverToPeek: boolean
  children: React.ReactNode
}) {
  const [peeking, setPeeking] = React.useState(false)

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!hoverToPeek) return
    if (e.altKey) {
      if (!peeking) setPeeking(true)
    } else if (peeking) {
      setPeeking(false)
    }
  }

  const handleMouseLeave = () => setPeeking(false)

  return (
    <span
      style={peeking ? undefined : { filter: 'blur(5px)', userSelect: 'none' }}
      onMouseEnter={handleMouseMove}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="inline-block select-none"
    >
      {children}
    </span>
  )
}

function CopyableCell({
  value,
  onDoubleClick,
  children
}: {
  value: string
  onDoubleClick?: () => void
  children: React.ReactNode
}) {
  const { copied, handleClick, handleDoubleClick } = useClickCopy({ onDoubleClick })

  return (
    <span
      className={cn(
        'relative cursor-default inline-flex items-center',
        'transition-[background-color] duration-200',
        copied && 'rounded bg-success/10'
      )}
      onClick={() => handleClick(value)}
      onDoubleClick={onDoubleClick ? handleDoubleClick : undefined}
      title={onDoubleClick ? 'Click to copy \u00b7 Double-click to edit' : 'Click to copy'}
    >
      <span className={cn('transition-opacity duration-150', copied ? 'opacity-0' : 'opacity-100')}>
        {children}
      </span>
      {copied && (
        <span className="absolute inset-0 flex items-center px-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150">
          <svg
            className="size-3 text-success mr-1"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path
              d="M3 8.5 L6.5 12 L13 4"
              className="motion-safe:[stroke-dasharray:20] motion-safe:[stroke-dashoffset:20] motion-safe:animate-[check-draw_300ms_ease-out_forwards]"
            />
          </svg>
          <span className="text-2xs text-success font-medium">Copied</span>
        </span>
      )}
    </span>
  )
}

export function EditableDataTable<TData extends Record<string, unknown>>({
  tabId,
  columns: columnDefs,
  data,
  pageSize: propPageSize,
  canEdit = false,
  editContext,
  connection,
  onFiltersChange,
  onSortingChange,
  onPageSizeChange,
  onApplyToQuery,
  sortScope,
  isSortingOnServer,
  onSortWholeSet,
  onForeignKeyClick,
  onForeignKeyOpenTab,
  onColumnStatsClick,
  onChangesCommitted,
  autoCommit = true,
  hasActiveTransaction = false,
  onTransactionStart,
  serverCurrentPage,
  serverTotalRowCount,
  onServerPaginationChange
}: EditableDataTableProps<TData>) {
  const { defaultPageSize } = useSettingsStore()
  const pageSize = propPageSize ?? defaultPageSize

  const toggleColumnMask = useMaskingStore((s) => s.toggleColumnMask)
  const hoverToPeek = useMaskingStore((s) => s.hoverToPeek)
  const maskedColumnsMap = useMaskingStore((s) => s.maskedColumns)
  const autoMaskRules = useMaskingStore((s) => s.autoMaskRules)
  const autoMaskEnabled = useMaskingStore((s) => s.autoMaskEnabled)
  const getEffectiveMaskedColumns = useMaskingStore((s) => s.getEffectiveMaskedColumns)

  const allColumnNames = React.useMemo(() => columnDefs.map((c) => c.name), [columnDefs])
  const effectiveMasked = React.useMemo(
    () => getEffectiveMaskedColumns(tabId, allColumnNames),
    [
      tabId,
      allColumnNames,
      getEffectiveMaskedColumns,
      maskedColumnsMap,
      autoMaskRules,
      autoMaskEnabled
    ]
  )

  const [sortChips, setSortChips] = React.useState<SortChip[]>([])
  const [filterChips, setFilterChips] = React.useState<FilterChip[]>([])

  const sortedData = React.useMemo(() => {
    if (sortChips.length === 0) return data
    return applySorts(data, sortChips, columnDefs)
  }, [data, sortChips, columnDefs])

  const toggleHeaderSort = React.useCallback(
    (col: { name: string; dataType: string }, multi: boolean) => {
      setSortChips((prev) => toggleColumnSort(prev, col, { multi }))
    },
    []
  )

  const globalFilterFn = React.useCallback(
    (row: { original: unknown }): boolean => {
      if (filterChips.length === 0) return true
      return filterChips.every((chip) =>
        chipMatchesRow(chip, row.original as Record<string, unknown>)
      )
    },
    [filterChips]
  )

  const handleFilterChange = React.useCallback(
    (chips: FilterChip[]) => {
      setFilterChips(chips)
      if (onFiltersChange) {
        const filters: DataTableFilter[] = chips
          .filter((c) => c.column !== null)
          .map((c) => ({
            column: c.column!,
            value: c.value
          }))
        onFiltersChange(filters)
      }
    },
    [onFiltersChange]
  )
  const [showSqlPreview, setShowSqlPreview] = React.useState(false)
  const [sqlStatements, setSqlStatements] = React.useState<
    Array<{ operationId: string; sql: string; type: 'insert' | 'update' | 'delete' }>
  >([])
  const [isCommitting, setIsCommitting] = React.useState(false)
  const [commitError, setCommitError] = React.useState<string | null>(null)

  // Add Row Sheet state
  const [showAddRowSheet, setShowAddRowSheet] = React.useState(false)
  const [duplicateRowValues, setDuplicateRowValues] = React.useState<Record<
    string,
    unknown
  > | null>(null)
  const [foreignKeyValuesMap, setForeignKeyValuesMap] = React.useState<
    Record<string, ForeignKeyValue[]>
  >({})
  const [loadingFkValues, setLoadingFkValues] = React.useState(false)

  // Edit store
  const {
    isInEditMode,
    enterEditMode,
    exitEditMode,
    startCellEdit,
    cancelCellEdit,
    updateCellValue,
    getModifiedCellValue,
    isCellModified,
    markRowForDeletion,
    unmarkRowForDeletion,
    isRowMarkedForDeletion,
    addNewRow,
    updateNewRowValue,
    removeNewRow,
    getNewRows,
    revertCellChange,
    revertAllChanges,
    buildEditBatch,
    getPendingChangesCount,
    clearPendingChanges
  } = useEditStore()

  const tabEdit = useEditStore((s) => s.tabEdits.get(tabId))
  const isEditMode = isInEditMode(tabId)
  const pendingChanges = getPendingChangesCount(tabId)
  const newRows = getNewRows(tabId)
  const hasChanges = pendingChanges.updates + pendingChanges.inserts + pendingChanges.deletes > 0

  // Check for primary key
  const hasPrimaryKey = editContext?.primaryKeyColumns && editContext.primaryKeyColumns.length > 0

  // Ref to store latest handler functions (avoids stale closure in event listeners)
  const keyboardHandlersRef = React.useRef<{
    handleSaveChanges: () => void
    handleDiscardChanges: () => void
    handleToggleEditMode: () => void
    handleAddRowWithSheet: () => void
  }>({
    handleSaveChanges: () => {},
    handleDiscardChanges: () => {},
    handleToggleEditMode: () => {},
    handleAddRowWithSheet: () => {}
  })

  // Keyboard shortcuts for edit mode
  const isEditing = tabEdit?.editingCell !== null
  const editHotkeys = React.useMemo<UseHotkeyDefinition[]>(
    () => [
      {
        hotkey: 'Mod+S',
        callback: () => keyboardHandlersRef.current.handleSaveChanges(),
        options: { enabled: isEditMode && hasChanges }
      },
      {
        hotkey: 'Escape',
        callback: () => {
          if (hasChanges) {
            keyboardHandlersRef.current.handleToggleEditMode()
          } else {
            exitEditMode(tabId)
          }
        },
        options: { enabled: isEditMode && !isEditing }
      },
      {
        hotkey: 'Mod+Shift+A',
        callback: () => {
          if (!isEditMode && editContext) {
            enterEditMode(tabId, editContext)
          }
          keyboardHandlersRef.current.handleAddRowWithSheet()
        },
        options: { enabled: canEdit && !!hasPrimaryKey }
      },
      {
        hotkey: 'Mod+Shift+Z',
        callback: () => keyboardHandlersRef.current.handleDiscardChanges(),
        options: { enabled: isEditMode && hasChanges }
      }
    ],
    [
      isEditMode,
      hasChanges,
      isEditing,
      tabId,
      canEdit,
      hasPrimaryKey,
      editContext,
      enterEditMode,
      exitEditMode
    ]
  )
  useHotkeys(editHotkeys)

  // Listen for menu events (for menu bar shortcuts)
  React.useEffect(() => {
    const cleanupSave = window.api.menu.onSaveChanges(() => {
      if (isEditMode && hasChanges) {
        keyboardHandlersRef.current.handleSaveChanges()
      }
    })

    const cleanupDiscard = window.api.menu.onDiscardChanges(() => {
      if (isEditMode && hasChanges) {
        keyboardHandlersRef.current.handleDiscardChanges()
      }
    })

    const cleanupAddRow = window.api.menu.onAddRow(() => {
      if (canEdit && hasPrimaryKey) {
        if (!isEditMode && editContext) {
          enterEditMode(tabId, editContext)
        }
        keyboardHandlersRef.current.handleAddRowWithSheet()
      }
    })

    return () => {
      cleanupSave()
      cleanupDiscard()
      cleanupAddRow()
    }
  }, [isEditMode, hasChanges, canEdit, hasPrimaryKey, editContext, tabId, enterEditMode])

  // Notify parent of sorting changes
  React.useEffect(() => {
    if (onSortingChange) {
      const sorts: DataTableSort[] = sortChips.map((c) => ({
        column: c.column,
        direction: c.direction,
        mode: c.mode,
        nullsPosition: c.nullsPosition
      }))
      onSortingChange(sorts)
    }
  }, [sortChips, onSortingChange])

  // Handle toggle edit mode
  const handleToggleEditMode = () => {
    if (isEditMode) {
      exitEditMode(tabId)
    } else if (editContext) {
      enterEditMode(tabId, editContext)
    }
  }

  // Handle add new row (inline quick add)
  const handleAddRow = () => {
    // Create default values for all columns
    const defaultValues: Record<string, unknown> = {}
    columnDefs.forEach((col) => {
      defaultValues[col.name] = null
    })
    addNewRow(tabId, defaultValues)
  }

  // Handle add row with sheet (form-based)
  const handleAddRowWithSheet = () => {
    setDuplicateRowValues(null)
    setShowAddRowSheet(true)
  }

  // Handle duplicate row
  const handleDuplicateRow = (rowData: Record<string, unknown>) => {
    setDuplicateRowValues(rowData)
    setShowAddRowSheet(true)
  }

  // Handle sheet submit
  const handleSheetSubmit = (values: Record<string, unknown>) => {
    // Enter edit mode if not already in edit mode
    if (!isEditMode && editContext) {
      enterEditMode(tabId, editContext)
    }
    addNewRow(tabId, values)
    setShowAddRowSheet(false)
    setDuplicateRowValues(null)
  }

  // Convert DataTableColumn to ColumnInfo for the sheet
  const columnInfos: ColumnInfo[] = columnDefs.map((col, idx) => ({
    name: col.name,
    dataType: col.dataType,
    isPrimaryKey: col.isPrimaryKey ?? false,
    isNullable: col.isNullable ?? true,
    ordinalPosition: idx + 1,
    foreignKey: col.foreignKey
  }))

  // Build enum values map
  const enumValuesMap: Record<string, string[]> = {}
  columnDefs.forEach((col) => {
    if (Array.isArray(col.enumValues) && col.enumValues.length > 0) {
      enumValuesMap[col.name] = col.enumValues
    }
  })

  // Fetch FK values when sheet opens
  React.useEffect(() => {
    if (!showAddRowSheet || !connection) return

    // Find columns with foreign keys
    const fkColumns = columnDefs.filter((col) => col.foreignKey)
    if (fkColumns.length === 0) return

    const fetchFkValues = async () => {
      setLoadingFkValues(true)
      const fkValuesMap: Record<string, ForeignKeyValue[]> = {}

      try {
        // Fetch FK values for each column in parallel
        await Promise.all(
          fkColumns.map(async (col) => {
            const fk = col.foreignKey!
            // Query the referenced table - limit to 1000 rows for performance
            // Use TOP for MSSQL, LIMIT for other databases
            const dbType = connection?.dbType
            const limitClause = generateLimitClause(dbType, 1000)
            const tableRef = buildFullyQualifiedTableRef(
              fk.referencedSchema,
              fk.referencedTable,
              dbType
            )
            const quotedCol = quoteIdentifier(fk.referencedColumn, dbType)
            const query =
              dbType === 'mssql'
                ? `SELECT ${limitClause} DISTINCT ${quotedCol} FROM ${tableRef} ORDER BY ${quotedCol}`
                : `SELECT DISTINCT ${quotedCol} FROM ${tableRef} ORDER BY ${quotedCol} ${limitClause}`

            try {
              const result = await window.api.db.query(connection, query)
              if (result.success && Array.isArray(result.data)) {
                fkValuesMap[col.name] = (result.data as Record<string, unknown>[]).map((row) => ({
                  value: row[fk.referencedColumn] as string | number
                }))
              }
            } catch (err) {
              console.error(`Failed to fetch FK values for ${col.name}:`, err)
              fkValuesMap[col.name] = []
            }
          })
        )

        setForeignKeyValuesMap(fkValuesMap)
      } finally {
        setLoadingFkValues(false)
      }
    }

    fetchFkValues()
  }, [showAddRowSheet, connection, columnDefs])

  // Handle preview SQL
  const handlePreviewSql = async () => {
    const columnInfos: ColumnInfo[] = columnDefs.map((col) => ({
      name: col.name,
      dataType: col.dataType,
      isPrimaryKey: col.isPrimaryKey ?? false,
      isNullable: col.isNullable ?? true,
      ordinalPosition: 0
    }))

    const batch = buildEditBatch(tabId, columnInfos)
    if (!batch) return

    try {
      const response = await window.api.db.previewSql(batch, connection?.dbType)
      if (response.success && response.data) {
        const statements = response.data.map((preview) => {
          const op = batch.operations.find((o) => o.id === preview.operationId)
          return {
            operationId: preview.operationId,
            sql: preview.sql,
            type: op?.type ?? 'update'
          }
        }) as Array<{ operationId: string; sql: string; type: 'insert' | 'update' | 'delete' }>
        setSqlStatements(statements)
        setShowSqlPreview(true)
      }
    } catch (error) {
      console.error('Failed to generate SQL preview:', error)
    }
  }

  // Handle save changes
  const handleSaveChanges = async () => {
    await handlePreviewSql()
  }

  // Handle confirm commit
  const handleConfirmCommit = async () => {
    if (!connection) return

    const columnInfos: ColumnInfo[] = columnDefs.map((col) => ({
      name: col.name,
      dataType: col.dataType,
      isPrimaryKey: col.isPrimaryKey ?? false,
      isNullable: col.isNullable ?? true,
      ordinalPosition: 0
    }))

    const batch = buildEditBatch(tabId, columnInfos)
    if (!batch) return

    setIsCommitting(true)
    setCommitError(null)

    try {
      if (!autoCommit && !hasActiveTransaction) {
        const beginRes = await window.api.db.beginTransaction(connection, tabId)
        if (beginRes.success) {
          onTransactionStart?.()
        } else {
          throw new Error('Failed to begin transaction: ' + beginRes.error)
        }
      }

      if (!autoCommit) {
        batch.sessionId = tabId
      }

      const response = await window.api.db.execute(connection, batch)

      if (response.success && response.data?.success) {
        clearPendingChanges(tabId)
        setShowSqlPreview(false)
        onChangesCommitted?.()
      } else {
        const errorMsg =
          response.data?.errors?.[0]?.message || response.error || 'Failed to save changes'
        setCommitError(errorMsg)
      }
    } catch (error) {
      setCommitError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsCommitting(false)
    }
  }

  // Handle discard changes
  const handleDiscardChanges = () => {
    revertAllChanges(tabId)
  }

  // Update ref with latest handlers (for keyboard shortcuts)
  // Using useLayoutEffect ensures this runs synchronously after render
  React.useLayoutEffect(() => {
    keyboardHandlersRef.current = {
      handleSaveChanges,
      handleDiscardChanges,
      handleToggleEditMode,
      handleAddRowWithSheet
    }
  })

  // Build table columns
  const columns = React.useMemo<ColumnDef<TData>[]>(() => {
    const cols: ColumnDef<TData>[] = []

    // Row selection/delete column in edit mode
    if (isEditMode) {
      cols.push({
        id: '_select',
        header: () => null,
        cell: ({ row }) => {
          const originalRow = row.original as Record<string, unknown>
          const isDeleted = isRowMarkedForDeletion(tabId, originalRow)

          return (
            <div className="flex items-center gap-1">
              {isDeleted ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-foreground"
                      onClick={() => unmarkRowForDeletion(tabId, originalRow)}
                    >
                      <UndoIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Restore row</TooltipContent>
                </Tooltip>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground hover:text-foreground"
                    >
                      <MoreIcon className="size-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-40">
                    <DropdownMenuItem
                      onClick={() => handleDuplicateRow(originalRow)}
                      className="gap-2"
                    >
                      <CopyIcon className="size-4 text-warning" />
                      Duplicate Row
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => markRowForDeletion(tabId, originalRow)}
                      className="gap-2 text-destructive focus:text-destructive"
                    >
                      <TrashIcon className="size-4" />
                      Delete Row
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )
        },
        size: 40
      })
    }

    // Data columns
    columnDefs.forEach((col, index) => {
      // Generate a stable id for columns - MSSQL can return empty names for aggregates like COUNT(*)
      // TanStack Table requires explicit id when header is a function and accessorKey might be empty
      const columnId = col.name || `_col_${index}`
      const displayName = col.name || `(column ${index + 1})`

      cols.push({
        id: columnId,
        // Keep accessorKey as col.name since that's how row data is keyed (even if empty)
        accessorKey: col.name,
        enableSorting: false,
        header: () => {
          const activeChip = sortChips.find((c) => c.column === col.name)
          const activeRank = activeChip ? sortChips.findIndex((c) => c.column === col.name) + 1 : 0
          const isMasked = effectiveMasked.has(col.name)
          return (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center">
                <Button
                  variant="ghost"
                  className="h-auto py-1 px-2 -mx-2 font-medium hover:bg-accent/50 flex-1"
                  onClick={(e) => toggleHeaderSort(col, e.shiftKey || e.metaKey || e.ctrlKey)}
                  title="Click to sort, Shift+click for multi-sort"
                >
                  <span>{displayName}</span>
                  {col.isPrimaryKey && (
                    <span className="ml-1" title="Primary Key">
                      🔑
                    </span>
                  )}
                  {isMasked && <LockIcon className="ml-1 size-3 text-warning" />}
                  {col.foreignKey && <LinkIcon className="ml-1 size-3 text-cat-blue" />}
                  <Badge
                    variant="outline"
                    className={`ml-1.5 text-2xs px-1 py-0 font-mono ${getTypeColor(col.dataType)}`}
                  >
                    {col.dataType}
                  </Badge>
                  {activeChip ? (
                    <span className="ml-1 inline-flex items-center gap-0.5">
                      {activeChip.direction === 'asc' ? (
                        <ArrowUpIcon className="size-3 text-primary" />
                      ) : (
                        <ArrowDownIcon className="size-3 text-primary" />
                      )}
                      {sortChips.length > 1 && (
                        <span className="text-2xs font-mono font-semibold text-primary/80 tabular-nums">
                          {activeRank}
                        </span>
                      )}
                    </span>
                  ) : (
                    <ArrowsDownUpIcon className="ml-1 size-3 opacity-50" />
                  )}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      data-testid={`column-stats-trigger-${col.name}`}
                      className="size-5 ml-0.5 opacity-0 group-hover/head:opacity-100 hover:opacity-100 focus:opacity-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MoreIcon className="size-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {onColumnStatsClick && (
                      <DropdownMenuItem onClick={() => onColumnStatsClick(col)}>
                        <ChartBarIcon className="size-3 mr-2" />
                        Column Statistics
                      </DropdownMenuItem>
                    )}
                    {onColumnStatsClick && <DropdownMenuSeparator />}
                    <DropdownMenuItem onClick={() => toggleColumnMask(tabId, col.name)}>
                      {isMasked ? (
                        <>
                          <UnlockIcon className="size-3 mr-2" />
                          Unmask Column
                        </>
                      ) : (
                        <>
                          <LockIcon className="size-3 mr-2" />
                          Mask Column
                        </>
                      )}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {col.foreignKey && (
                <span className="text-2xs text-muted-foreground px-2 -mt-0.5">
                  → {col.foreignKey.referencedTable}
                </span>
              )}
            </div>
          )
        },
        cell: ({ row, getValue }) => {
          const rowIndex = row.index
          const value = getValue()
          const originalRow = row.original as Record<string, unknown>
          const isDeleted = isRowMarkedForDeletion(tabId, originalRow)
          const isModified = isCellModified(tabId, originalRow, col.name)
          const modifiedValue = getModifiedCellValue(tabId, originalRow, col.name)
          const displayValue = isModified ? modifiedValue : value
          const isEditing =
            tabEdit?.editingCell?.rowIndex === rowIndex &&
            tabEdit?.editingCell?.columnName === col.name
          const isMasked = effectiveMasked.has(col.name)

          if (isEditMode) {
            if (isMasked) {
              return (
                <MaskedEditCell hoverToPeek={hoverToPeek}>
                  <EditableCell
                    value={displayValue}
                    originalValue={value}
                    dataType={col.dataType}
                    isEditing={false}
                    isModified={isModified}
                    isDeleted={isDeleted}
                    enumValues={col.enumValues}
                    columnName={col.name}
                    onStartEdit={() => {}}
                    onSave={() => {}}
                    onCancel={() => {}}
                  />
                </MaskedEditCell>
              )
            }
            return (
              <EditableCell
                value={displayValue}
                originalValue={value}
                dataType={col.dataType}
                isEditing={isEditing}
                isModified={isModified}
                isDeleted={isDeleted}
                enumValues={col.enumValues}
                columnName={col.name}
                onStartEdit={() => startCellEdit(tabId, rowIndex, col.name)}
                onSave={(newValue) =>
                  updateCellValue(tabId, originalRow, col.name, newValue, col.dataType)
                }
                onCancel={() => cancelCellEdit(tabId)}
                onRevert={
                  isModified ? () => revertCellChange(tabId, originalRow, col.name) : undefined
                }
              />
            )
          }

          // Non-edit mode rendering
          // Click to copy cell value, double-click to enter edit mode
          const handleActivate = () => {
            if (!canEdit || !editContext || isMasked) return
            enterEditMode(tabId, editContext)
            setTimeout(() => startCellEdit(tabId, rowIndex, col.name), 0)
          }

          const copyText = value === null || value === undefined ? 'NULL' : String(value)
          const canActivate = canEdit && !isMasked

          if (value === null || value === undefined) {
            const nullContent = (
              <CopyableCell
                value={copyText}
                onDoubleClick={canActivate ? handleActivate : undefined}
              >
                <span
                  className={cn(
                    'text-muted-foreground/50 italic px-1 py-0.5 rounded',
                    canActivate && 'hover:bg-accent/50'
                  )}
                >
                  NULL
                </span>
              </CopyableCell>
            )
            if (isMasked) {
              return <MaskedEditCell hoverToPeek={hoverToPeek}>{nullContent}</MaskedEditCell>
            }
            return nullContent
          }

          const lowerType = col.dataType.toLowerCase()
          if (lowerType.includes('json')) {
            const jsonContent = (
              <CopyableCell
                value={copyText}
                onDoubleClick={canActivate ? handleActivate : undefined}
              >
                <div className={cn('flex items-center', canActivate && 'cursor-default')}>
                  <JsonCellValue value={value} columnName={col.name} />
                </div>
              </CopyableCell>
            )
            if (isMasked) {
              return <MaskedEditCell hoverToPeek={hoverToPeek}>{jsonContent}</MaskedEditCell>
            }
            return jsonContent
          }

          if (col.foreignKey) {
            const fkContent = (
              <CopyableCell
                value={copyText}
                onDoubleClick={canActivate ? handleActivate : undefined}
              >
                <div className={cn('flex items-center', canActivate && 'cursor-default')}>
                  <FKCellValue
                    value={value}
                    foreignKey={col.foreignKey}
                    onForeignKeyClick={onForeignKeyClick}
                    onForeignKeyOpenTab={onForeignKeyOpenTab}
                  />
                </div>
              </CopyableCell>
            )
            if (isMasked) {
              return <MaskedEditCell hoverToPeek={hoverToPeek}>{fkContent}</MaskedEditCell>
            }
            return fkContent
          }

          if (lowerType.includes('bool')) {
            const boolVal = value === true || value === 'true' || value === 't' || value === 1
            const boolContent = (
              <CopyableCell
                value={copyText}
                onDoubleClick={canActivate ? handleActivate : undefined}
              >
                <span
                  className={cn(
                    'text-xs font-mono px-1.5 py-0.5 rounded',
                    boolVal ? 'text-success' : 'text-destructive',
                    canActivate && 'hover:bg-accent/50'
                  )}
                >
                  {String(value)}
                </span>
              </CopyableCell>
            )
            if (isMasked) {
              return <MaskedEditCell hoverToPeek={hoverToPeek}>{boolContent}</MaskedEditCell>
            }
            return boolContent
          }

          const stringValue = String(value)
          const isLong = stringValue.length > 50

          const textContent = (
            <CopyableCell
              value={stringValue}
              onDoubleClick={canActivate ? handleActivate : undefined}
            >
              <span
                className={cn(
                  'truncate max-w-[300px] block px-1 py-0.5 rounded',
                  canActivate && 'hover:bg-accent/50'
                )}
              >
                {isLong ? stringValue.substring(0, 50) + '...' : stringValue}
              </span>
            </CopyableCell>
          )
          if (isMasked) {
            return <MaskedEditCell hoverToPeek={hoverToPeek}>{textContent}</MaskedEditCell>
          }
          return textContent
        },
        filterFn: 'includesString'
      })
    })

    return cols
  }, [
    isEditMode,
    columnDefs,
    isRowMarkedForDeletion,
    tabId,
    unmarkRowForDeletion,
    markRowForDeletion,
    isCellModified,
    getModifiedCellValue,
    tabEdit?.editingCell?.rowIndex,
    tabEdit?.editingCell?.columnName,
    canEdit,
    startCellEdit,
    updateCellValue,
    cancelCellEdit,
    revertCellChange,
    editContext,
    enterEditMode,
    onForeignKeyClick,
    onForeignKeyOpenTab,
    onColumnStatsClick,
    effectiveMasked,
    toggleColumnMask,
    hoverToPeek,
    sortChips,
    toggleHeaderSort
  ])

  const tableState = React.useMemo(
    () => ({
      globalFilter: filterChips
    }),
    [filterChips]
  )

  const tableInitialState = React.useMemo(
    () => ({
      pagination: { pageSize }
    }),
    [pageSize]
  )

  const tableGlobalFilterFn = React.useCallback(
    (row: { original: unknown }) => globalFilterFn(row),
    [globalFilterFn]
  )

  const table = useReactTable({
    data: sortedData,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    globalFilterFn: tableGlobalFilterFn,
    state: tableState,
    initialState: tableInitialState
  })

  React.useEffect(() => {
    table.setPageIndex(0)
  }, [sortChips, filterChips, table])

  const tableContainerRef = React.useRef<HTMLDivElement>(null)
  const gridWrapperRef = React.useRef<HTMLDivElement>(null)
  const headerRef = React.useRef<HTMLTableRowElement>(null)

  const rows = table.getRowModel().rows
  const shouldVirtualize = rows.length > VIRTUALIZATION_THRESHOLD

  // Below the threshold the row map further down tints rows and cells inline
  // instead of using `EditableWatchOverlay`. Scoped to the non-virtualized case
  // on purpose: this subscription re-renders the whole grid on every tick, which
  // is only acceptable at <= 50 rows, and there the grid re-renders anyway since
  // a tick replaces `tab.result`.
  const inlineWatchDiff = useWatchStore((s) =>
    selectInlineWatchDiff(tabId ? s.states[tabId] : undefined, shouldVirtualize)
  )
  const inlineDiffKeyingPlan = inlineDiffPlan(inlineWatchDiff)

  // `columns` prepends a `_select` action column in edit mode, so a cell's
  // position is not its position in `columnDefs`. Resolve the diff's field name
  // from the column id, generated by the same rule the column builder uses.
  const diffFieldByColumnId = React.useMemo(() => {
    const map = new Map<string, string>()
    columnDefs.forEach((col, index) => map.set(col.name || `_col_${index}`, col.name))
    return map
  }, [columnDefs])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10
  })

  // Edit mode prepends the `_select` column, so grid column N is columnDefs[N - 1].
  const gridColOffset = isEditMode ? 1 : 0
  const columnKey = `${gridColOffset}:${columnDefs.map((c) => c.name).join(',')}`
  const { columnWidths, headerHeight } = useGridMetrics(headerRef, columnKey)

  const getCellSnapshot = React.useCallback(
    (pos: CellPosition): CellSnapshot => {
      const row = rows[pos.row]
      const targetCol = columnDefs[pos.col - gridColOffset]
      if (!row || !targetCol) return { value: undefined, columnName: '', dataType: '' }
      // Re-evaluate when tab edits change
      void tabEdit
      const isMasked = effectiveMasked.has(targetCol.name)
      const rawValue = isCellModified(tabId, row.original, targetCol.name)
        ? getModifiedCellValue(tabId, row.original, targetCol.name)
        : row.original[targetCol.name]

      return {
        value: isMasked ? null : rawValue,
        columnName: targetCol.name,
        dataType: targetCol.dataType,
        foreignKey: targetCol.foreignKey,
        isMasked
      }
    },
    [
      rows,
      columnDefs,
      gridColOffset,
      effectiveMasked,
      tabId,
      tabEdit,
      isCellModified,
      getModifiedCellValue
    ]
  )

  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination
  const filterSortKey = React.useMemo(
    () => JSON.stringify([sortChips, filterChips]),
    [sortChips, filterChips]
  )
  const cellGrid = useCellGrid({
    rowOrderKey: `${filterSortKey}|${pageIndex}|${currentPageSize}`,
    rowCount: rows.length,
    colCount: columnDefs.length + gridColOffset,
    columnKey,
    getCell: getCellSnapshot,
    columnWidths,
    rowHeight: ROW_HEIGHT,
    headerHeight,
    containerRef: tableContainerRef,
    virtualizer
  })

  const find = useGridFind({
    rows: table.getPrePaginationRowModel().rows,
    columns: columnDefs,
    maskedColumns: effectiveMasked,
    pageIndex: table.getState().pagination.pageIndex,
    pageSize: table.getState().pagination.pageSize,
    setPageIndex: table.setPageIndex,
    colOffset: gridColOffset,
    pageRowCount: rows.length,
    focusCell: cellGrid.setFocus,
    returnFocusTo: tableContainerRef
  })

  const virtualItems = virtualizer.getVirtualItems()
  const findRowWindow = shouldVirtualize
    ? { start: virtualItems[0]?.index ?? 0, end: virtualItems.at(-1)?.index ?? -1 }
    : undefined

  const contextMenuColumns = React.useMemo(
    () => columnDefs.map((c) => ({ name: c.name, dataType: c.dataType })),
    [columnDefs]
  )

  return (
    <TooltipProvider>
      <div className="flex flex-col h-full min-h-0">
        {/* Filter Bar + Edit Toolbar */}
        <div className="shrink-0">
          <SmartFilterBar
            columns={columnDefs}
            onFilterChange={handleFilterChange}
            onApplyToQuery={onApplyToQuery}
            totalRows={data.length}
            filteredRows={table.getFilteredRowModel().rows.length}
          />
          <SmartSortBar
            columns={columnDefs}
            chips={sortChips}
            onChipsChange={setSortChips}
            scope={sortScope ?? { kind: 'complete', rows: data.length }}
            isSortingOnServer={isSortingOnServer}
            onSortWholeSet={onSortWholeSet}
          />
          {canEdit && (
            <div className="flex items-center px-2 py-1 border-b border-border/30">
              <EditToolbar
                isEditMode={isEditMode}
                canEdit={canEdit}
                noPrimaryKey={!hasPrimaryKey}
                pendingChanges={pendingChanges}
                isCommitting={isCommitting}
                onToggleEditMode={handleToggleEditMode}
                onAddRow={handleAddRow}
                onAddRowWithSheet={handleAddRowWithSheet}
                onSaveChanges={handleSaveChanges}
                onDiscardChanges={handleDiscardChanges}
                onPreviewSql={handlePreviewSql}
              />
              {newRows.length > 0 && (
                <span className="text-xs text-success ml-auto">+{newRows.length} new</span>
              )}
            </div>
          )}
        </div>

        {/* Table */}
        <div
          ref={gridWrapperRef}
          data-cell-grid
          className="flex-1 min-h-0 border rounded-lg border-border/50 relative"
        >
          <GridFindBar find={find} target={gridWrapperRef} />
          <CellGridInspector
            cellGrid={cellGrid}
            rowCount={rows.length}
            colCount={columnDefs.length + gridColOffset}
            onForeignKeyOpen={onForeignKeyClick}
          />
          <div
            ref={tableContainerRef}
            tabIndex={0}
            onClick={cellGrid.handleGridClick}
            className="absolute inset-0 overflow-auto outline-none rounded-lg"
          >
            <table className="w-full min-w-max caption-bottom text-sm">
              <TableHeader className="sticky top-0 bg-muted/95 backdrop-blur-sm z-10">
                {table.getHeaderGroups().map((headerGroup) => (
                  <React.Fragment key={headerGroup.id}>
                    <TableRow ref={headerRef} className="hover:bg-transparent border-border/50">
                      {headerGroup.headers.map((header) => (
                        <TableHead
                          key={header.id}
                          className="h-10 text-xs font-medium text-muted-foreground whitespace-nowrap bg-muted/95 group/head"
                          style={{ width: header.column.getSize() }}
                        >
                          {header.isPlaceholder
                            ? null
                            : flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      ))}
                    </TableRow>
                  </React.Fragment>
                ))}
              </TableHeader>
              <TableBody>
                {rows.length ? (
                  shouldVirtualize && columnWidths.length > 0 ? (
                    <tr>
                      <td colSpan={columns.length} style={{ padding: 0 }}>
                        <div
                          role="rowgroup"
                          aria-rowcount={rows.length}
                          style={{
                            height: virtualizer.getTotalSize(),
                            position: 'relative'
                          }}
                        >
                          {virtualizer.getVirtualItems().map((virtualRow) => {
                            const row = rows[virtualRow.index]
                            const rowIndex = row.index
                            const originalRow = row.original as Record<string, unknown>
                            const isDeleted = isRowMarkedForDeletion(tabId, originalRow)
                            return (
                              <RowContextMenu
                                key={row.id}
                                row={originalRow}
                                columns={contextMenuColumns}
                                selectionCopy={cellGrid.selectionCopy}
                                maskedColumns={effectiveMasked}
                                onDuplicate={
                                  canEdit && editContext
                                    ? () => handleDuplicateRow(originalRow)
                                    : undefined
                                }
                                onDelete={
                                  canEdit && editContext && !isDeleted
                                    ? () => markRowForDeletion(tabId, originalRow)
                                    : undefined
                                }
                              >
                                <div
                                  role="row"
                                  aria-rowindex={rowIndex + 1}
                                  data-index={virtualRow.index}
                                  className={cn(
                                    'hover:bg-accent/30 border-b border-border/30 transition-colors flex items-center',
                                    isDeleted && 'bg-destructive/10'
                                  )}
                                  style={{
                                    position: 'absolute',
                                    top: 0,
                                    left: 0,
                                    height: `${virtualRow.size}px`,
                                    transform: `translateY(${virtualRow.start}px)`
                                  }}
                                >
                                  {row.getVisibleCells().map((cell, cellIndex) => (
                                    <div
                                      key={cell.id}
                                      role="cell"
                                      data-cell-row={virtualRow.index}
                                      data-cell-col={cellIndex}
                                      className="py-2 px-4 text-sm whitespace-nowrap overflow-hidden"
                                      style={{
                                        width: columnWidths[cellIndex] || 'auto',
                                        flexShrink: 0
                                      }}
                                    >
                                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                    </div>
                                  ))}
                                </div>
                              </RowContextMenu>
                            )
                          })}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, rowIndex) => {
                      const originalRow = row.original as Record<string, unknown>
                      const isDeleted = isRowMarkedForDeletion(tabId, originalRow)
                      const decoration = resolveInlineRowDecoration(
                        inlineWatchDiff,
                        inlineDiffKeyingPlan,
                        originalRow,
                        row.index
                      )

                      return (
                        <RowContextMenu
                          key={row.id}
                          row={originalRow}
                          columns={contextMenuColumns}
                          selectionCopy={cellGrid.selectionCopy}
                          maskedColumns={effectiveMasked}
                          onDuplicate={
                            canEdit && editContext
                              ? () => handleDuplicateRow(originalRow)
                              : undefined
                          }
                          onDelete={
                            canEdit && editContext && !isDeleted
                              ? () => markRowForDeletion(tabId, originalRow)
                              : undefined
                          }
                        >
                          <TableRow
                            className={cn(
                              'hover:bg-accent/30 border-border/30 transition-colors',
                              isDeleted && 'bg-destructive/10'
                            )}
                            style={{
                              // Cells carry no vertical padding, so every row is exactly ROW_HEIGHT
                              // whatever it holds: the cell-grid overlays assume uniform rows.
                              height: ROW_HEIGHT,
                              ...(decoration.isAdded && !isDeleted
                                ? INLINE_ADDED_ROW_STYLE
                                : undefined)
                            }}
                          >
                            {row.getVisibleCells().map((cell, cellIndex) => {
                              const isChangedCell = isInlineChangedCell(
                                inlineWatchDiff,
                                decoration,
                                diffFieldByColumnId.get(cell.column.id)
                              )
                              return (
                                <TableCell
                                  key={cell.id}
                                  data-cell-row={rowIndex}
                                  data-cell-col={cellIndex}
                                  className="py-0 text-sm whitespace-nowrap"
                                  style={isChangedCell ? INLINE_CHANGED_CELL_STYLE : undefined}
                                >
                                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </TableCell>
                              )
                            })}
                          </TableRow>
                        </RowContextMenu>
                      )
                    })
                  )
                ) : (
                  <TableRow>
                    <TableCell colSpan={columns.length} className="h-24 text-center">
                      No results.
                    </TableCell>
                  </TableRow>
                )}

                {isEditMode &&
                  newRows.map((newRow) => (
                    <TableRow
                      key={newRow.id}
                      className="hover:bg-accent/30 border-border/30 bg-success/10"
                    >
                      <TableCell className="py-2 text-sm whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6 text-muted-foreground hover:text-destructive"
                          onClick={() => removeNewRow(tabId, newRow.id)}
                        >
                          <CloseIcon className="size-3" />
                        </Button>
                      </TableCell>
                      {columnDefs.map((col) => (
                        <TableCell key={col.name} className="py-2 text-sm whitespace-nowrap">
                          <EditableCell
                            value={newRow.values[col.name]}
                            originalValue={null}
                            dataType={col.dataType}
                            isEditing={false}
                            isModified={false}
                            isNewRow={true}
                            enumValues={col.enumValues}
                            columnName={col.name}
                            onStartEdit={() => {}}
                            onSave={(value) => updateNewRowValue(tabId, newRow.id, col.name, value)}
                            onCancel={() => {}}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
              </TableBody>
            </table>
            <CellGridOverlays cellGrid={cellGrid} find={find} rowWindow={findRowWindow} />
            {/*
              Mutually exclusive with the inline tints on the rows above: this
              overlay paints the virtualized path only. See lib/watch-inline-diff.ts.
            */}
            <EditableWatchOverlay
              tabId={tabId}
              rows={rows}
              columnNames={columnDefs.map((c) => c.name)}
              geometry={cellGrid.geometry}
              virtualizer={virtualizer}
              enabled={shouldVirtualize && columnWidths.length > 0}
            />
          </div>
        </div>

        {/* Selection Stats */}
        <CellSelectionStats selection={cellGrid.selection} getCell={getCellSnapshot} />

        {/* Pagination */}
        {onServerPaginationChange && serverTotalRowCount != null ? (
          // Server-side pagination for table preview tabs
          <PaginationControls
            currentPage={serverCurrentPage ?? 1}
            totalPages={Math.ceil(serverTotalRowCount / pageSize)}
            pageSize={pageSize}
            totalRows={serverTotalRowCount}
            onPageChange={(page) => onServerPaginationChange(page, pageSize)}
            onPageSizeChange={(size) => onServerPaginationChange(1, size)}
            canPreviousPage={(serverCurrentPage ?? 1) > 1}
            canNextPage={(serverCurrentPage ?? 1) < Math.ceil(serverTotalRowCount / pageSize)}
          />
        ) : (
          // Client-side pagination
          <PaginationControls
            currentPage={table.getState().pagination.pageIndex + 1}
            totalPages={table.getPageCount()}
            pageSize={table.getState().pagination.pageSize}
            totalRows={data.length}
            filteredRows={table.getFilteredRowModel().rows.length}
            onPageChange={(page) => table.setPageIndex(page - 1)}
            onPageSizeChange={(size) => {
              table.setPageSize(size)
              onPageSizeChange?.(size)
            }}
            canPreviousPage={table.getCanPreviousPage()}
            canNextPage={table.getCanNextPage()}
          />
        )}

        {/* SQL Preview Modal */}
        <SqlPreviewModal
          open={showSqlPreview}
          onOpenChange={(open) => {
            setShowSqlPreview(open)
            if (!open) setCommitError(null)
          }}
          sqlStatements={sqlStatements}
          onConfirm={handleConfirmCommit}
          isLoading={isCommitting}
          error={commitError}
        />

        {/* Add Row Sheet */}
        <AddRowSheet
          open={showAddRowSheet}
          onOpenChange={setShowAddRowSheet}
          columns={columnInfos}
          tableName={editContext?.table ?? 'table'}
          schemaName={editContext?.schema}
          initialValues={duplicateRowValues ?? undefined}
          enumValuesMap={enumValuesMap}
          foreignKeyValuesMap={foreignKeyValuesMap}
          loadingFkValues={loadingFkValues}
          onSubmit={handleSheetSubmit}
          isDuplicate={duplicateRowValues !== null}
        />
      </div>
    </TooltipProvider>
  )
}

/**
 * Watch Mode diff overlay for editable-data-table, used on the virtualized
 * path only. Subscribing here rather than in the grid keeps a per-tick diff
 * change from re-rendering every row of a large result.
 *
 * Results at or below VIRTUALIZATION_THRESHOLD are decorated inline instead —
 * see `selectInlineWatchDiff` at the top of the grid.
 */
function EditableWatchOverlay({
  tabId,
  rows,
  columnNames,
  geometry,
  virtualizer,
  enabled
}: {
  tabId?: string
  rows: ReadonlyArray<{ original: Record<string, unknown> }>
  columnNames: string[]
  geometry: ReturnType<typeof useCellGrid>['geometry']
  virtualizer: Virtualizer<HTMLDivElement, Element>
  enabled: boolean
}) {
  const watchState = useWatchStore((s) => (tabId ? s.states[tabId] : null))
  if (!enabled || !tabId || !watchState || !watchState.enabled || !watchState.diff) return null
  return (
    <WatchDecorationOverlay
      diff={watchState.diff}
      rows={rows}
      columnNames={columnNames}
      geometry={geometry}
      virtualizer={virtualizer}
      fadeMs={watchState.config.fadeMs}
    />
  )
}
