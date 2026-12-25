import * as React from 'react'
import { VBI, zVBIChartDSL, type VBIChartBuilder, type VBIChartDSLInput } from '@visactor/vbi'
import type { VSeed } from '@visactor/vseed'
import { buildInitialVbiChartDsl } from './vbi-chart-catalog'
import { VbiChartRenderer } from './vbi-chart-renderer'
import { createResultRowsConnector } from './vbi-connector'

export interface VbiInlineChartProps {
  rows: Record<string, unknown>[]
  xKey?: string
  yKeys?: string[]
  chartType?: string
  dsl?: Record<string, unknown>
  minHeight?: number
  className?: string
}

export function validateInlineVbiDsl(
  dsl: Record<string, unknown>,
  connectorId: string
): { ok: true; value: VBIChartDSLInput } | { ok: false; error: string } {
  const candidate = {
    ...dsl,
    connectorId
  }
  const parsed = zVBIChartDSL.safeParse(candidate)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]
    const path = firstIssue?.path?.join('.') || 'dsl'
    return {
      ok: false,
      error: `Invalid VBI chart config (${path}): ${firstIssue?.message ?? 'schema validation failed'}`
    }
  }
  return { ok: true, value: candidate as VBIChartDSLInput }
}

/**
 * Lightweight non-interactive VBI Canvas chart/PivotTable renderer for dashboard widgets
 * configured with extended VBI chart types or a persisted `VBIChartDSL`.
 */
export function VbiInlineChart({
  rows,
  xKey,
  yKeys,
  chartType,
  dsl,
  minHeight = 200,
  className
}: VbiInlineChartProps) {
  const [vseed, setVseed] = React.useState<VSeed | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (rows.length === 0) {
      setVseed(null)
      setLoading(false)
      setError(null)
      return
    }

    const controller = new AbortController()
    const connector = createResultRowsConnector(rows)
    const schema = connector.getSchema()

    let dslInput: VBIChartDSLInput
    if (dsl) {
      const validated = validateInlineVbiDsl(dsl, connector.connectorId)
      if (!validated.ok) {
        setError(validated.error)
        setVseed(null)
        setLoading(false)
        void connector.dispose()
        return
      }
      dslInput = validated.value
    } else {
      dslInput = buildInitialVbiChartDsl({
        connectorId: connector.connectorId,
        schema,
        xKey,
        yKeys,
        chartType
      })
    }

    let builder: VBIChartBuilder
    try {
      builder = VBI.chart.create(dslInput)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
      setVseed(null)
      setLoading(false)
      void connector.dispose()
      return
    }

    setLoading(true)
    setError(null)

    builder
      .buildVSeed({ signal: controller.signal })
      .then((nextVSeed) => {
        if (controller.signal.aborted) return
        setVseed(nextVSeed as VSeed)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : String(err))
        setVseed(null)
        setLoading(false)
      })

    return () => {
      controller.abort()
      builder.undoManager.destroy()
      builder.doc.destroy()
      void connector.dispose()
    }
  }, [rows, xKey, yKeys, chartType, dsl])

  return (
    <VbiChartRenderer
      vseed={vseed}
      loading={loading}
      error={error}
      minHeight={minHeight}
      className={className}
    />
  )
}
