import { VBI, type VBIConnector } from '@visactor/vbi'
import {
  VQuery,
  convertDSLToMysql,
  type DataType,
  type DatasetColumn,
  type RawDatasetSource,
  type TidyDatum,
  type VQueryDSL
} from '@visactor/vquery'
import {
  isReadOnlySql,
  resolvePostgresType,
  type ConnectionConfig,
  type DatabaseType,
  type IpcResponse,
  type QueryField
} from '@shared/index'

type QueryValue = string | number

/**
 * Column metadata accepted by VBI connectors. Compatible with both Data-Peek's native
 * `QueryField` (`{ name, dataType, dataTypeID }`) and lightweight `{ name, type }` tuples
 * such as `AskResult.columns`.
 */
export interface VbiColumnHint {
  name: string
  type?: string
  dataType?: string
  dataTypeID?: number
}

export interface VbiResultRowsConnectorOptions {
  connectorId?: string
  columns?: readonly VbiColumnHint[]
}

export interface VbiResultRowsConnectorHandle {
  connectorId: string
  getSchema: () => DatasetColumn[]
  updateRows: (rows: Record<string, unknown>[], columns?: readonly VbiColumnHint[]) => void
  dispose: () => Promise<void>
}

export interface DataPeekQueryExecutorResult {
  rows: Record<string, unknown>[]
  fields?: QueryField[]
  rowCount?: number | null
  truncated?: boolean
  durationMs?: number
}

/** Row cap applied by Data-Peek's read-only IPC guard (`MCP_MAX_ROWS`). */
export const READ_ONLY_LIVE_MAX_ROWS = 500

/**
 * Thrown when a live database query response was truncated by Data-Peek's read-only row cap,
 * preventing VBI from computing misleading aggregates over a partial dataset.
 */
export class VbiTruncatedResultError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VbiTruncatedResultError'
  }
}

export type DataPeekQueryExecutor = (
  connection: ConnectionConfig,
  sql: string,
  executionId?: string
) => Promise<IpcResponse<DataPeekQueryExecutorResult>>

export type DataPeekQueryCanceller = (
  executionId: string
) => Promise<IpcResponse<{ cancelled: boolean }>>

export interface VbiDataPeekLiveConnectorOptions {
  /** Data-Peek connection configuration (reuses shared `ConnectionConfig` & `dbType`). */
  connection: ConnectionConfig
  /** Read-only base SQL query that defines the dataset to explore. */
  baseSql: string
  /** Optional explicit connector ID. */
  connectorId?: string
  /** Optional pre-discovered SQL field metadata (e.g. from `WidgetRunResult.fields`). */
  fields?: readonly VbiColumnHint[]
  /**
   * Execution strategy:
   * - `'auto'` (default): uses live SQL CTE pushdown via `@visactor/vquery` when the dialect is
   *   natively supported (`mysql`) with automatic fallback to cached Data-Peek base query +
   *   in-memory VQuery evaluation for other dialects or unsupported functions.
   * - `'sql'`: forces live SQL CTE pushdown (throws if dialect is unsupported or DB query fails).
   * - `'hybrid'`: executes `baseSql` once via Data-Peek's native query API (capturing authoritative
   *   `QueryField[]` metadata) and evaluates VBI queries interactively in memory until `invalidate()`.
   */
  strategy?: 'auto' | 'sql' | 'hybrid'
  /** Require `baseSql` to pass Data-Peek's `isReadOnlySql` guard (defaults to `true`). */
  readOnly?: boolean
  /** Custom query executor (defaults to `window.api.db.queryReadOnly` when `readOnly` is true). */
  executeQuery?: DataPeekQueryExecutor
  /** Custom query cancellation handler (defaults to `window.api.db.cancelQuery`). */
  cancelQuery?: DataPeekQueryCanceller
}

