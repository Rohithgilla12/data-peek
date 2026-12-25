import { VBI, type VBIConnector } from '@visactor/vbi'
import {
  VQuery,
  type DataType,
  type DatasetColumn,
  type RawDatasetSource,
  type TidyDatum,
  type VQueryDSL
} from '@visactor/vquery'

type QueryValue = string | number

export interface VbiColumnHint {
  name: string
  type?: string
}

export interface VbiResultRowsConnectorOptions {
  connectorId?: string
  columns?: VbiColumnHint[]
}

export interface VbiResultRowsConnectorHandle {
  connectorId: string
  getSchema: () => DatasetColumn[]
  updateRows: (rows: Record<string, unknown>[], columns?: VbiColumnHint[]) => void
  dispose: () => Promise<void>
}

const DATE_AGGREGATE_FUNCTIONS = new Set([
  'to_year',
  'to_quarter',
  'to_month',
  'to_week',
  'to_day',
  'to_hour',
  'to_minute',
  'to_second'
])

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

let connectorSequence = 0

function mapSqlTypeHint(sqlType?: string): DataType | null {
  if (!sqlType) return null
  const normalized = sqlType.toLowerCase().trim()

  if (
    /(^|\b)(int|int2|int4|int8|tinyint|smallint|mediumint|integer|bigint|uint|float|float4|float8|double|real|decimal|numeric|money|number|serial|bigserial)(\b|\(|$)/.test(
      normalized
    )
  ) {
    return 'number'
  }
  if (normalized.includes('timestamp')) return 'timestamp'
  if (normalized.includes('datetime')) return 'datetime'
  if (normalized === 'date' || normalized.startsWith('date(')) return 'date'
  if (
    /(char|text|clob|string|uuid|json|enum|citext|varchar|nvarchar|bool|boolean)/.test(normalized)
  ) {
    return 'string'
  }
  return null
}

function inferTypeFromValues(values: unknown[]): DataType {
  let seenNumber = false
  let seenDate = false
  let seenTimestamp = false

  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    if (typeof value === 'number' || typeof value === 'bigint') {
      seenNumber = true
      continue
    }
    if (value instanceof Date) {
      seenTimestamp = true
      continue
    }
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (ISO_DATETIME_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
        seenTimestamp = true
        continue
      }
      if (ISO_DATE_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
        seenDate = true
        continue
      }
      return 'string'
    }
    return 'string'
  }

  if (seenNumber && !seenDate && !seenTimestamp) return 'number'
  if (seenTimestamp) return 'timestamp'
  if (seenDate) return 'date'
  return 'string'
}

export function inferVbiSchema(
  rows: Record<string, unknown>[],
  columns?: VbiColumnHint[]
): DatasetColumn[] {
  const sampleRows = rows.slice(0, 25)
  const hintMap = new Map<string, string | undefined>()
  const columnOrder: string[] = []

  if (columns && columns.length > 0) {
    for (const col of columns) {
      if (!hintMap.has(col.name)) {
        hintMap.set(col.name, col.type)
        columnOrder.push(col.name)
      }
    }
  } else {
    for (const row of sampleRows) {
      for (const key of Object.keys(row)) {
        if (!hintMap.has(key)) {
          hintMap.set(key, undefined)
          columnOrder.push(key)
        }
      }
    }
  }

  return columnOrder.map((name) => {
    const hinted = mapSqlTypeHint(hintMap.get(name))
    if (hinted) {
      return { name, type: hinted }
    }
    const sampleValues = sampleRows.map((row) => row[name])
    return { name, type: inferTypeFromValues(sampleValues) }
  })
}

export function normalizeRowsForVQuery(
  rows: Record<string, unknown>[],
  schema: DatasetColumn[]
): TidyDatum[] {
  return rows.map((row) => {
    const normalized: TidyDatum = {}
    for (const col of schema) {
      const raw = row[col.name]
      if (raw === null || raw === undefined) {
        normalized[col.name] = null
        continue
      }

      if (col.type === 'number') {
        if (typeof raw === 'number') {
          normalized[col.name] = Number.isFinite(raw) ? raw : null
        } else if (typeof raw === 'bigint') {
          normalized[col.name] = Number(raw)
        } else {
          const parsed = Number(raw)
          normalized[col.name] = Number.isFinite(parsed) ? parsed : null
        }
        continue
      }

      if (raw instanceof Date) {
        normalized[col.name] = raw.toISOString()
      } else if (typeof raw === 'object') {
        try {
          normalized[col.name] = JSON.stringify(raw)
        } catch {
          normalized[col.name] = String(raw)
        }
      } else if (typeof raw === 'boolean') {
        normalized[col.name] = raw ? 'true' : 'false'
      } else {
        normalized[col.name] = String(raw)
      }
    }
    return normalized
  })
}

interface FieldSelection {
  alias: string
  field: string
}

