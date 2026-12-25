import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { VSeed } from '@visactor/vseed'

vi.mock('@visactor/vbi-component/styles.css', () => ({}))
vi.mock('@visactor/vbi-component/chart-editor', () => ({
  ChartEditor: (props: Record<string, unknown>) =>
    React.createElement('div', {
      'data-testid': 'mock-vbi-chart-editor',
      'data-theme': String(props.theme ?? '')
    })
}))

import {
  VbiChartRenderer,
  mountVbiVisualization,
  syncVbiChartMount,
  triggerPngDownload,
  type VbiMountedTable,
  type VbiMountedVChart
} from '../vbi-chart-renderer'
import {
  DATA_PEEK_VBI_THEME_TOKENS,
  VbiVisualExplorer,
  isDslCompatibleWithSchema,
  resolveExplorerInitialDsl
} from '../vbi-visual-explorer'
import { validateInlineVbiDsl } from '../vbi-inline-chart'
import { buildSavedVbiConfig } from '../../dashboard/widget-chart'

const COLUMN_VSEED: VSeed = {
  chartType: 'column',
  dataset: [
    { quarter: 'Q1', revenue: 1200 },
    { quarter: 'Q2', revenue: 1500 }
  ],
  dimensions: [{ id: 'quarter', alias: 'Quarter' }],
  measures: [{ id: 'revenue', alias: 'Revenue' }]
}

const PIVOT_VSEED: VSeed = {
  chartType: 'pivotTable',
  dataset: [
    { region: 'NA', category: 'DB', revenue: 1200 },
    { region: 'EU', category: 'BI', revenue: 900 }
  ],
  dimensions: [
    { id: 'region', alias: 'Region', encoding: 'row' },
    { id: 'category', alias: 'Category', encoding: 'column' }
  ],
  measures: [{ id: 'revenue', alias: 'Revenue' }]
}

const TABLE_VSEED: VSeed = {
  chartType: 'table',
  dataset: [{ region: 'NA', revenue: 1200 }],
  dimensions: [{ id: 'region', alias: 'Region' }],
  measures: [{ id: 'revenue', alias: 'Revenue' }]
}