export interface VbiDataPeekLiveConnectorHandle {
  connectorId: string
  connectionId: string
  dbType: DatabaseType
  getSchema: () => DatasetColumn[]
  invalidate: () => void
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
// Accepts signed integers & decimals ('0', '42', '-100', '42.50', '0.25') while rejecting
// leading-zero codes ('00123', '02138') that are string identifiers.
const STRICT_NUMERIC_STRING_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const MAX_SAFE_INTEGER_DIGITS = 15

const NUMERIC_SQL_TYPE_RE =
  /^(?:int|int2|int4|int8|int16|int32|int64|int128|int256|uint8|uint16|uint32|uint64|uint128|uint256|tinyint|smallint|mediumint|integer|bigint|tiny|short|long|longlong|int24|float|float4|float8|float32|float64|bfloat16|double|double precision|real|decimal|decimal32|decimal64|decimal128|decimal256|newdecimal|numeric|money|smallmoney|number|oid|serial|smallserial|bigserial|year)$/

const STRING_SQL_TYPE_RE =
  /(?:char|text|clob|string|uuid|uniqueidentifier|json|xml|enum|set|citext|bool|boolean|bit|bytea|blob|binary|image|inet|cidr|macaddr|ipv4|ipv6|geometry|geography|hierarchyid|point|polygon|lseg|path|box|circle|name|sql_variant|interval|time(?:tz)?$)/

const LIVE_CTE_ALIAS = '__vbi_base__'

let connectorSequence = 0
let liveExecutionSequence = 0

/**
 * Unwraps ClickHouse `Nullable(...)` and `LowCardinality(...)` type wrappers.
 */
function unwrapSqlTypeWrappers(rawType: string): string {
  let type = rawType.trim()
  for (;;) {
    const match = /^(?:Nullable|LowCardinality)\((.*)\)$/i.exec(type)
    if (!match) break
    type = match[1].trim()
  }
  return type
}

/**
 * Maps a SQL column type name (and optional PostgreSQL OID) from any Data-Peek database
 * adapter (PostgreSQL, MySQL, SQLite, MSSQL, ClickHouse) to a VQuery `DataType`.
 */
export function mapSqlTypeToVbiDataType(sqlType?: string, dataTypeID?: number): DataType | null {
  let resolved = sqlType?.trim() ?? ''

  if (
    (!resolved ||
      resolved === 'unknown' ||
      resolved.startsWith('unknown(') ||
      resolved.startsWith('type_')) &&
    typeof dataTypeID === 'number'
  ) {
    const pgResolved = resolvePostgresType(dataTypeID)
    if (!pgResolved.startsWith('unknown(')) {
      resolved = pgResolved
    }
  }

  if (
    !resolved ||
    resolved === 'unknown' ||
    resolved.startsWith('unknown(') ||
    resolved.startsWith('type_')
  ) {
    return null
  }

  const unwrapped = unwrapSqlTypeWrappers(resolved).toLowerCase()

  // Arrays, ranges, and composite containers are never scalar numeric measures.
  if (
    unwrapped.endsWith('[]') ||
    unwrapped.startsWith('_') ||
    unwrapped.startsWith('array(') ||
    unwrapped.startsWith('map(') ||
    unwrapped.startsWith('tuple(') ||
    unwrapped.endsWith('range')
  ) {
    return 'string'
  }

  // Strip precision/scale suffixes like `numeric(10, 2)` and qualifiers like `unsigned`.
  const baseType = unwrapped
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(?:unsigned|signed|zerofill|varying)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (baseType === 'timestamp' || baseType === 'timestamptz' || baseType.startsWith('timestamp ')) {
    return 'timestamp'
  }
  if (
    baseType === 'datetime' ||
    baseType === 'datetime2' ||
    baseType === 'datetime64' ||
    baseType === 'smalldatetime' ||
    baseType === 'datetimeoffset'
  ) {
    return 'datetime'
  }
  if (baseType === 'date' || baseType === 'date32' || baseType === 'newdate') {
    return 'date'
  }
  if (NUMERIC_SQL_TYPE_RE.test(baseType)) {
    return 'number'
  }
  if (STRING_SQL_TYPE_RE.test(baseType)) {
    return 'string'
  }
  return null
}

/**
 * Converts Data-Peek `QueryField[]` metadata into `VbiColumnHint[]`.
 */
export function queryFieldsToColumnHints(
  fields?: readonly QueryField[]
): VbiColumnHint[] | undefined {
  if (!fields || fields.length === 0) return undefined
  return fields.map((field) => ({
    name: field.name,
    dataType: field.dataType,
    dataTypeID: field.dataTypeID
  }))
}

/**
 * Returns true when `trimmed` is a safe string-encoded SQL number (e.g. PostgreSQL `int8` /
 * `numeric` or MySQL `DECIMAL`) without matching leading-zero codes (`'00123'`) or unsafe
 * >15-digit integer IDs (e.g. Snowflake IDs).
 */
export function isSafeNumericString(trimmed: string): boolean {
  if (!STRICT_NUMERIC_STRING_RE.test(trimmed)) return false
  const unsigned = trimmed.startsWith('-') ? trimmed.slice(1) : trimmed
  const dotIndex = unsigned.indexOf('.')
  const integerDigits = dotIndex === -1 ? unsigned : unsigned.slice(0, dotIndex)
  if (integerDigits.length > MAX_SAFE_INTEGER_DIGITS) {
    return false
  }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) return false
  if (dotIndex === -1 && !Number.isSafeInteger(parsed)) {
    return false
  }
  return true
}

