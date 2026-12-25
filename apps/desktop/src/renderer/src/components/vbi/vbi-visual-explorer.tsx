import * as React from 'react'
import {
  VBI,
  isVBIFilter,
  isVBIHavingFilter,
  isVBIHavingGroup,
  isVBIWhereGroup,
  zVBIChartDSL,
  type VBIChartBuilder,
  type VBIChartDSL,
  type VBIChartDSLInput,
  type VBIHavingClause,
  type VBIWhereClause
} from '@visactor/vbi'
import type { DatasetColumn } from '@visactor/vquery'
import { ChartEditor, type ChartEditorMode } from '@visactor/vbi-component/chart-editor'
import type { HostThemeToken } from '@visactor/vbi-component/theme'
import '@visactor/vbi-component/styles.css'
import { cn } from '@data-peek/ui'
import { useTheme } from '@/components/theme-provider'
import { buildInitialVbiChartDsl } from './vbi-chart-catalog'
import {
  createResultRowsConnector,
  type VbiColumnHint,
  type VbiResultRowsConnectorHandle
} from './vbi-connector'

/**
 * Data-Peek OKLCH design tokens mapped onto `@visactor/vbi-component`'s `HostThemeToken`
 * so the embedded `<ChartEditor />` matches Data-Peek's surfaces, borders, and blue-250 accent.
 */
export const DATA_PEEK_VBI_THEME_TOKENS: Record<'light' | 'dark', HostThemeToken> = {
  light: {
    colorPrimary: 'oklch(0.45 0.15 250)',
    colorBgContainer: 'oklch(1 0 0)',
    colorBgElevated: 'oklch(1 0 0)',
    colorBgLayout: 'oklch(0.985 0 0)',
    colorText: 'oklch(0.1448 0 0)',
    colorTextSecondary: 'oklch(0.45 0 0)',
    colorBorder: 'oklch(0.85 0.008 250)',
    colorBorderSecondary: 'oklch(0.85 0.008 250)',
    borderRadius: 10
  },
  dark: {
    colorPrimary: 'oklch(0.65 0.15 250)',
    colorBgContainer: 'oklch(0.2 0.008 260)',
    colorBgElevated: 'oklch(0.22 0.01 260)',
    colorBgLayout: 'oklch(0.16 0.005 260)',
    colorText: 'oklch(0.92 0 0)',
    colorTextSecondary: 'oklch(0.6 0 0)',
    colorBorder: 'oklch(0.3 0.01 260)',
    colorBorderSecondary: 'oklch(0.3 0.01 260)',
    borderRadius: 10
  }
}

export interface VbiVisualExplorerProps {
  rows: Record<string, unknown>[]
  columns?: readonly VbiColumnHint[]
  initialXKey?: string
  initialYKeys?: string[]
  initialChartType?: string
  /** Set to `false` when `initialChartType` is an explicit native VBI chart type. */
  isLegacyChartType?: boolean
  initialDsl?: VBIChartDSLInput | Record<string, unknown>
  title?: string
  compact?: boolean
  height?: number | string
  minChartHeight?: number
  mode?: ChartEditorMode
  defaultMode?: ChartEditorMode
  onModeChange?: (mode: ChartEditorMode) => void
  hideLocale?: boolean
  hideTheme?: boolean
  themeOverride?: 'light' | 'dark'
  className?: string
  onDslChange?: (dsl: VBIChartDSL) => void
}

function useResolvedHostTheme(override?: 'light' | 'dark'): 'light' | 'dark' {
  const { theme } = useTheme()

  const readDomTheme = React.useCallback((): 'light' | 'dark' => {
    if (override) return override
    if (typeof document !== 'undefined') {
      if (document.documentElement.classList.contains('dark')) return 'dark'
      if (document.documentElement.classList.contains('light')) return 'light'
    }
    if (theme === 'dark' || theme === 'light') return theme
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
    return 'dark'
  }, [override, theme])

  const [resolved, setResolved] = React.useState<'light' | 'dark'>(readDomTheme)

  React.useEffect(() => {
    setResolved(readDomTheme())
    if (override || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return
    }
    const observer = new MutationObserver(() => {
      setResolved(readDomTheme())
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    })
    return () => observer.disconnect()
  }, [override, readDomTheme])

  return resolved
}