describe('VbiChartRenderer mount lifecycle & cleanup', () => {
  it('mounts VChart, handles ResizeObserver + async PNG export, and calls release() on dispose', async () => {
    const renderSync = vi.fn()
    const resize = vi.fn()
    const release = vi.fn()
    const getDataURL = vi.fn(() => Promise.resolve('data:image/png;base64,vchart-mock'))
    const observe = vi.fn()
    const disconnect = vi.fn()
    const observerState: { cb: ResizeObserverCallback | null } = { cb: null }

    const fakeContainer = {} as HTMLElement
    const handle = mountVbiVisualization(fakeContainer, COLUMN_VSEED, 'dark', {
      createVChart: (): VbiMountedVChart => ({
        renderSync,
        resize,
        getDataURL,
        release
      }),
      createResizeObserver: (cb) => {
        observerState.cb = cb
        return { observe, disconnect }
      }
    })

    expect(handle).not.toBeNull()
    expect(handle?.kind).toBe('vchart')
    expect(renderSync).toHaveBeenCalledTimes(1)
    expect(observe).toHaveBeenCalledWith(fakeContainer)
    await expect(handle?.exportPng()).resolves.toBe('data:image/png;base64,vchart-mock')

    // Verify downloadPng awaits async getDataURL() and assigns a real string to anchor.href
    const mockAnchor = { href: '', download: '', click: vi.fn() }
    const mockDoc = {
      createElement: vi.fn(() => mockAnchor as unknown as HTMLAnchorElement)
    } as unknown as Pick<Document, 'createElement'>
    await expect(
      triggerPngDownload(() => handle!.exportPng(), 'revenue.png', mockDoc)
    ).resolves.toBe(true)
    expect(mockAnchor.href).toBe('data:image/png;base64,vchart-mock')
    expect(mockAnchor.download).toBe('revenue.png')
    expect(mockAnchor.click).toHaveBeenCalledTimes(1)

    // Trigger resize observer callback
    observerState.cb?.(
      [{ contentRect: { width: 640, height: 360 } } as ResizeObserverEntry],
      {} as ResizeObserver
    )
    expect(resize).toHaveBeenCalledWith(640, 360)

    // Dispose cleans up observer + chart instance deterministically
    handle?.dispose()
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    await expect(handle?.exportPng()).resolves.toBeNull()

    // Idempotent second dispose does not double-release
    handle?.dispose()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('catches rejected async VChart.getDataURL() and skips anchor click in downloadPng', async () => {
    const fakeContainer = {} as HTMLElement
    const handle = mountVbiVisualization(fakeContainer, COLUMN_VSEED, 'dark', {
      createVChart: (): VbiMountedVChart => ({
        renderSync: vi.fn(),
        resize: vi.fn(),
        getDataURL: vi.fn(() => Promise.reject(new Error('canvas tainted'))),
        release: vi.fn()
      })
    })

    await expect(handle?.exportPng()).resolves.toBeNull()

    const mockAnchor = { href: '', download: '', click: vi.fn() }
    const mockDoc = {
      createElement: vi.fn(() => mockAnchor as unknown as HTMLAnchorElement)
    } as unknown as Pick<Document, 'createElement'>
    await expect(
      triggerPngDownload(() => handle!.exportPng(), 'broken.png', mockDoc)
    ).resolves.toBe(false)
    expect(mockAnchor.click).not.toHaveBeenCalled()

    handle?.dispose()
  })

  it('clears stale renderError when vseed transitions to null', () => {
    const setRenderError = vi.fn()
    const onRenderError = vi.fn()
    const fakeContainer = {} as HTMLElement

    // 1. Mounting fails -> renderError is set
    const failedHandle = syncVbiChartMount({
      container: fakeContainer,
      vseed: COLUMN_VSEED,
      resolvedTheme: 'dark',
      setRenderError,
      onRenderError,
      factories: {
        createVChart: (): VbiMountedVChart => ({
          renderSync: () => {
            throw new Error('webgl context lost')
          },
          resize: vi.fn(),
          getDataURL: vi.fn(() => Promise.resolve('')),
          release: vi.fn()
        })
      }
    })
    expect(failedHandle).toBeNull()
    expect(setRenderError).toHaveBeenLastCalledWith('webgl context lost')
    expect(onRenderError).toHaveBeenCalledTimes(1)

    // 2. Visualization cleared (vseed = null) -> renderError must be cleared
    const clearedHandle = syncVbiChartMount({
      container: fakeContainer,
      vseed: null,
      resolvedTheme: 'dark',
      setRenderError,
      onRenderError
    })
    expect(clearedHandle).toBeNull()
    expect(setRenderError).toHaveBeenLastCalledWith(null)
  })

  it('mounts PivotTable and ListTable via VTable factories and releases on dispose', async () => {
    const pivotResize = vi.fn()
    const pivotRelease = vi.fn()
    const tableRelease = vi.fn()
    const fakeCanvas = { toDataURL: vi.fn(() => 'data:image/png;base64,vtable-mock') }
    const fakeContainer = {
      querySelector: vi.fn(() => fakeCanvas)
    } as unknown as HTMLElement

    const pivotHandle = mountVbiVisualization(fakeContainer, PIVOT_VSEED, 'light', {
      createPivotTable: (): VbiMountedTable => ({
        resize: pivotResize,
        release: pivotRelease
      })
    })
    expect(pivotHandle?.kind).toBe('pivotTable')
    await expect(pivotHandle?.exportPng()).resolves.toBe('data:image/png;base64,vtable-mock')
    pivotHandle?.dispose()
    expect(pivotRelease).toHaveBeenCalledTimes(1)

    const tableHandle = mountVbiVisualization(fakeContainer, TABLE_VSEED, 'dark', {
      createListTable: (): VbiMountedTable => ({
        resize: vi.fn(),
        release: tableRelease
      })
    })
    expect(tableHandle?.kind).toBe('table')
    tableHandle?.dispose()
    expect(tableRelease).toHaveBeenCalledTimes(1)
  })

  it('renders VbiChartRenderer states and VbiVisualExplorer cleanly without DOM errors', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(VbiChartRenderer, {
        vseed: null,
        themeOverride: 'dark',
        emptyMessage: 'Select fields to explore'
      })
    )
    expect(emptyHtml).toContain('Select fields to explore')
    expect(emptyHtml).toContain('data-vbi-theme="dark"')

    const errorHtml = renderToStaticMarkup(
      React.createElement(VbiChartRenderer, {
        vseed: null,
        error: 'Invalid filter expression',
        themeOverride: 'light'
      })
    )
    expect(errorHtml).toContain('Invalid filter expression')
    expect(errorHtml).toContain('data-vbi-theme="light"')

    const explorerHtml = renderToStaticMarkup(
      React.createElement(VbiVisualExplorer, {
        rows: [{ quarter: 'Q1', revenue: 1200 }],
        initialXKey: 'quarter',
        initialYKeys: ['revenue'],
        title: 'Revenue Query',
        themeOverride: 'dark'
      })
    )
    expect(explorerHtml).toContain('vbi-visual-explorer')
    expect(explorerHtml).toContain('data-vbi-theme="dark"')

    // Verify host theme tokens align with Data-Peek OKLCH hue 250 accent
    expect(DATA_PEEK_VBI_THEME_TOKENS.dark.colorPrimary).toContain('250')
    expect(DATA_PEEK_VBI_THEME_TOKENS.light.colorPrimary).toContain('250')
  })

  it('releases VChart instance when renderSync() throws', () => {
    const release = vi.fn()
    const fakeContainer = {} as HTMLElement

    expect(() =>
      mountVbiVisualization(fakeContainer, COLUMN_VSEED, 'dark', {
        createVChart: (): VbiMountedVChart => ({
          renderSync: () => {
            throw new Error('canvas context lost')
          },
          resize: vi.fn(),
          getDataURL: vi.fn(() => Promise.resolve('')),
          release
        })
      })
    ).toThrow('canvas context lost')

    expect(release).toHaveBeenCalledTimes(1)
  })

  it('detects stale DSL fields, initializes Explore from saved widget DSL, and validates inline DSL safely', () => {
    const ordersSchema = [
      { name: 'quarter', type: 'string' as const },
      { name: 'region', type: 'string' as const },
      { name: 'revenue', type: 'number' as const }
    ]
    const telemetrySchema = [
      { name: 'day', type: 'date' as const },
      { name: 'requests', type: 'number' as const }
    ]

    const savedFilteredPivotDsl = {
      chartType: 'pivotTable',
      dimensions: [{ id: 'd1', field: 'quarter', alias: 'Quarter', encoding: 'row' as const }],
      measures: [
        {
          id: 'm1',
          field: 'revenue',
          alias: 'Revenue',
          aggregate: { func: 'sum' as const },
          encoding: 'detail' as const
        }
      ],
      whereFilter: {
        id: 'root',
        op: 'and' as const,
        conditions: [
          {
            id: 'grp-1',
            op: 'or' as const,
            conditions: [{ id: 'f1', field: 'region', op: '=', value: 'NA' }]
          }
        ]
      },
      theme: 'dark' as const,
      locale: 'en-US' as const,
      version: 0
    }

    expect(isDslCompatibleWithSchema(savedFilteredPivotDsl, ordersSchema)).toBe(true)
    expect(isDslCompatibleWithSchema(savedFilteredPivotDsl, telemetrySchema)).toBe(false)
    expect(
      isDslCompatibleWithSchema(savedFilteredPivotDsl, [
        { name: 'quarter', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])
    ).toBe(false)

    // resolveExplorerInitialDsl preserves saved filtered pivotTable DSL when compatible
    const fallbackDsl = {
      connectorId: 'conn-new',
      chartType: 'column',
      dimensions: [{ id: 'dim-1', field: 'quarter', alias: 'quarter', encoding: 'xAxis' as const }],
      measures: [
        {
          id: 'mea-1',
          field: 'revenue',
          alias: 'revenue',
          aggregate: { func: 'sum' as const },
          encoding: 'yAxis' as const
        }
      ],
      theme: 'dark' as const,
      locale: 'en-US' as const,
      version: 0
    }
    const resolvedValid = resolveExplorerInitialDsl(
      savedFilteredPivotDsl,
      'conn-new',
      ordersSchema,
      fallbackDsl
    )
    expect(resolvedValid.chartType).toBe('pivotTable')
    expect(resolvedValid.connectorId).toBe('conn-new')
    expect(resolvedValid.whereFilter).toEqual(savedFilteredPivotDsl.whereFilter)

    // Falls back cleanly when saved DSL is invalid or incompatible with current schema
    expect(
      resolveExplorerInitialDsl(savedFilteredPivotDsl, 'conn-new', telemetrySchema, fallbackDsl)
    ).toEqual(fallbackDsl)
    expect(
      resolveExplorerInitialDsl(
        { chartType: 'pivotTable', version: 'bad' },
        'conn-new',
        ordersSchema,
        fallbackDsl
      )
    ).toEqual(fallbackDsl)

    // Invalid persisted inline DSL is rejected cleanly instead of crashing React
    const invalidResult = validateInlineVbiDsl({ chartType: 'column', version: 'bad' }, 'conn-1')
    expect(invalidResult.ok).toBe(false)

    const validResult = validateInlineVbiDsl(savedFilteredPivotDsl, 'conn-1')
    expect(validResult.ok).toBe(true)

    // buildSavedVbiConfig strips ephemeral connectorId, keeps chartType, and round-trips cleanly
    const savedWidgetVbi = buildSavedVbiConfig({
      ...savedFilteredPivotDsl,
      connectorId: 'data-peek-vbi-ephemeral-123'
    })
    expect(savedWidgetVbi.chartType).toBe('pivotTable')
    expect(savedWidgetVbi.dsl).not.toHaveProperty('connectorId')
    expect(validateInlineVbiDsl(savedWidgetVbi.dsl!, 'conn-reloaded').ok).toBe(true)
    const reloaded = resolveExplorerInitialDsl(
      savedWidgetVbi.dsl,
      'conn-reloaded',
      ordersSchema,
      fallbackDsl
    )
    expect(reloaded.chartType).toBe('pivotTable')
    expect(reloaded.whereFilter).toEqual(savedFilteredPivotDsl.whereFilter)
  })
})
