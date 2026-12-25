import * as React from 'react'
import VChart, { type ISpec } from '@visactor/vchart'
import {
  ListTable,
  PivotChart,
  PivotTable,
  register,
  type ListTableConstructorOptions,
  type PivotChartConstructorOptions,
  type PivotTableConstructorOptions
} from '@visactor/vtable'
import {
  Builder as VSeedBuilder,
  ColorIdEncoding,
  isPivotChart,
  isPivotTable,
  isTable,
  isVChart,
  registerAll,
  type VSeed
} from '@visactor/vseed'
import { cn } from '@data-peek/ui'
import { SpinnerIcon, WarningIcon } from '@/components/icons'
import { useTheme } from '@/components/theme-provider'

let vseedRegistered = false

export function ensureVSeedRegistered(): void {
  if (vseedRegistered) return
  registerAll()
  register.chartModule('vchart', VChart)
  vseedRegistered = true
}

export interface VbiChartRendererHandle {
  exportPng: () => Promise<string | null>
  downloadPng: (filename?: string) => Promise<boolean>
}

export interface VbiChartRendererProps {
  vseed: VSeed | null
  loading?: boolean
  error?: string | null
  emptyMessage?: string
  themeOverride?: 'light' | 'dark'
  minHeight?: number
  className?: string
  onRenderError?: (error: Error) => void
}

export interface VbiMountedVChart {
  renderSync: () => void
  resize: (width: number, height: number) => void
  getDataURL: () => Promise<string> | string
  release: () => void
}

export interface VbiMountedTable {
  resize: () => void
  release: () => void
  on?: (event: string, listener: (...args: never[]) => void) => void
  updateFilterRules?: (rules: unknown[]) => void
}

export interface VbiMountFactories {
  createVChart?: (spec: ISpec, dom: HTMLElement) => VbiMountedVChart
  createListTable?: (dom: HTMLElement, spec: ListTableConstructorOptions) => VbiMountedTable
  createPivotTable?: (dom: HTMLElement, spec: PivotTableConstructorOptions) => VbiMountedTable
  createPivotChart?: (dom: HTMLElement, spec: PivotChartConstructorOptions) => VbiMountedTable
  createResizeObserver?: (
    callback: ResizeObserverCallback
  ) => Pick<ResizeObserver, 'observe' | 'disconnect'>
}

export interface VbiMountedHandle {
  kind: 'vchart' | 'table' | 'pivotTable' | 'pivotChart'
  exportPng: () => Promise<string | null>
  dispose: () => void
}

/**
 * Imperatively mounts a VSeed spec into a container DOM element using VChart or VTable,
 * wires ResizeObserver updates, and returns a deterministic `dispose()` handle calling `release()`.
 */
export function mountVbiVisualization(
  container: HTMLElement,
  vseed: VSeed,
  resolvedTheme: 'light' | 'dark',
  factories: VbiMountFactories = {}
): VbiMountedHandle | null {
  ensureVSeedRegistered()

  const themedVSeed = {
    ...vseed,
    theme: resolvedTheme
  } as VSeed

  const builder = VSeedBuilder.from(themedVSeed)
  const spec = builder.build()

  let kind: VbiMountedHandle['kind'] | null = null
  let vchartInstance: VbiMountedVChart | null = null
  let tableInstance: VbiMountedTable | null = null

  if (isPivotChart(themedVSeed)) {
    kind = 'pivotChart'
    tableInstance = factories.createPivotChart
      ? factories.createPivotChart(container, spec as PivotChartConstructorOptions)
      : (new PivotChart(
          container,
          spec as PivotChartConstructorOptions
        ) as unknown as VbiMountedTable)

    tableInstance.on?.('legend_item_click', ((args: { value: string[] | number[] }) => {
      tableInstance?.updateFilterRules?.([
        {
          filterKey: ColorIdEncoding,
          filteredValues: args.value
        }
      ])
    }) as (...args: never[]) => void)

    tableInstance.on?.('legend_change', ((args: { value: [number, number] }) => {
      const [minValue, maxValue] = args.value
      tableInstance?.updateFilterRules?.([
        {
          filterFunc: (record: Record<string, number>) => {
            const value = record[record[ColorIdEncoding]]
            return value >= minValue && value <= maxValue
          }
        }
      ])
    }) as (...args: never[]) => void)
  } else if (isVChart(themedVSeed)) {
    kind = 'vchart'
    vchartInstance = factories.createVChart
      ? factories.createVChart(spec as ISpec, container)
      : (new VChart(spec as ISpec, { dom: container }) as unknown as VbiMountedVChart)
    try {
      vchartInstance.renderSync()
    } catch (err) {
      try {
        vchartInstance.release()
      } catch {
        // Ignore teardown errors after renderSync failure
      }
      throw err
    }
  } else if (isTable(themedVSeed)) {
    kind = 'table'
    tableInstance = factories.createListTable
      ? factories.createListTable(container, spec as ListTableConstructorOptions)
      : (new ListTable(
          container,
          spec as ListTableConstructorOptions
        ) as unknown as VbiMountedTable)
  } else if (isPivotTable(themedVSeed)) {
    kind = 'pivotTable'
    tableInstance = factories.createPivotTable
      ? factories.createPivotTable(container, spec as PivotTableConstructorOptions)
      : (new PivotTable(
          container,
          spec as PivotTableConstructorOptions
        ) as unknown as VbiMountedTable)
  }

  if (!kind) return null

  let resizeFrame = 0
  let disposed = false
  let resizeObserver: Pick<ResizeObserver, 'observe' | 'disconnect'> | null = null

  const scheduleResize = (width: number, height: number) => {
    const run = () => {
      if (disposed) return
      try {
        if (vchartInstance) {
          vchartInstance.resize(width, height)
        } else if (tableInstance) {
          tableInstance.resize()
        }
      } catch {
        // Ignore resize errors during teardown
      }
    }

    if (typeof requestAnimationFrame === 'function') {
      if (resizeFrame && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(resizeFrame)
      }
      resizeFrame = requestAnimationFrame(run)
    } else {
      run()
    }
  }

  const observerFactory =
    factories.createResizeObserver ??
    (typeof ResizeObserver !== 'undefined'
      ? (cb: ResizeObserverCallback) => new ResizeObserver(cb)
      : null)

  if (observerFactory) {
    resizeObserver = observerFactory((entries) => {
      const entry = entries[0]
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width <= 0 || height <= 0) return
      scheduleResize(width, height)
    })
    resizeObserver.observe(container)
  }

  return {
    kind,
    exportPng: async () => {
      if (disposed) return null
      try {
        if (vchartInstance) {
          const url = await vchartInstance.getDataURL()
          return typeof url === 'string' && url.length > 0 ? url : null
        }
        const canvas = container.querySelector?.('canvas')
        if (canvas) {
          const url = canvas.toDataURL('image/png')
          return typeof url === 'string' && url.length > 0 ? url : null
        }
      } catch {
        return null
      }
      return null
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      if (resizeFrame && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(resizeFrame)
      }
      resizeObserver?.disconnect()
      try {
        vchartInstance?.release()
        tableInstance?.release()
      } catch {
        // Safe teardown if DOM detached early
      }
    }
  }
}