const STRICT_INTEGER_STRING_RE = /^-?(?:0|[1-9]\d*)$/

function isUnsafeIntegerValue(value: unknown): boolean {
  if (typeof value === 'bigint') {
    return value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (STRICT_INTEGER_STRING_RE.test(trimmed)) {
      return !isSafeNumericString(trimmed)
    }
  }
  return false
}

function hasUnsafeIntegerValue(rows: Record<string, unknown>[], columnName: string): boolean {
  for (const row of rows) {
    const value = row[columnName]
    if (value === null || value === undefined || value === '') continue
    if (isUnsafeIntegerValue(value)) {
      return true
    }
  }
  return false
}

function inferColumnTypeFromRows(rows: Record<string, unknown>[], columnName: string): DataType {
  let seenNumber = false
  let seenDate = false
  let seenTimestamp = false

  for (const row of rows) {
    const value = row[columnName]
    if (value === null || value === undefined || value === '') continue

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return 'string'
      seenNumber = true
      continue
    }
    if (typeof value === 'bigint') {
      if (isUnsafeIntegerValue(value)) return 'string'
      seenNumber = true
      continue
    }
    if (value instanceof Date) {
      seenTimestamp = true
      continue
    }
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed === '') continue

      if (ISO_DATETIME_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
        seenTimestamp = true
        continue
      }
      if (ISO_DATE_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
        seenDate = true
        continue
      }
      if (isSafeNumericString(trimmed)) {
        seenNumber = true
        continue
      }
      return 'string'
    }
    return 'string'
  }

  if (seenNumber && !seenDate && !seenTimestamp) return 'number'
  if (seenTimestamp && !seenNumber) return 'timestamp'
  if (seenDate && !seenNumber && !seenTimestamp) return 'date'
  return 'string'
}

export function inferVbiSchema(
  rows: Record<string, unknown>[],
  columns?: readonly VbiColumnHint[]
): DatasetColumn[] {
  const hintMap = new Map<string, VbiColumnHint | undefined>()
  const columnOrder: string[] = []

  if (columns && columns.length > 0) {
    for (const col of columns) {
      if (!hintMap.has(col.name)) {
        hintMap.set(col.name, col)
        columnOrder.push(col.name)
      }
    }
  }
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!hintMap.has(key)) {
        hintMap.set(key, undefined)
        columnOrder.push(key)
      }
    }
  }

  return columnOrder.map((name) => {
    const hint = hintMap.get(name)
    const hinted = mapSqlTypeToVbiDataType(hint?.dataType ?? hint?.type, hint?.dataTypeID)
    if (hinted) {
      // Preserve unsafe >53-bit integer identifiers (e.g. Postgres bigint Snowflake IDs)
      // as lossless strings rather than coercing them through IEEE-754 Number().
      if (hinted === 'number' && hasUnsafeIntegerValue(rows, name)) {
        return { name, type: 'string' }
      }
      return { name, type: hinted }
    }
    return { name, type: inferColumnTypeFromRows(rows, name) }
  })
}

function parseNumericCell(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  if (typeof raw === 'bigint') {
    const num = Number(raw)
    return Number.isFinite(num) ? num : null
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '') return null
    const direct = Number(trimmed)
    if (Number.isFinite(direct)) return direct
    // Support SQL `money` formatted strings like "$1,234.56" or "-$42.50"
    const currencyNormalized = trimmed.replace(/[$,\s]/g, '')
    if (currencyNormalized !== '' && currencyNormalized !== trimmed) {
      const parsedCurrency = Number(currencyNormalized)
      if (Number.isFinite(parsedCurrency)) return parsedCurrency
    }
    return null
  }
  return null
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
        normalized[col.name] = parseNumericCell(raw)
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

interface FieldSelections {
  hasWildcard: boolean
  dimensionKeys: Set<string>
  measureKeys: Set<string>
}

