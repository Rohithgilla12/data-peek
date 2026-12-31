import Database from 'better-sqlite3'
import { z } from 'zod'
import type {
  ConnectionConfig,
  SchemaInfo,
  TableInfo,
  ColumnInfo,
  QueryField,
  ForeignKeyInfo,
  TableDefinition,
  ColumnDefinition,
  ConstraintDefinition,
  IndexDefinition,
  SequenceInfo,
  CustomTypeInfo,
  StatementResult,
  TriggerInfo,
  ColumnStats,
  ActiveQuery,
  TableSizeInfo,
  CacheStats,
  LockInfo,
  DatabaseSizeInfo,
  SchemaIntelCheckId,
  SchemaIntelReport
} from '@shared/index'
import type {
  DatabaseAdapter,
  AdapterQueryResult,
  AdapterMultiQueryResult,
  ExplainResult,
  QueryOptions,
  TransactionStatement
} from '../db-adapter'
import { requireSingleStatement, splitStatements } from '../lib/sql-parser'
import { runSqliteSchemaIntel } from '../schema-intel/sqlite'

// Runtime shapes for SQLite catalog/PRAGMA introspection. Parsing (rather than
// casting) means a SQLite version that returns an unexpected shape fails loudly at
// the boundary instead of silently flowing `undefined` into the schema model.
const SqliteMasterRow = z.object({ name: z.string(), type: z.string() })
const SqliteBtreeSizeRow = z.object({
  table_name: z.string(),
  type: z.string(),
  bytes: z.number()
})
const PragmaTableListRow = z.object({ schema: z.string(), name: z.string(), type: z.string() })
const SqliteStat1Row = z.object({ tbl: z.string(), stat: z.string().nullable() })