function collectLeafFields(
  nodes: ReadonlyArray<{ field?: string; children?: ReadonlyArray<unknown> }> | undefined,
  out: Set<string>
): void {
  if (!nodes) return
  for (const node of nodes) {
    if (typeof node.field === 'string' && node.field.length > 0) {
      out.add(node.field)
    }
    if (Array.isArray(node.children)) {
      collectLeafFields(
        node.children as ReadonlyArray<{ field?: string; children?: ReadonlyArray<unknown> }>,
        out
      )
    }
  }
}

function collectWhereFields(
  clauses: ReadonlyArray<VBIWhereClause> | undefined,
  out: Set<string>
): void {
  if (!clauses) return
  for (const clause of clauses) {
    if (isVBIFilter(clause) && clause.field) {
      out.add(clause.field)
    } else if (isVBIWhereGroup(clause)) {
      collectWhereFields(clause.conditions, out)
    }
  }
}

function collectHavingFields(
  clauses: ReadonlyArray<VBIHavingClause> | undefined,
  out: Set<string>
): void {
  if (!clauses) return
  for (const clause of clauses) {
    if (isVBIHavingFilter(clause) && clause.field) {
      out.add(clause.field)
    } else if (isVBIHavingGroup(clause)) {
      collectHavingFields(clause.conditions, out)
    }
  }
}

/**
 * Checks whether every dimension, measure, and nested where/having filter field referenced
 * in a `VBIChartDSL` exists in `schema`. Prevents stale DSL reuse when query columns change.
 */
export function isDslCompatibleWithSchema(
  dsl: Pick<VBIChartDSLInput, 'dimensions' | 'measures' | 'whereFilter' | 'havingFilter'>,
  schema: readonly DatasetColumn[]
): boolean {
  if (schema.length === 0) return false
  const availableFields = new Set(schema.map((col) => col.name))
  const referencedFields = new Set<string>()

  if (Array.isArray(dsl.dimensions)) {
    collectLeafFields(
      dsl.dimensions as ReadonlyArray<{ field?: string; children?: ReadonlyArray<unknown> }>,
      referencedFields
    )
  }
  if (Array.isArray(dsl.measures)) {
    collectLeafFields(
      dsl.measures as ReadonlyArray<{ field?: string; children?: ReadonlyArray<unknown> }>,
      referencedFields
    )
  }
  if (dsl.whereFilter && isVBIWhereGroup(dsl.whereFilter as VBIWhereClause)) {
    collectWhereFields(
      (dsl.whereFilter as { conditions?: VBIWhereClause[] }).conditions,
      referencedFields
    )
  }
  if (dsl.havingFilter && isVBIHavingGroup(dsl.havingFilter as VBIHavingClause)) {
    collectHavingFields(
      (dsl.havingFilter as { conditions?: VBIHavingClause[] }).conditions,
      referencedFields
    )
  }

  if (referencedFields.size === 0) return false
  for (const field of referencedFields) {
    if (!availableFields.has(field)) {
      return false
    }
  }
  return true
}

/**
 * Validates and checks schema compatibility for a persisted `initialDsl` candidate, falling back
 * to `fallbackDsl` whenever the saved DSL is invalid or references stale columns.
 */
export function resolveExplorerInitialDsl(
  candidate: VBIChartDSLInput | Record<string, unknown> | null | undefined,
  connectorId: string,
  schema: readonly DatasetColumn[],
  fallbackDsl: VBIChartDSLInput
): VBIChartDSLInput {
  if (!candidate || typeof candidate !== 'object') {
    return fallbackDsl
  }
  const withConnector = {
    ...candidate,
    connectorId
  }
  const parsed = zVBIChartDSL.safeParse(withConnector)
  if (!parsed.success) {
    return fallbackDsl
  }
  if (!isDslCompatibleWithSchema(parsed.data, schema)) {
    return fallbackDsl
  }
  return withConnector as VBIChartDSLInput
}

interface ActiveBuilderState {
  builder: VBIChartBuilder
  connector: VbiResultRowsConnectorHandle
}

/**
 * Full-featured Headless VBI visual query & charting workbench powered by
 * `@visactor/vbi-component` `<ChartEditor />` over any SQL, AI, or dashboard widget rows.
 *
 * Exposes drag-and-drop Visual Channel Mapping Shelves across 36+ Canvas charts and PivotTable,
 * Nested AND/OR Tree Filters (`whereFilter` & `havingFilter`), date granularities, statistical
 * aggregations, number formatting, Aggregate vs Detail mode, row limit, view/edit toggle,
 * CSV/PNG export, fullscreen, and Yjs Cmd+Z/Cmd+Y Undo/Redo.
 */