function collectFieldSelections(
  queryDSL: VQueryDSL<Record<string, QueryValue>>,
  out: FieldSelections
): void {
  const selectItems = queryDSL.select ?? []
  let localWildcard = false

  for (const item of selectItems) {
    if (item === '*') {
      localWildcard = true
      out.hasWildcard = true
      continue
    }
    if (typeof item === 'string') {
      out.dimensionKeys.add(item)
      continue
    }
    if (!item || typeof item !== 'object') continue

    // Calculation select items have `{ alias, expr }` without `field`
    const exprItem = item as {
      alias?: string
      expr?: unknown
      field?: string
      aggr?: { func?: string }
    }
    if (typeof exprItem.expr === 'string' && exprItem.alias) {
      out.measureKeys.add(exprItem.alias)
      continue
    }

    const field = exprItem.field
    const alias = exprItem.alias ?? field
    if (!field || !alias) continue

    if (exprItem.aggr?.func && !DATE_AGGREGATE_FUNCTIONS.has(exprItem.aggr.func)) {
      out.measureKeys.add(alias)
    } else {
      out.dimensionKeys.add(alias)
    }
  }

  // When a wrapping query selects `*` (e.g. VBI calculations wrapping a grouped subquery),
  // inherit measure & dimension keys from the inner `from` subquery so numeric measures stay numbers.
  if (localWildcard && queryDSL.from && typeof queryDSL.from === 'object') {
    collectFieldSelections(queryDSL.from as VQueryDSL<Record<string, QueryValue>>, out)
  }
}

function normalizeMeasureOutput(value: unknown): number | null {
  return parseNumericCell(value)
}

