import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { VSeed } from '@visactor/vseed'

vi.mock('@visactor/vbi-component/styles.css', () => ({}))
vi.mock('@/components/sql-editor', () => ({
  SQLEditor: () => null
}))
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
import {
  buildSavedVbiConfig,
  persistWidgetVbiConfig,
  runScopedExplorerMutation
} from '../../dashboard/widget-chart'
import { reconcileChartWidgetConfig } from '../../dashboard/edit-widget-dialog'
import { applyColumnMasksToFields, applyColumnMasksToRows } from '../../query-editor/query-results'
import { createResultRowsConnector } from '../vbi-connector'
import { VBI } from '@visactor/vbi'
import { MASKED_PLACEHOLDER } from '@/lib/export'
import { useDashboardStore } from '@/stores/dashboard-store'
import type { ChartWidgetConfig, Widget } from '@shared/index'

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
    expect(explorerHtml).toContain('aria-label="Revenue Query"')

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

  it('propagates dashboard widget save and reset failures through updateWidget -> persistWidgetVbiConfig', async () => {
    const baseChartConfig: ChartWidgetConfig = {
      widgetType: 'chart',
      chartType: 'bar',
      xKey: 'quarter',
      yKeys: ['revenue'],
      showLegend: true,
      showGrid: true
    }
    const baseWidget: Widget = {
      id: 'w-1',
      name: 'Revenue by Quarter',
      dataSource: {
        type: 'inline',
        sql: 'SELECT quarter, revenue FROM sales',
        connectionId: 'c-1'
      },
      config: baseChartConfig,
      layout: { x: 0, y: 0, w: 6, h: 4 },
      createdAt: 1,
      updatedAt: 1
    }

    const vbiPayload = buildSavedVbiConfig({
      connectorId: 'ephemeral-id',
      chartType: 'pivotTable',
      dimensions: [{ id: 'd1', field: 'quarter', alias: 'Quarter', encoding: 'row' }],
      measures: [{ id: 'm1', field: 'revenue', alias: 'Revenue', aggregate: { func: 'sum' } }],
      version: 0
    })

    // 1. Successful save attaches config.vbi cleanly
    const updateOk = vi.fn(
      async (_dashboardId: string, _widgetId: string, _updates: { config: ChartWidgetConfig }) => ({
        success: true
      })
    )
    await persistWidgetVbiConfig({
      widget: baseWidget,
      dashboardId: 'dash-1',
      vbi: vbiPayload,
      updateWidget: updateOk
    })
    expect(updateOk).toHaveBeenCalledWith('dash-1', 'w-1', {
      config: expect.objectContaining({ widgetType: 'chart', vbi: vbiPayload })
    })

    // 2. Successful reset strips config.vbi cleanly
    const savedWidget: Widget = {
      ...baseWidget,
      config: { ...baseChartConfig, vbi: vbiPayload }
    }
    const resetOk = vi.fn(
      async (_dashboardId: string, _widgetId: string, _updates: { config: ChartWidgetConfig }) => ({
        success: true
      })
    )
    await persistWidgetVbiConfig({
      widget: savedWidget,
      dashboardId: 'dash-1',
      vbi: undefined,
      updateWidget: resetOk
    })
    const resetArg = resetOk.mock.calls[0]?.[2]
    expect(resetArg?.config).not.toHaveProperty('vbi')

    // 3. Store IPC error ({ success: false, error }) rejects persistWidgetVbiConfig
    const prevWindow = (globalThis as { window?: unknown }).window
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      ;(globalThis as { window?: unknown }).window = {
        api: {
          dashboards: {
            updateWidget: vi.fn(async () => ({ success: false, error: 'Disk quota exceeded' }))
          }
        }
      }
      await expect(
        persistWidgetVbiConfig({
          widget: baseWidget,
          dashboardId: 'dash-1',
          vbi: vbiPayload,
          updateWidget: useDashboardStore.getState().updateWidget
        })
      ).rejects.toThrow('Disk quota exceeded')

      // 4. Thrown IPC exception also rejects persistWidgetVbiConfig
      ;(globalThis as { window?: unknown }).window = {
        api: {
          dashboards: {
            updateWidget: vi.fn(async () => {
              throw new Error('IPC channel closed')
            })
          }
        }
      }
      await expect(
        persistWidgetVbiConfig({
          widget: savedWidget,
          dashboardId: 'dash-1',
          vbi: undefined,
          updateWidget: useDashboardStore.getState().updateWidget
        })
      ).rejects.toThrow('IPC channel closed')
    } finally {
      consoleErrSpy.mockRestore()
      ;(globalThis as { window?: unknown }).window = prevWindow
    }
  })

  it('masks sensitive columns before passing rows to Visual Explorer while preserving unmasked measures', async () => {
    const rawRows = [
      { region: 'NA', email: 'alice@example.com', salary: 180000, revenue: 500 },
      { region: 'EU', email: 'bob@example.com', salary: 160000, revenue: 300 }
    ]
    const rawFields = [
      { name: 'region', dataType: 'text' },
      { name: 'email', dataType: 'text' },
      { name: 'salary', dataType: 'integer' },
      { name: 'revenue', dataType: 'numeric' }
    ]
    const maskedSet = new Set(['email', 'salary'])

    const maskedRows = applyColumnMasksToRows(rawRows, maskedSet)
    const maskedFields = applyColumnMasksToFields(rawFields, maskedSet)

    expect(maskedRows).toEqual([
      { region: 'NA', email: MASKED_PLACEHOLDER, salary: MASKED_PLACEHOLDER, revenue: 500 },
      { region: 'EU', email: MASKED_PLACEHOLDER, salary: MASKED_PLACEHOLDER, revenue: 300 }
    ])
    // Original rows must not be mutated
    expect(rawRows[0].email).toBe('alice@example.com')
    expect(maskedFields).toEqual([
      { name: 'region', dataType: 'text' },
      { name: 'email', dataType: 'text' },
      { name: 'salary', dataType: 'text' },
      { name: 'revenue', dataType: 'numeric' }
    ])

    const handle = createResultRowsConnector(maskedRows, { columns: maskedFields })
    try {
      const connector = await VBI.connectors.get(handle.connectorId)
      const result = await connector.query({
        schema: handle.getSchema(),
        queryDSL: {
          select: [
            { field: 'email', alias: 'email' },
            { field: 'revenue', alias: 'total_rev', aggr: { func: 'sum' } }
          ],
          groupBy: ['email']
        }
      })
      expect(result.dataset).toEqual([{ email: MASKED_PLACEHOLDER, total_rev: 800 }])
      expect(JSON.stringify(result.dataset)).not.toContain('alice@example.com')
      expect(JSON.stringify(result.dataset)).not.toContain('bob@example.com')
    } finally {
      await handle.dispose()
    }
  })

  it('reconciles saved VBI settings in EditWidgetDialog on name-only vs data-source/axis/chartType edits', () => {
    const savedVbi = buildSavedVbiConfig({
      connectorId: 'ephemeral',
      chartType: 'pivotTable',
      dimensions: [{ id: 'd1', field: 'quarter', alias: 'Quarter', encoding: 'row' }],
      measures: [{ id: 'm1', field: 'revenue', alias: 'Revenue', aggregate: { func: 'sum' } }],
      version: 0
    })
    const existingWidget: Widget = {
      id: 'w-2',
      name: 'Quarterly Revenue',
      dataSource: {
        type: 'inline',
        sql: 'SELECT quarter, revenue FROM sales',
        connectionId: 'conn-1'
      },
      config: {
        widgetType: 'chart',
        chartType: 'bar',
        xKey: 'quarter',
        yKeys: ['revenue'],
        showLegend: true,
        showGrid: true,
        vbi: savedVbi
      },
      layout: { x: 0, y: 0, w: 6, h: 4 },
      createdAt: 1,
      updatedAt: 1
    }

    // 1. Name-only edit preserves saved VBI config
    const nameOnly = reconcileChartWidgetConfig({
      existingWidget,
      nextDataSource: { ...existingWidget.dataSource },
      nextChartType: 'bar',
      nextXKey: 'quarter',
      nextYKeys: ['revenue'],
      keepCustomVisual: true
    })
    expect(nameOnly.vbi).toEqual(savedVbi)

    // 2. Changing SQL clears saved VBI so stale columns aren't retained
    const sqlChanged = reconcileChartWidgetConfig({
      existingWidget,
      nextDataSource: {
        type: 'inline',
        sql: 'SELECT region, profit FROM margins',
        connectionId: 'conn-1'
      },
      nextChartType: 'bar',
      nextXKey: 'quarter',
      nextYKeys: ['revenue'],
      keepCustomVisual: true
    })
    expect(sqlChanged.vbi).toBeUndefined()

    // 3. Changing chartType or axes clears saved VBI
    const axesChanged = reconcileChartWidgetConfig({
      existingWidget,
      nextDataSource: { ...existingWidget.dataSource },
      nextChartType: 'line',
      nextXKey: 'region',
      nextYKeys: ['profit'],
      keepCustomVisual: true
    })
    expect(axesChanged.vbi).toBeUndefined()
    expect(axesChanged.chartType).toBe('line')
    expect(axesChanged.xKey).toBe('region')
    expect(axesChanged.yKeys).toEqual(['profit'])

    // 4. Explicit reset clears saved VBI even when inputs are unchanged
    const explicitReset = reconcileChartWidgetConfig({
      existingWidget,
      nextDataSource: { ...existingWidget.dataSource },
      nextChartType: 'bar',
      nextXKey: 'quarter',
      nextYKeys: ['revenue'],
      keepCustomVisual: false
    })
    expect(explicitReset.vbi).toBeUndefined()
  })

  it('scopes save and reset completions to their initiating explorer dialog session', async () => {
    let session = 1
    let resolveSave!: () => void
    const onStart = vi.fn()
    const onSuccess = vi.fn()
    const onError = vi.fn()
    const onFinally = vi.fn()

    // 1. Start save in session 1, close & reopen explorer (session -> 2) before save finishes
    const staleSavePromise = runScopedExplorerMutation({
      getCurrentSession: () => session,
      execute: () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
      onStart,
      onSuccess,
      onError,
      onFinally,
      fallbackErrorMessage: 'save failed'
    })
    expect(onStart).toHaveBeenCalledTimes(1)

    session = 2
    resolveSave()
    expect(await staleSavePromise).toBe(false)
    // Must NOT close session 2, clear its draft, or touch its saving state
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(onFinally).not.toHaveBeenCalled()

    // 2. Stale reset rejection also must not stamp an error onto session 3
    let rejectReset!: (err: Error) => void
    const staleResetPromise = runScopedExplorerMutation({
      getCurrentSession: () => session,
      execute: () =>
        new Promise<void>((_resolve, reject) => {
          rejectReset = reject
        }),
      onStart,
      onSuccess,
      onError,
      onFinally,
      fallbackErrorMessage: 'reset failed'
    })
    session = 3
    rejectReset(new Error('network blip'))
    expect(await staleResetPromise).toBe(false)
    expect(onError).not.toHaveBeenCalled()

    // 3. Current-session completion applies state normally
    const currentSuccess = await runScopedExplorerMutation({
      getCurrentSession: () => session,
      execute: async () => {},
      onStart,
      onSuccess,
      onError,
      onFinally,
      fallbackErrorMessage: 'save failed'
    })
    expect(currentSuccess).toBe(true)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onFinally).toHaveBeenCalledTimes(1)
  })
})
