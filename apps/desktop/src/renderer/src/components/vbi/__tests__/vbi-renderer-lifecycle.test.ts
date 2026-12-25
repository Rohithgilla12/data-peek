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
  type VbiMountedTable,
  type VbiMountedVChart
} from '../vbi-chart-renderer'
import {
  DATA_PEEK_VBI_THEME_TOKENS,
  VbiVisualExplorer,
  isDslCompatibleWithSchema
} from '../vbi-visual-explorer'
import { validateInlineVbiDsl } from '../vbi-inline-chart'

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
  it('mounts VChart, handles ResizeObserver + PNG export, and calls release() on dispose', () => {
    const renderSync = vi.fn()
    const resize = vi.fn()
    const release = vi.fn()
    const getDataURL = vi.fn(() => 'data:image/png;base64,vchart-mock')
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
    expect(handle?.exportPng()).toBe('data:image/png;base64,vchart-mock')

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
    expect(handle?.exportPng()).toBeNull()

    // Idempotent second dispose does not double-release
    handle?.dispose()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('mounts PivotTable and ListTable via VTable factories and releases on dispose', () => {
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
    expect(pivotHandle?.exportPng()).toBe('data:image/png;base64,vtable-mock')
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
          getDataURL: vi.fn(() => ''),
          release
        })
      })
    ).toThrow('canvas context lost')

    expect(release).toHaveBeenCalledTimes(1)
  })

  it('detects stale DSL fields when query schema changes and validates inline DSL safely', () => {
    const ordersSchema = [
      { name: 'quarter', type: 'string' as const },
      { name: 'region', type: 'string' as const },
      { name: 'revenue', type: 'number' as const }
    ]
    const telemetrySchema = [
      { name: 'day', type: 'date' as const },
      { name: 'requests', type: 'number' as const }
    ]

    const ordersDsl = {
      dimensions: [{ id: 'd1', field: 'quarter', alias: 'Quarter' }],
      measures: [
        { id: 'm1', field: 'revenue', alias: 'Revenue', aggregate: { func: 'sum' as const } }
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
      }
    }

    expect(isDslCompatibleWithSchema(ordersDsl, ordersSchema)).toBe(true)
    expect(isDslCompatibleWithSchema(ordersDsl, telemetrySchema)).toBe(false)
    // Stale nested filter field even when dim/mea match
    expect(
      isDslCompatibleWithSchema(ordersDsl, [
        { name: 'quarter', type: 'string' },
        { name: 'revenue', type: 'number' }
      ])
    ).toBe(false)

    // Invalid persisted inline DSL is rejected cleanly instead of crashing React
    const invalidResult = validateInlineVbiDsl({ chartType: 'column', version: 'bad' }, 'conn-1')
    expect(invalidResult.ok).toBe(false)

    const validResult = validateInlineVbiDsl(
      {
        chartType: 'pivotTable',
        dimensions: [{ id: 'd1', field: 'quarter', alias: 'Quarter', encoding: 'row' }],
        measures: [
          {
            id: 'm1',
            field: 'revenue',
            alias: 'Revenue',
            aggregate: { func: 'sum' },
            encoding: 'detail'
          }
        ],
        theme: 'dark',
        locale: 'en-US',
        version: 0
      },
      'conn-1'
    )
    expect(validResult.ok).toBe(true)
  })
})