function normalizeQueryOutput(
  queryDSL: VQueryDSL<Record<string, QueryValue>>,
  dataset: TidyDatum[]
): TidyDatum[] {
  const selections: FieldSelections = {
    hasWildcard: false,
    dimensionKeys: new Set(),
    measureKeys: new Set()
  }
  collectFieldSelections(queryDSL, selections)

  if (
    !selections.hasWildcard &&
    selections.dimensionKeys.size === 0 &&
    selections.measureKeys.size === 0
  ) {
    return dataset
  }

  return dataset.map((row) => {
    if (selections.hasWildcard) {
      const out: TidyDatum = { ...row }
      for (const key of selections.measureKeys) {
        if (key in row) {
          const numeric = normalizeMeasureOutput(row[key])
          out[key] = numeric
        }
      }
      return out
    }

    const out: TidyDatum = {}
    for (const key of selections.measureKeys) {
      if (key in row) {
        const numeric = normalizeMeasureOutput(row[key])
        if (numeric !== null) {
          out[key] = numeric
        }
      }
    }
    for (const key of selections.dimensionKeys) {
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

function stripTrailingSemicolon(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '')
}

/**
 * Compiles a `VQueryDSL` against a read-only `baseSql` CTE for dialects natively supported by
 * `@visactor/vquery`'s SQL compiler (`mysql`). Returns `null` when the dialect should use the
 * hybrid driver-fetch + in-memory VQuery execution path.
 */
export function buildLivePushdownSql(
  baseSql: string,
  dbType: DatabaseType,
  queryDSL: VQueryDSL<Record<string, QueryValue>>,
  schema: DatasetColumn[]
): string | null {
  if (dbType !== 'mysql') return null
  const cleanBaseSql = stripTrailingSemicolon(baseSql)
  if (!cleanBaseSql) return null

  const compiledSql = convertDSLToMysql(queryDSL, LIVE_CTE_ALIAS, { columns: schema })
  return `WITH \`${LIVE_CTE_ALIAS}\` AS (\n${cleanBaseSql}\n)\n${compiledSql}`
}

function getDefaultExecutor(readOnly: boolean): DataPeekQueryExecutor {
  return async (connection, sql, executionId) => {
    const dbApi = typeof window !== 'undefined' ? window.api?.db : undefined
    if (!dbApi) {
      return { success: false, error: 'Data-Peek database API is unavailable' }
    }
    const response = readOnly
      ? await dbApi.queryReadOnly(connection, sql, executionId)
      : await dbApi.query(connection, sql, executionId)
    return response as IpcResponse<DataPeekQueryExecutorResult>
  }
}

function getDefaultCanceller(): DataPeekQueryCanceller | undefined {
  if (typeof window === 'undefined' || !window.api?.db?.cancelQuery) return undefined
  return (executionId) => window.api.db.cancelQuery(executionId)
}

/**
 * Registers an opt-in live VBI connector backed by Data-Peek's native IPC database query API
 * (`window.api.db.queryReadOnly` / `window.api.db.query`) and `ConnectionConfig`.
 *
 * - Captures authoritative SQL column metadata (`QueryField[]`) directly from Data-Peek's driver.
 * - Uses `@visactor/vquery` SQL CTE pushdown (`convertDSLToMysql`) on MySQL in `'auto'` / `'sql'`
 *   mode and seamlessly falls back to cached base-query execution + `InMemoryQueryAdapter` for
 *   PostgreSQL, SQLite, MSSQL, and ClickHouse without any Electron main/preload changes.
 * - Propagates `AbortSignal` cancellations to `window.api.db.cancelQuery`.
 */
export function createDataPeekLiveConnector(
  options: VbiDataPeekLiveConnectorOptions
): VbiDataPeekLiveConnectorHandle {
  const {
    connection,
    baseSql,
    strategy = 'auto',
    readOnly = true,
    executeQuery = getDefaultExecutor(readOnly),
    cancelQuery = getDefaultCanceller()
  } = options

  const cleanBaseSql = stripTrailingSemicolon(baseSql)
  if (!cleanBaseSql) {
    throw new Error('Base SQL query is required for Data-Peek live connector')
  }
  if (readOnly && !isReadOnlySql(cleanBaseSql)) {
    throw new Error('Refused: Data-Peek live VBI connector requires a single read-only SQL query')
  }

  const connectorId =
    options.connectorId ??
    `data-peek-live-${connection.id}-${++connectorSequence}-${Math.random().toString(36).slice(2, 8)}`

  let cachedSchema: DatasetColumn[] = options.fields ? inferVbiSchema([], options.fields) : []
  let cachedRowsHandle: VbiResultRowsConnectorHandle | null = null
  let baseFetchPromise: Promise<{
    rows: Record<string, unknown>[]
    schema: DatasetColumn[]
  }> | null = null
  let fetchGeneration = 0
  let disposed = false

  const runLiveSql = async (
    sql: string,
    signal?: AbortSignal,
    runOptions?: { allowTruncation?: boolean }
  ): Promise<DataPeekQueryExecutorResult> => {
    signal?.throwIfAborted()
    if (disposed) {
      throw new Error('Connector has been disposed')
    }

    const executionId = `vbi-live-${connectorId}-${++liveExecutionSequence}`
    const onAbort = () => {
      void cancelQuery?.(executionId)?.catch(() => {})
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const response = await executeQuery(connection, sql, executionId)
      signal?.throwIfAborted()
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Live VBI database query failed')
      }
      const data = response.data
      if (!runOptions?.allowTruncation) {
        const rows = data.rows ?? []
        const reportedCount = typeof data.rowCount === 'number' ? data.rowCount : null
        // ClickHouse's read-only guard uses `result_overflow_mode = 'break'` at
        // `MCP_MAX_ROWS`, so hitting the cap can stop early with `rowCount === rows.length`.
        const clickhouseHitCap =
          readOnly &&
          connection.dbType === 'clickhouse' &&
          rows.length >= READ_ONLY_LIVE_MAX_ROWS &&
          (reportedCount === null || reportedCount >= READ_ONLY_LIVE_MAX_ROWS)

        if (
          data.truncated === true ||
          (reportedCount !== null && reportedCount > rows.length) ||
          clickhouseHitCap
        ) {
          const totalNote =
            reportedCount !== null && reportedCount > rows.length
              ? ` (total ${reportedCount} rows)`
              : ''
          throw new VbiTruncatedResultError(
            `Live VBI query result was truncated at ${rows.length} rows${totalNote}; narrow or pre-aggregate the base SQL query to avoid partial totals`
          )
        }
      }
      return data
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  const ensureHybridDataset = async (
    signal?: AbortSignal
  ): Promise<{ rows: Record<string, unknown>[]; schema: DatasetColumn[] }> => {
    signal?.throwIfAborted()
    if (disposed) {
      return { rows: [], schema: [] }
    }
    if (!baseFetchPromise) {
      const generation = fetchGeneration
      baseFetchPromise = runLiveSql(cleanBaseSql, signal)
        .then((result) => {
          if (disposed) {
            return { rows: [], schema: [] }
          }
          if (generation !== fetchGeneration) {
            return ensureHybridDataset(signal)
          }
          const rows = result.rows ?? []
          const hints = result.fields?.length
            ? queryFieldsToColumnHints(result.fields)
            : options.fields
          const schema = inferVbiSchema(rows, hints)
          cachedSchema = schema
          if (cachedRowsHandle) {
            cachedRowsHandle.updateRows(rows, hints)
          } else {
            cachedRowsHandle = createResultRowsConnector(rows, {
              connectorId: `${connectorId}__mem`,
              columns: hints
            })
          }
          return { rows, schema }
        })
        .catch((err) => {
          if (generation === fetchGeneration) {
            baseFetchPromise = null
          }
          throw err
        })
    }

    return baseFetchPromise
  }

  const discoverSchema = async (): Promise<DatasetColumn[]> => {
    if (disposed) return []
    if (cachedSchema.length > 0) return cachedSchema

    const useSqlOnlySchemaProbe =
      strategy === 'sql' || (strategy === 'auto' && connection.dbType === 'mysql')

    if (useSqlOnlySchemaProbe) {
      const probeSql =
        connection.dbType === 'mssql'
          ? `SELECT TOP 1 * FROM (${cleanBaseSql}) AS ${LIVE_CTE_ALIAS}`
          : `SELECT * FROM (${cleanBaseSql}) AS ${LIVE_CTE_ALIAS} LIMIT 1`
      const generation = fetchGeneration
      try {
        const result = await runLiveSql(probeSql, undefined, { allowTruncation: true })
        if (disposed) return []
        if (generation !== fetchGeneration) {
          return discoverSchema()
        }
        const hints = result.fields?.length
          ? queryFieldsToColumnHints(result.fields)
          : options.fields
        const schema = inferVbiSchema(result.rows ?? [], hints)
        cachedSchema = schema
        return schema
      } catch (err) {
        if (strategy === 'sql') {
          throw err
        }
        // In 'auto' mode, fall back cleanly to hybrid base-query fetch
      }
    }

    const { schema } = await ensureHybridDataset()
    return schema
  }

  const connectorFactory = async (): Promise<VBIConnector> => ({
    discoverSchema,
    query: async ({ queryDSL, schema, signal }) => {
      signal?.throwIfAborted()
      if (disposed) return { dataset: [] }

      const typedDSL = queryDSL as VQueryDSL<Record<string, QueryValue>>
      const activeSchema = (
        schema.length > 0 ? schema : cachedSchema.length > 0 ? cachedSchema : await discoverSchema()
      ) as DatasetColumn[]

      if (strategy !== 'hybrid') {
        const pushdownSql = buildLivePushdownSql(
          cleanBaseSql,
          connection.dbType,
          typedDSL,
          activeSchema
        )
        if (pushdownSql) {
          try {
            const liveResult = await runLiveSql(pushdownSql, signal)
            return {
              dataset: normalizeQueryOutput(typedDSL, (liveResult.rows ?? []) as TidyDatum[])
            }
          } catch (err) {
            if (strategy === 'sql' || signal?.aborted || err instanceof VbiTruncatedResultError) {
              throw err
            }
            // In 'auto' mode, fall back cleanly to hybrid Data-Peek fetch + in-memory VQuery
          }
        } else if (strategy === 'sql') {
          throw new Error(
            `Live SQL pushdown is not supported for dialect "${connection.dbType}"; use strategy "auto" or "hybrid"`
          )
        }
      }

      const { schema: hybridSchema } = await ensureHybridDataset(signal)
      if (!cachedRowsHandle || disposed) return { dataset: [] }
      const innerConnector = await VBI.connectors.get(cachedRowsHandle.connectorId)
      return innerConnector.query({
        queryDSL,
        schema: activeSchema.length > 0 ? activeSchema : hybridSchema,
        signal
      })
    }
  })

  VBI.connectors.register(connectorId, connectorFactory)

  return {
    connectorId,
    connectionId: connection.id,
    dbType: connection.dbType,
    getSchema: () => cachedSchema,
    invalidate: () => {
      fetchGeneration += 1
      baseFetchPromise = null
      if (!options.fields) {
        cachedSchema = []
      }
    },
    dispose: async () => {
      if (disposed) return
      disposed = true
      fetchGeneration += 1
      baseFetchPromise = null
      VBI.connectors.unregister(connectorId)
      if (cachedRowsHandle) {
        const handle = cachedRowsHandle
        cachedRowsHandle = null
        await handle.dispose()
      }
    }
  }
}