function useResolvedTheme(override?: 'light' | 'dark'): 'light' | 'dark' {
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

export async function triggerPngDownload(
  exportPng: () => Promise<string | null>,
  filename = 'data-peek-chart.png',
  doc: Pick<Document, 'createElement'> | undefined = typeof document !== 'undefined'
    ? document
    : undefined
): Promise<boolean> {
  const dataUrl = await exportPng()
  if (!dataUrl || !doc) return false
  const anchor = doc.createElement('a')
  anchor.href = dataUrl
  anchor.download = filename
  anchor.click()
  return true
}

export function syncVbiChartMount(options: {
  container: HTMLElement | null
  vseed: VSeed | null
  resolvedTheme: 'light' | 'dark'
  setRenderError: (error: string | null) => void
  onRenderError?: (error: Error) => void
  factories?: VbiMountFactories
}): VbiMountedHandle | null {
  const { container, vseed, resolvedTheme, setRenderError, onRenderError, factories } = options
  if (!container || !vseed) {
    setRenderError(null)
    return null
  }

  setRenderError(null)
  try {
    return mountVbiVisualization(container, vseed, resolvedTheme, factories)
  } catch (err) {
    const nextError = err instanceof Error ? err : new Error(String(err))
    setRenderError(nextError.message)
    onRenderError?.(nextError)
    return null
  }
}

/**
 * Pure Canvas renderer for Headless VBI `VSeed` specs supporting VChart (34+ chart types)
 * and VTable (`PivotTable`, `Table`, `PivotChart`). Handles dark/light theme sync,
 * ResizeObserver responsiveness, PNG export, and deterministic `release()` teardown.
 */
export const VbiChartRenderer = React.forwardRef<VbiChartRendererHandle, VbiChartRendererProps>(
  function VbiChartRenderer(
    {
      vseed,
      loading = false,
      error = null,
      emptyMessage = 'Add a dimension or measure to visualize',
      themeOverride,
      minHeight = 320,
      className,
      onRenderError
    },
    ref
  ) {
    const containerRef = React.useRef<HTMLDivElement | null>(null)
    const mountedRef = React.useRef<VbiMountedHandle | null>(null)
    const onRenderErrorRef = React.useRef(onRenderError)
    onRenderErrorRef.current = onRenderError
    const [renderError, setRenderError] = React.useState<string | null>(null)
    const resolvedTheme = useResolvedTheme(themeOverride)

    const exportPng = React.useCallback(async (): Promise<string | null> => {
      return (await mountedRef.current?.exportPng()) ?? null
    }, [])

    const downloadPng = React.useCallback(
      async (filename = 'data-peek-chart.png'): Promise<boolean> => {
        return triggerPngDownload(exportPng, filename)
      },
      [exportPng]
    )

    React.useImperativeHandle(
      ref,
      () => ({
        exportPng,
        downloadPng
      }),
      [exportPng, downloadPng]
    )

    React.useEffect(() => {
      const handle = syncVbiChartMount({
        container: containerRef.current,
        vseed,
        resolvedTheme,
        setRenderError,
        onRenderError: (err) => onRenderErrorRef.current?.(err)
      })
      mountedRef.current = handle

      return () => {
        handle?.dispose()
        mountedRef.current = null
      }
    }, [vseed, resolvedTheme])

    const displayError = error ?? renderError

    return (
      <div
        className={cn('relative w-full overflow-hidden rounded-md bg-card', className)}
        style={{ minHeight }}
        data-testid="vbi-chart-renderer"
        data-vbi-theme={resolvedTheme}
      >
        <div ref={containerRef} className="h-full w-full" style={{ minHeight }} />

        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-card/60">
            <div className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <SpinnerIcon className="size-3.5 animate-spin text-primary" />
              <span>Building visualization...</span>
            </div>
          </div>
        )}

        {!loading && displayError && (
          <div className="absolute inset-0 flex items-center justify-center bg-card/90 p-4">
            <div className="flex max-w-md items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              <span className="font-sans">{displayError}</span>
            </div>
          </div>
        )}

        {!loading && !displayError && !vseed && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-xs text-muted-foreground">
            <span className="font-sans">{emptyMessage}</span>
          </div>
        )}
      </div>
    )
  }
)