// As many as the Postgres adapter's `LIMIT 50`.
const MAX_TABLE_SIZE_ROWS = 50

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 bytes'
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`
}

const SqliteTriggerRow = z.object({
  name: z.string(),
  tbl_name: z.string(),
  sql: z.string().nullable()
})

const PragmaTableInfo = z.object({
  cid: z.number(),
  name: z.string(),
  type: z.string(),
  notnull: z.number(),
  // SQLite returns the default as text, but numeric defaults can arrive as a number;
  // coerce so a valid default never trips the parser.
  dflt_value: z.coerce.string().nullable(),
  pk: z.number()
})

const PragmaForeignKey = z.object({
  id: z.number(),
  seq: z.number(),
  table: z.string(),
  from: z.string(),
  to: z.string(),
  on_update: z.string(),
  on_delete: z.string(),
  match: z.string()
})

/**
 * better-sqlite3 returns INTEGER values as JS numbers, which are only exact up to 2^53.
 * Past that, an id reads as its nearest neighbour and an edit keyed on it can hit another
 * row. Values that fit stay numbers; larger ones become text, as pg returns int8.
 */
function toExactInteger(value: unknown): unknown {
  if (typeof value !== 'bigint') return value
  const asNumber = Number(value)
  return Number.isSafeInteger(asNumber) ? asNumber : value.toString()
}

function readRows(stmt: Database.Statement): Record<string, unknown>[] {
  const rows = stmt.safeIntegers(true).all() as Record<string, unknown>[]
  const names = stmt.columns().map((column) => column.name)
  for (const row of rows) {
    for (const name of names) row[name] = toExactInteger(row[name])
  }
  return rows
}

/** Split SQL into statements for SQLite */
const splitSqliteStatements = (sql: string) => splitStatements(sql, 'sqlite')

/**
 * Check if a SQL statement is data-returning (SELECT, RETURNING, etc.)
 */
function isDataReturningStatement(sql: string): boolean {
  const normalized = sql.trim().toUpperCase()
  // SELECT statements return data
  if (normalized.startsWith('SELECT')) return true
  // WITH ... SELECT (CTEs)
  if (normalized.startsWith('WITH') && normalized.includes('SELECT')) return true
  // RETURNING clause in INSERT/UPDATE/DELETE (SQLite 3.35+)
  if (normalized.includes('RETURNING')) return true
  // PRAGMA queries return data
  if (normalized.startsWith('PRAGMA')) return true
  // EXPLAIN
  if (normalized.startsWith('EXPLAIN')) return true
  return false
}

/**
 * Map SQLite type affinity to a normalized type name
 */
function normalizeSqliteType(type: string): string {
  const upper = (type || '').toUpperCase()

  // Integer affinity
  if (upper.includes('INT')) return 'integer'

  // Text affinity
  if (upper.includes('CHAR') || upper.includes('CLOB') || upper.includes('TEXT') || upper === '') {
    return 'text'
  }

  // Blob affinity
  if (upper.includes('BLOB') || upper === 'NONE') return 'blob'

  // Real affinity
  if (upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) {
    return 'real'
  }

  // Numeric affinity (includes NUMERIC, DECIMAL, BOOLEAN, DATE, DATETIME)
  if (
    upper.includes('NUMERIC') ||
    upper.includes('DECIMAL') ||
    upper.includes('BOOLEAN') ||
    upper.includes('DATE') ||
    upper.includes('TIME')
  ) {
    return type.toLowerCase()
  }

  return type.toLowerCase() || 'text'
}

/**
 * Best-effort extraction of timing/events/orientation from a SQLite
 * `CREATE TRIGGER` statement, which stores this metadata only as SQL text.
 */
function parseSqliteTriggerSql(
  sql: string | null
): Pick<TriggerInfo, 'timing' | 'events' | 'orientation'> {
  const text = (sql || '').toUpperCase()

  let timing: TriggerInfo['timing'] = 'AFTER'
  if (/\bINSTEAD\s+OF\b/.test(text)) timing = 'INSTEAD OF'
  else if (/\bBEFORE\b/.test(text)) timing = 'BEFORE'

  const events: string[] = []
  if (/\bINSERT\b/.test(text)) events.push('INSERT')
  if (/\bUPDATE\b/.test(text)) events.push('UPDATE')
  if (/\bDELETE\b/.test(text)) events.push('DELETE')

  return { timing, events, orientation: 'ROW' }
}

/**
 * SQLite database adapter using better-sqlite3
 */
export class SQLiteAdapter implements DatabaseAdapter {
  readonly dbType = 'sqlite' as const

  /**
   * Create a connection to SQLite database
   * Note: SQLite connections are file-based, using config.database as the path
   */
  private getDb(config: ConnectionConfig, readOnly = false): Database.Database {
    // For SQLite, database is the file path
    // Support special paths: ':memory:' for in-memory, or file paths
    const dbPath = config.database || ':memory:'
    // A read-only open never creates a missing file. SQLite can't open an
    // in-memory database read-only, and there is nothing on disk to protect.
    return new Database(dbPath, { readonly: readOnly && dbPath !== ':memory:' })
  }

  async connect(config: ConnectionConfig): Promise<void> {
    // Test connection by opening and closing the database
    const db = this.getDb(config)
    try {
      // Verify we can execute a query
      db.prepare('SELECT 1').get()
    } finally {
      db.close()
    }
  }

  async query(config: ConnectionConfig, sql: string): Promise<AdapterQueryResult> {
    return this.runStatement(config, sql, false)
  }

  /** Refuses any statement SQLite itself reports as writing (sqlite3_stmt_readonly). */
  async queryReadOnly(config: ConnectionConfig, sql: string): Promise<AdapterQueryResult> {
    return this.runStatement(config, sql, true)
  }

  private runStatement(
    config: ConnectionConfig,
    sql: string,
    readOnly: boolean
  ): AdapterQueryResult {
    const db = this.getDb(config, readOnly)
    try {
      const stmt = db.prepare(sql)
      if (readOnly && !stmt.readonly) {
        throw new Error('Refused: this statement would write to the database')
      }
      const rows = readRows(stmt)

      // Get column metadata from the statement
      const columns = stmt.columns()
      const fields: QueryField[] = columns.map((col) => ({
        name: col.name,
        dataType: normalizeSqliteType(col.type || 'text')
      }))

      return {
        rows,
        fields,
        rowCount: rows.length
      }
    } finally {
      db.close()
    }
  }

  async queryMultiple(
    config: ConnectionConfig,
    sql: string,

    _options?: QueryOptions
  ): Promise<AdapterMultiQueryResult> {
    const db = this.getDb(config)
    const totalStart = Date.now()
    const results: StatementResult[] = []

    // Note: SQLite with better-sqlite3 is synchronous and cannot be cancelled
    // The executionId in options is acknowledged but cancellation is not supported

    try {
      const statements = splitSqliteStatements(sql)

      for (let i = 0; i < statements.length; i++) {
        const statement = statements[i]
        const stmtStart = Date.now()

        try {
          const isDataReturning = isDataReturningStatement(statement)
          const stmt = db.prepare(statement)

          let rows: Record<string, unknown>[] = []
          let fields: QueryField[] = []
          let rowCount = 0

          if (isDataReturning) {
            rows = readRows(stmt)
            const columns = stmt.columns()
            fields = columns.map((col) => ({
              name: col.name,
              dataType: normalizeSqliteType(col.type || 'text')
            }))
            rowCount = rows.length
          } else {
            const result = stmt.safeIntegers(true).run()
            rowCount = result.changes
            // For non-data statements, return a summary row
            rows = [
              {
                changes: result.changes,
                lastInsertRowid: toExactInteger(result.lastInsertRowid)
              }
            ]
            fields = [
              { name: 'changes', dataType: 'integer' },
              { name: 'lastInsertRowid', dataType: 'integer' }
            ]
          }

          const stmtDuration = Date.now() - stmtStart

          results.push({
            statement,
            statementIndex: i,
            rows,
            fields,
            rowCount,
            durationMs: stmtDuration,
            isDataReturning
          })
        } catch (error) {
          const stmtDuration = Date.now() - stmtStart
          const errorMessage = error instanceof Error ? error.message : String(error)

          results.push({
            statement,
            statementIndex: i,
            rows: [],
            fields: [{ name: 'error', dataType: 'text' }],
            rowCount: 0,
            durationMs: stmtDuration,
            isDataReturning: false
          })

          throw new Error(
            `Error in statement ${i + 1}: ${errorMessage}\n\nStatement:\n${statement}`
          )
        }
      }

      return {
        results,
        totalDurationMs: Date.now() - totalStart
      }
    } finally {
      db.close()
    }
  }

  async execute(
    config: ConnectionConfig,
    sql: string,
    params: unknown[]
  ): Promise<{ rowCount: number | null }> {
    const db = this.getDb(config)
    try {
      const stmt = db.prepare(sql)
      const result = stmt.run(...params)
      return { rowCount: result.changes }
    } finally {
      db.close()
    }
  }

  async executeTransaction(
    config: ConnectionConfig,
    statements: TransactionStatement[]
  ): Promise<{ rowsAffected: number; results: Array<{ rowCount: number | null }> }> {
    const db = this.getDb(config)
    try {
      const results: Array<{ rowCount: number | null }> = []
      let rowsAffected = 0

      const transaction = db.transaction(() => {
        for (const { rowLookup } of statements) {
          if (rowLookup?.before && !db.prepare(rowLookup.sql).get(...rowLookup.params)) {
            throw new Error(rowLookup.error)
          }
        }
        for (const stmt of statements) {
          if (stmt.keyCount) {
            // Counted before the write: `changes` leaves out rows that a trigger or an
            // ON CONFLICT IGNORE constraint skipped
            const { sql, params } = stmt.keyCount
            const matches = db
              .prepare(sql)
              .pluck()
              .get(...params)
            if (Number(matches) > 1) {
              throw new Error(
                'This key matches more than one row, as an integer and as text. Nothing was changed.'
              )
            }
          }
          const prepared = db.prepare(stmt.sql)
          const result = prepared.run(...stmt.params)
          if (result.changes === 0 && stmt.rowLookup && !stmt.rowLookup.before) {
            const found = db.prepare(stmt.rowLookup.sql).get(...stmt.rowLookup.params)
            if (!found) throw new Error(stmt.rowLookup.error)
          }
          results.push({ rowCount: result.changes })
          rowsAffected += result.changes
        }
      })

      // Takes the write lock up front. Upgrading from a read fails at once with "database is
      // locked" instead of waiting for the other writer.
      transaction.immediate()
      return { rowsAffected, results }
    } finally {
      db.close()
    }
  }

  async getSchemas(config: ConnectionConfig): Promise<SchemaInfo[]> {
    const db = this.getDb(config)
    try {
      // SQLite doesn't have schemas - we use 'main' as the default schema name
      // Get list of tables
      const tablesResult = db
        .prepare(
          `SELECT name, type
           FROM sqlite_master
           WHERE type IN ('table', 'view')
             AND name NOT LIKE 'sqlite_%'
           ORDER BY name`
        )
        .all()
      const tables: TableInfo[] = []

      for (const tableRow of z.array(SqliteMasterRow).parse(tablesResult)) {
        // Get column info using PRAGMA
        const columnsResult = z
          .array(PragmaTableInfo)
          .parse(db.prepare(`PRAGMA table_info("${tableRow.name}")`).all())

        // Get foreign key info
        const fkResult = z
          .array(PragmaForeignKey)
          .parse(db.prepare(`PRAGMA foreign_key_list("${tableRow.name}")`).all())

        // Build foreign key lookup map
        const fkMap = new Map<string, ForeignKeyInfo>()
        for (const fk of fkResult) {
          fkMap.set(fk.from, {
            constraintName: `fk_${tableRow.name}_${fk.from}`,
            referencedSchema: 'main',
            referencedTable: fk.table,
            referencedColumn: fk.to
          })
        }

        const columns: ColumnInfo[] = columnsResult.map((col) => ({
          name: col.name,
          dataType: normalizeSqliteType(col.type),
          isNullable: col.notnull === 0,
          isPrimaryKey: col.pk > 0,
          defaultValue: col.dflt_value || undefined,
          ordinalPosition: col.cid + 1,
          foreignKey: fkMap.get(col.name)
        }))

        tables.push({
          name: tableRow.name,
          type: tableRow.type === 'view' ? 'view' : 'table',
          columns
        })
      }

      // Get triggers. SQLite stores the full CREATE TRIGGER text in sqlite_master.
      const triggersResult = db
        .prepare(
          `SELECT name, tbl_name, sql
           FROM sqlite_master
           WHERE type = 'trigger'
             AND name NOT LIKE 'sqlite_%'
           ORDER BY name`
        )
        .all()

      const triggers: TriggerInfo[] = z
        .array(SqliteTriggerRow)
        .parse(triggersResult)
        .map((row) => ({
          name: row.name,
          schema: 'main',
          table: row.tbl_name,
          ...parseSqliteTriggerSql(row.sql),
          // SQLite has no notion of disabled triggers
          enabled: true,
          definition: row.sql || ''
        }))

      return [
        {
          name: 'main',
          tables,
          routines: [], // SQLite doesn't have stored procedures/functions
          triggers
        }
      ]
    } finally {
      db.close()
    }
  }

  async explain(config: ConnectionConfig, sql: string, _analyze: boolean): Promise<ExplainResult> {
    const statement = requireSingleStatement(sql, 'sqlite')
    const db = this.getDb(config)
    try {
      const start = Date.now()

      // EXPLAIN QUERY PLAN never executes the statement, so there is no ANALYZE variant.
      const explainSql = `EXPLAIN QUERY PLAN ${statement}`

      const rows = db.prepare(explainSql).all() as Array<{
        id: number
        parent: number
        notused: number
        detail: string
      }>

      const duration = Date.now() - start

      // Format the explain output
      const plan = rows.map((row) => ({
        id: row.id,
        parent: row.parent,
        detail: row.detail
      }))

      return {
        plan,
        durationMs: duration
      }
    } finally {
      db.close()
    }
  }

  async getTableDDL(
    config: ConnectionConfig,
    _schema: string,
    table: string
  ): Promise<TableDefinition> {
    const db = this.getDb(config)
    try {
      // Get column info
      const columnsResult = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
        cid: number
        name: string
        type: string
        notnull: number
        dflt_value: string | null
        pk: number
      }>

      // Get index info
      const indexListResult = db.prepare(`PRAGMA index_list("${table}")`).all() as Array<{
        seq: number
        name: string
        unique: number
        origin: string
        partial: number
      }>

      // Get foreign key info
      const fkResult = db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as Array<{
        id: number
        seq: number
        table: string
        from: string
        to: string
        on_update: string
        on_delete: string
        match: string
      }>

      // Build columns
      const columns: ColumnDefinition[] = columnsResult.map((col, idx) => ({
        id: `col-${idx}`,
        name: col.name,
        dataType: normalizeSqliteType(col.type) as ColumnDefinition['dataType'],
        isNullable: col.notnull === 0,
        isPrimaryKey: col.pk > 0,
        isUnique: false, // Will be set from indexes
        defaultValue: col.dflt_value || undefined
      }))

      // Build constraints
      const constraints: ConstraintDefinition[] = []

      // Add foreign key constraints
      const fkGroups = new Map<
        number,
        Array<{
          from: string
          to: string
          table: string
          on_update: string
          on_delete: string
        }>
      >()
      for (const fk of fkResult) {
        if (!fkGroups.has(fk.id)) {
          fkGroups.set(fk.id, [])
        }
        fkGroups.get(fk.id)!.push(fk)
      }

      let constraintIdx = 0
      for (const [, fks] of fkGroups) {
        const first = fks[0]
        constraints.push({
          id: `constraint-${constraintIdx++}`,
          name: `fk_${table}_${first.from}`,
          type: 'foreign_key',
          columns: fks.map((f) => f.from),
          referencedSchema: 'main',
          referencedTable: first.table,
          referencedColumns: fks.map((f) => f.to),
          onUpdate: this.mapFKAction(first.on_update),
          onDelete: this.mapFKAction(first.on_delete)
        })
      }

      // Build indexes
      const indexes: IndexDefinition[] = []
      for (const idx of indexListResult) {
        // Skip auto-generated indexes for PRIMARY KEY and UNIQUE constraints
        if (idx.origin === 'pk' || idx.origin === 'u') {
          // Mark columns as unique for single-column unique indexes
          if (idx.unique && idx.origin === 'u') {
            const indexInfo = db.prepare(`PRAGMA index_info("${idx.name}")`).all() as Array<{
              seqno: number
              cid: number
              name: string
            }>
            if (indexInfo.length === 1) {
              const col = columns.find((c) => c.name === indexInfo[0].name)
              if (col) col.isUnique = true
            }
          }
          continue
        }

        // Get index columns
        const indexInfo = db.prepare(`PRAGMA index_info("${idx.name}")`).all() as Array<{
          seqno: number
          cid: number
          name: string
        }>

        indexes.push({
          id: `index-${indexes.length}`,
          name: idx.name,
          columns: indexInfo.map((col) => ({ name: col.name })),
          isUnique: idx.unique === 1,
          method: 'btree' // SQLite uses B-tree for all indexes
        })
      }

      return {
        schema: 'main',
        name: table,
        columns,
        constraints,
        indexes
      }
    } finally {
      db.close()
    }
  }

  /**
   * Map SQLite FK action string to constraint action type
   */
  private mapFKAction(action: string): ConstraintDefinition['onUpdate'] {
    const upper = action.toUpperCase()
    switch (upper) {
      case 'CASCADE':
        return 'CASCADE'
      case 'SET NULL':
        return 'SET NULL'
      case 'SET DEFAULT':
        return 'SET DEFAULT'
      case 'RESTRICT':
        return 'RESTRICT'
      case 'NO ACTION':
      default:
        return 'NO ACTION'
    }
  }

  async getSequences(_config: ConnectionConfig): Promise<SequenceInfo[]> {
    // SQLite doesn't have sequences - it uses AUTOINCREMENT on INTEGER PRIMARY KEY
    return []
  }

  async getTypes(_config: ConnectionConfig): Promise<CustomTypeInfo[]> {
    // SQLite doesn't have custom types
    return []
  }

  async getColumnStats(
    _config: ConnectionConfig,

    _schema: string,

    _table: string,

    _column: string,

    _dataType: string
  ): Promise<ColumnStats> {
    throw new Error('getColumnStats not implemented for SQLite')
  }

  async getActiveQueries(_config: ConnectionConfig): Promise<ActiveQuery[]> {
    throw new Error('getActiveQueries not implemented for SQLite')
  }

  async getTableSizes(
    config: ConnectionConfig,

    _schema?: string
  ): Promise<{ dbSize: DatabaseSizeInfo; tables: TableSizeInfo[] }> {
    const db = this.getDb(config)
    try {
      const totalSizeBytes =
        Number(db.pragma('page_count', { simple: true })) *
        Number(db.pragma('page_size', { simple: true }))

      // A virtual table such as FTS5 keeps its rows in shadow tables named
      // `<table>_<suffix>`. Those are storage of the virtual table, not tables
      // of their own, so their pages are counted toward it.
      const listed = z.array(PragmaTableListRow).parse(db.prepare('PRAGMA table_list').all())
      const virtualTables = listed
        .filter((t) => t.schema === 'main' && t.type === 'virtual')
        .map((t) => t.name)
      const ownerOfShadow = new Map<string, string>()
      for (const t of listed) {
        if (t.schema !== 'main' || t.type !== 'shadow') continue
        const owner = virtualTables
          .filter((name) => t.name.startsWith(`${name}_`))
          .sort((x, y) => y.length - x.length)[0]
        if (owner) ownerOfShadow.set(t.name, owner)
      }

      // dbstat names each b-tree, so an index is counted toward the table that
      // sqlite_master says it belongs to.
      const btrees = z.array(SqliteBtreeSizeRow).parse(
        db
          .prepare(
            `SELECT m.tbl_name AS table_name, m.type AS type, s.bytes AS bytes
             FROM (SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name) s
             JOIN sqlite_master m ON m.name = s.name
             WHERE m.type IN ('table', 'index')
               AND m.tbl_name NOT LIKE 'sqlite_%'`
          )
          .all()
      )
      const sizes = new Map<string, { dataSizeBytes: number; indexSizeBytes: number }>()
      for (const name of virtualTables) {
        if ([...ownerOfShadow.values()].includes(name)) {
          sizes.set(name, { dataSizeBytes: 0, indexSizeBytes: 0 })
        }
      }
      for (const btree of btrees) {
        const table = ownerOfShadow.get(btree.table_name) ?? btree.table_name
        const size = sizes.get(table) ?? { dataSizeBytes: 0, indexSizeBytes: 0 }
        if (btree.type === 'index') size.indexSizeBytes += btree.bytes
        else size.dataSizeBytes += btree.bytes
        sizes.set(table, size)
      }

      // Largest first, and no more than the Postgres adapter lists.
      const largest = [...sizes.entries()]
        .map(([table, size]) => ({
          table,
          ...size,
          total: size.dataSizeBytes + size.indexSizeBytes
        }))
        .sort((x, y) => y.total - x.total || x.table.localeCompare(y.table))
        .slice(0, MAX_TABLE_SIZE_ROWS)

      // ANALYZE leaves a row estimate in sqlite_stat1; reading it costs nothing.
      // Without it SQLite keeps no estimate, and only a scan can count the rows.
      const estimates = new Map<string, number>()
      const hasStats = db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'`)
        .get()
      if (hasStats) {
        const stats = z
          .array(SqliteStat1Row)
          .parse(db.prepare('SELECT tbl, stat FROM sqlite_stat1').all())
        for (const { tbl, stat } of stats) {
          const rows = Number.parseInt(stat ?? '', 10)
          if (Number.isFinite(rows)) estimates.set(tbl, Math.max(rows, estimates.get(tbl) ?? 0))
        }
      }

      const tables: TableSizeInfo[] = largest.map((row) => {
        const rowCountEstimate =
          estimates.get(row.table) ??
          Number(
            (
              db.prepare(`SELECT COUNT(*) AS n FROM "${row.table.replace(/"/g, '""')}"`).get() as {
                n: number
              }
            ).n
          )
        return {
          schema: 'main',
          table: row.table,
          rowCountEstimate,
          dataSize: formatBytes(row.dataSizeBytes),
          dataSizeBytes: row.dataSizeBytes,
          indexSize: formatBytes(row.indexSizeBytes),
          indexSizeBytes: row.indexSizeBytes,
          totalSize: formatBytes(row.total),
          totalSizeBytes: row.total
        }
      })

      return { dbSize: { totalSize: formatBytes(totalSizeBytes), totalSizeBytes }, tables }
    } finally {
      db.close()
    }
  }

  async getCacheStats(_config: ConnectionConfig): Promise<CacheStats> {
    throw new Error('getCacheStats not implemented for SQLite')
  }

  async getLocks(_config: ConnectionConfig): Promise<LockInfo[]> {
    throw new Error('getLocks not implemented for SQLite')
  }

  async killQuery(
    _config: ConnectionConfig,
    _pid: number | string
  ): Promise<{ success: boolean; error?: string }> {
    throw new Error('killQuery not implemented for SQLite')
  }

  async runSchemaIntel(
    config: ConnectionConfig,
    requested?: SchemaIntelCheckId[]
  ): Promise<SchemaIntelReport> {
    const db = this.getDb(config)
    try {
      return runSqliteSchemaIntel(db, requested)
    } finally {
      db.close()
    }
  }
}