export function VbiVisualExplorer({
  rows,
  columns,
  initialXKey,
  initialYKeys,
  initialChartType,
  isLegacyChartType = true,
  initialDsl,
  title,
  compact = false,
  height,
  minChartHeight = 560,
  mode,
  defaultMode = 'edit',
  onModeChange,
  hideLocale = false,
  hideTheme = true,
  themeOverride,
  className,
  onDslChange
}: VbiVisualExplorerProps) {
  const resolvedTheme = useResolvedHostTheme(themeOverride)
  const lastDslRef = React.useRef<VBIChartDSL | null>(null)
  const onDslChangeRef = React.useRef(onDslChange)
  onDslChangeRef.current = onDslChange

  const initialConfigRef = React.useRef({
    initialXKey,
    initialYKeys,
    initialChartType,
    isLegacyChartType,
    initialDsl
  })
  initialConfigRef.current = {
    initialXKey,
    initialYKeys,
    initialChartType,
    isLegacyChartType,
    initialDsl
  }

  const [active, setActive] = React.useState<ActiveBuilderState | null>(null)

  React.useEffect(() => {
    if (rows.length === 0) {
      setActive(null)
      return
    }

    const connector = createResultRowsConnector(rows, { columns })
    const schema = connector.getSchema()
    const cfg = initialConfigRef.current

    const previousDsl = lastDslRef.current
    const canReusePrevious = previousDsl !== null && isDslCompatibleWithSchema(previousDsl, schema)
    if (!canReusePrevious) {
      lastDslRef.current = null
    }

    const fallbackDsl = buildInitialVbiChartDsl({
      connectorId: connector.connectorId,
      schema,
      xKey: cfg.initialXKey,
      yKeys: cfg.initialYKeys,
      chartType: cfg.initialChartType,
      isLegacyChartType: cfg.isLegacyChartType,
      theme: resolvedTheme
    })

    const safeDsl = resolveExplorerInitialDsl(
      canReusePrevious ? previousDsl : cfg.initialDsl,
      connector.connectorId,
      schema,
      fallbackDsl
    )

    let builder: VBIChartBuilder
    try {
      builder = VBI.chart.create(safeDsl)
    } catch {
      void connector.dispose()
      setActive(null)
      return
    }
    builder.undoManager.clear()

    const initialBuilt = builder.build()
    lastDslRef.current = initialBuilt
    onDslChangeRef.current?.(initialBuilt)

    const unsubscribe = builder.subscribe(({ dsl }) => {
      lastDslRef.current = dsl
      onDslChangeRef.current?.(dsl)
    })

    setActive({ builder, connector })

    return () => {
      unsubscribe()
      VBI.resources.chart.unregister(builder.getUUID())
      builder.undoManager.destroy()
      builder.doc.destroy()
      void connector.dispose()
    }
    // Intentionally rebuild connector/builder only when dataset rows or columns change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns])

  const resolvedHeight = height ?? minChartHeight

  if (rows.length === 0) {
    return (
      <div
        className={cn(
          'rounded-xl border border-border/50 bg-card p-6 text-center text-xs text-muted-foreground',
          className
        )}
        data-testid="vbi-visual-explorer"
      >
        <span className="font-sans">No result rows available to explore.</span>
      </div>
    )
  }

  return (
    <div
      className={cn('w-full min-h-0 overflow-hidden', className)}
      style={{ height: resolvedHeight }}
      aria-label={title}
      data-testid="vbi-visual-explorer"
      data-vbi-theme={resolvedTheme}
    >
      {active && (
        <ChartEditor
          key={active.connector.connectorId}
          builder={active.builder}
          theme={resolvedTheme}
          themeToken={DATA_PEEK_VBI_THEME_TOKENS[resolvedTheme]}
          locale="en-US"
          mode={mode}
          defaultMode={defaultMode}
          onModeChange={onModeChange}
          border={!compact}
          hideLocale={hideLocale}
          hideTheme={hideTheme}
          className="h-full w-full"
        />
      )}
    </div>
  )
}