function getFieldSelections(queryDSL: VQueryDSL<Record<string, QueryValue>>): {
  dimensionFields: FieldSelection[]
  measureFields: FieldSelection[]
} {
  const dimensionFields: FieldSelection[] = []
  const measureFields: FieldSelection[] = []

  for (const item of queryDSL.select ?? []) {
    if (typeof item === 'string') {
      dimensionFields.push({ alias: item, field: item })
      continue
    }
    if (!item || typeof item !== 'object') continue

    const field = item.field
    const alias = item.alias ?? field
    if (!field || !alias) continue

    if (item.aggr?.func && !DATE_AGGREGATE_FUNCTIONS.has(item.aggr.func)) {
      measureFields.push({ alias, field })
    } else {
      dimensionFields.push({ alias, field })
    }
  }

  return { dimensionFields, measureFields }
}

function normalizeMeasureOutput(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function normalizeQueryOutput(
  queryDSL: VQueryDSL<Record<string, QueryValue>>,
  dataset: TidyDatum[]
): TidyDatum[] {
  const { dimensionFields, measureFields } = getFieldSelections(queryDSL)
  if (dimensionFields.length === 0 && measureFields.length === 0) {
    return dataset
  }

  return dataset.map((row) => {
    const out: TidyDatum = {}
    for (const { alias, field } of measureFields) {
      const key = alias || field
      const numeric = normalizeMeasureOutput(row[key])
      if (numeric !== null) {
        out[key] = numeric
      }
    }
    for (const { alias, field } of dimensionFields) {
      const key = alias || field
      if (key in row) {
        out[key] = row[key]
      }
    }
    return out
  })
}

/**
 * Registers an in-memory VBI connector powered by `@visactor/vquery`'s `InMemoryQueryAdapter`
 * over any SQL, AI, or dashboard widget result rows. Zero database round-trips; callers
 * must call `dispose()` on unmount to unregister the connector and close VQuery.
 */
export function createResultRowsConnector(
  initialRows: Record<string, unknown>[],
  options: VbiResultRowsConnectorOptions = {}
): VbiResultRowsConnectorHandle {
  const connectorId =
    options.connectorId ??
    `data-peek-vbi-${++connectorSequence}-${Math.random().toString(36).slice(2, 8)}`
  const vquery = new VQuery({ enableIndexedDB: false })

  let currentColumns = options.columns
  let currentSchema = inferVbiSchema(initialRows, currentColumns)
  let currentRows = normalizeRowsForVQuery(initialRows, currentSchema)
  let dataVersion = 0
  let syncedVersion = -1
  let connectedDataset: Awaited<ReturnType<VQuery['connectDataset']>> | null = null
  let datasetSyncChain: Promise<void> = Promise.resolve()
  let disposed = false

  const ensureDataset = async (
    activeSchema: DatasetColumn[],
    signal?: AbortSignal
  ): Promise<Awaited<ReturnType<VQuery['connectDataset']>> | null> => {
    signal?.throwIfAborted()
    const targetVersion = dataVersion

    if (syncedVersion !== targetVersion || !connectedDataset) {
      const nextTask = datasetSyncChain
        .catch(() => {})
        .then(async () => {
          if (disposed || (syncedVersion === targetVersion && connectedDataset)) return
          if (await vquery.hasDataset(connectorId)) {
            await vquery.dropDataset(connectorId)
          }
          if (disposed) return
          await vquery.createDataset(connectorId, activeSchema, {
            rawDataset: currentRows,
            type: 'json'
          } as RawDatasetSource)
          if (disposed) return
          connectedDataset = await vquery.connectDataset(connectorId)
          syncedVersion = targetVersion
        })

      datasetSyncChain = nextTask
      await nextTask
    }

    signal?.throwIfAborted()
    return disposed ? null : connectedDataset
  }

  const connectorFactory = async (): Promise<VBIConnector> => ({
    discoverSchema: async () => currentSchema,
    query: async ({ queryDSL, schema, signal }) => {
      signal?.throwIfAborted()
      if (disposed || currentRows.length === 0) {
        return { dataset: [] }
      }

      const activeSchema = (schema.length > 0 ? schema : currentSchema) as DatasetColumn[]
      const dataset = await ensureDataset(activeSchema, signal)
      if (!dataset) {
        return { dataset: [] }
      }

      const typedDSL = queryDSL as VQueryDSL<Record<string, QueryValue>>
      const result = await dataset.query(typedDSL, { signal })

      return {
        dataset: normalizeQueryOutput(typedDSL, result.dataset as TidyDatum[])
      }
    }
  })

  VBI.connectors.register(connectorId, connectorFactory)

  return {
    connectorId,
    getSchema: () => currentSchema,
    updateRows: (nextRows, nextColumns) => {
      currentColumns = nextColumns ?? currentColumns
      currentSchema = inferVbiSchema(nextRows, currentColumns)
      currentRows = normalizeRowsForVQuery(nextRows, currentSchema)
      dataVersion += 1
    },
    dispose: async () => {
      if (disposed) return
      disposed = true
      connectedDataset = null
      VBI.connectors.unregister(connectorId)
      try {
        await datasetSyncChain.catch(() => {})
        await vquery.close()
      } catch {
        // VQuery may never have been initialized if no query ran before unmount
      }
    }
  }
}
