/**
 * Database-agnostic SQL builder for edit operations
 * Generates parameterized queries to prevent SQL injection
 */

import type {
  EditOperation,
  RowUpdate,
  RowInsert,
  RowDelete,
  EditContext,
  ParameterizedQuery,
  PrimaryKeyValue,
  DbTypesWith
} from '@data-peek/shared'
import { quoteIdentifier as quoteIdentifierUtil } from './sql-utils'

/**
 * SQL dialect configuration
 */
interface SqlDialect {
  /** Parameter placeholder format: $1 (pg), ? (mysql/sqlite) */
  parameterPlaceholder: (index: number) => string
  /** Identifier quote character: " (pg/sqlite), ` (mysql) */
  identifierQuote: string
  /** Whether to use RETURNING clause */
  supportsReturning: boolean
  /** Added to a row lookup so it reads the latest row instead of the transaction's snapshot */
  rowLookupLock?: string
  /** Whether a column can have no type, so text never converts to match an integer in it */
  untypedColumns?: boolean
}

export type EditDbType = DbTypesWith<'inlineEdit'>

const DIALECTS: Record<EditDbType, SqlDialect> = {
  postgresql: {
    parameterPlaceholder: (i) => `$${i}`,
    identifierQuote: '"',
    supportsReturning: true
  },
  mysql: {
    parameterPlaceholder: () => '?',
    identifierQuote: '`',
    supportsReturning: false,
    rowLookupLock: ' FOR UPDATE'
  },
  sqlite: {
    parameterPlaceholder: () => '?',
    identifierQuote: '"',
    supportsReturning: true, // SQLite 3.35+
    untypedColumns: true
  },
  mssql: {
    parameterPlaceholder: (i) => `@p${i}`,
    identifierQuote: '[',
    supportsReturning: false // MSSQL uses OUTPUT clause instead
  }
}

/**
 * Quote an identifier (table name, column name) for the given dialect
 */
function quoteIdentifier(name: string, dialect: SqlDialect): string {
  return quoteIdentifierUtil(name, dialect.identifierQuote)
}

/**
 * Build fully qualified table name with schema
 */
function buildTableRef(context: EditContext, dialect: SqlDialect): string {
  const table = quoteIdentifier(context.table, dialect)
  // PostgreSQL uses schema.table, MySQL uses database.table, MSSQL uses schema.table (default 'dbo')
  if (
    context.schema &&
    context.schema !== 'public' &&
    context.schema !== 'main' &&
    context.schema !== 'dbo'
  ) {
    return `${quoteIdentifier(context.schema, dialect)}.${table}`
  }
  return table
}

/**
 * Serialize a value for SQL
 * Handles special types like JSON, arrays, etc.
 */
function serializeValue(value: unknown, dataType: string): unknown {
  if (value === null || value === undefined) {
    return null
  }

  // Handle JSON/JSONB. The cell editor hands us a parsed value (object, array,
  // or scalar), so always serialize back to JSON text — a bare scalar like
  // `hello` is invalid input for a json/jsonb column and must be sent as the
  // quoted JSON text `"hello"`.
  if (dataType === 'json' || dataType === 'jsonb') {
    return JSON.stringify(value)
  }

  // Handle arrays - PostgreSQL array syntax
  if (dataType.endsWith('[]') && Array.isArray(value)) {
    return value
  }

  // Handle booleans
  if (dataType === 'boolean' || dataType === 'bool') {
    return Boolean(value)
  }

  return value
}

const MIN_INT64 = -(2n ** 63n)
const MAX_INT64 = 2n ** 63n - 1n

/**
 * SQLite integers past 2^53 are read as text (see `toExactInteger` in the SQLite adapter),
 * so a key like that may be stored as either. Returns the integer such text stands for, or
 * null when it can only be text.
 */
function parseLargeInteger(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^-?[1-9]\d{15,18}$/.test(value)) return null
  const integer = BigInt(value)
  if (integer < MIN_INT64 || integer > MAX_INT64) return null
  return Number.isSafeInteger(Number(integer)) ? null : integer
}

/**
 * Build the WHERE condition that finds a row by its primary key, adding its values to `params`.
 * `keyCount` is set when a key is matched both as text and as an integer, so it could match two rows.
 */
function buildKeyClause(
  primaryKeys: PrimaryKeyValue[],
  tableRef: string,
  params: unknown[],
  dialect: SqlDialect
): { where: string; keyCount?: ParameterizedQuery['keyCount'] } {
  const firstKeyParam = params.length
  let ambiguous = false
  const bind = (value: unknown): string => dialect.parameterPlaceholder(params.push(value))

  const conditions = primaryKeys.map((pk) => {
    const col = quoteIdentifier(pk.column, dialect)
    const value = serializeValue(pk.value, pk.dataType)
    const integer = dialect.untypedColumns ? parseLargeInteger(value) : null
    if (integer === null) return `${col} = ${bind(value)}`

    ambiguous = true
    return `(${col} = ${bind(value)} OR ${col} = ${bind(integer)})`
  })

  const where = conditions.join(' AND ')
  if (!ambiguous) return { where }
  return {
    where,
    keyCount: {
      sql: `SELECT COUNT(*) FROM ${tableRef} WHERE ${where}`,
      params: params.slice(firstKeyParam)
    }
  }
}

/**
 * Build UPDATE statement
 */
function buildUpdate(
  operation: RowUpdate,
  context: EditContext,
  dialect: SqlDialect
): ParameterizedQuery {
  const params: unknown[] = []
  let paramIndex = 1

  const tableRef = buildTableRef(context, dialect)

  // SET clause
  const setClauses = operation.changes.map((change) => {
    const col = quoteIdentifier(change.column, dialect)
    const placeholder = dialect.parameterPlaceholder(paramIndex++)
    params.push(serializeValue(change.newValue, change.dataType))
    return `${col} = ${placeholder}`
  })

  // WHERE clause (primary keys)
  const { where, keyCount } = buildKeyClause(operation.primaryKeys, tableRef, params, dialect)

  let sql = `UPDATE ${tableRef} SET ${setClauses.join(', ')} WHERE ${where}`

  if (dialect.supportsReturning) {
    sql += ' RETURNING *'
  }

  return keyCount ? { sql, params, keyCount } : { sql, params }
}

/**
 * Build INSERT statement
 */
function buildInsert(
  operation: RowInsert,
  context: EditContext,
  dialect: SqlDialect
): ParameterizedQuery {
  const params: unknown[] = []
  let paramIndex = 1

  const tableRef = buildTableRef(context, dialect)

  // Filter out null/undefined values for columns that have defaults
  const entries = Object.entries(operation.values).filter(([, value]) => value !== undefined)

  const columns = entries.map(([col]) => quoteIdentifier(col, dialect))
  const placeholders = entries.map(([col, value]) => {
    const colInfo = operation.columns.find((c) => c.name === col)
    const dataType = colInfo?.dataType || 'text'
    params.push(serializeValue(value, dataType))
    return dialect.parameterPlaceholder(paramIndex++)
  })

  let sql = `INSERT INTO ${tableRef} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`

  if (dialect.supportsReturning) {
    sql += ' RETURNING *'
  }

  return { sql, params }
}

/**
 * Build DELETE statement
 */
function buildDelete(
  operation: RowDelete,
  context: EditContext,
  dialect: SqlDialect
): ParameterizedQuery {
  const params: unknown[] = []

  const tableRef = buildTableRef(context, dialect)

  // WHERE clause (primary keys)
  const { where, keyCount } = buildKeyClause(operation.primaryKeys, tableRef, params, dialect)

  let sql = `DELETE FROM ${tableRef} WHERE ${where}`

  if (dialect.supportsReturning) {
    sql += ' RETURNING *'
  }

  return keyCount ? { sql, params, keyCount } : { sql, params }
}

/**
 * Build a query that returns a row when the target of an update or delete exists.
 * It is the operation's own DELETE turned into a SELECT, so both look for the same key.
 */
export function buildRowLookup(
  operation: RowUpdate | RowDelete,
  context: EditContext,
  dbType: EditDbType = 'postgresql'
): ParameterizedQuery {
  const { id, primaryKeys, originalRow } = operation
  const dialect = DIALECTS[dbType]
  const { sql, params } = buildDelete({ type: 'delete', id, primaryKeys, originalRow }, context, {
    ...dialect,
    supportsReturning: false
  })
  return { sql: sql.replace(/^DELETE/, 'SELECT 1') + (dialect.rowLookupLock ?? ''), params }
}

/**
 * Build a parameterized SQL query for an edit operation
 */
export function buildQuery(
  operation: EditOperation,
  context: EditContext,
  dbType: EditDbType = 'postgresql'
): ParameterizedQuery {
  const dialect = DIALECTS[dbType]

  switch (operation.type) {
    case 'update':
      return buildUpdate(operation, context, dialect)
    case 'insert':
      return buildInsert(operation, context, dialect)
    case 'delete':
      return buildDelete(operation, context, dialect)
    default:
      throw new Error(`Unknown operation type: ${(operation as EditOperation).type}`)
  }
}

/**
 * Build multiple queries for a batch of operations
 */
export function buildBatchQueries(
  operations: EditOperation[],
  context: EditContext,
  dbType: EditDbType = 'postgresql'
): ParameterizedQuery[] {
  return operations.map((op) => buildQuery(op, context, dbType))
}

/**
 * Generate human-readable SQL for preview (NOT for execution)
 * This shows the actual values for user review
 */
export function buildPreviewSql(
  operation: EditOperation,
  context: EditContext,
  dbType: EditDbType = 'postgresql'
): string {
  const { sql, params } = buildQuery(operation, context, dbType)

  // Replace placeholders with actual values (for preview only)
  let preview = sql
  params.forEach((param, index) => {
    let placeholder: string
    if (dbType === 'postgresql') {
      placeholder = `$${index + 1}`
    } else if (dbType === 'mssql') {
      placeholder = `@p${index + 1}`
    } else {
      placeholder = '?'
    }

    let displayValue: string
    if (param === null) {
      displayValue = 'NULL'
    } else if (typeof param === 'string') {
      // Escape single quotes and wrap in quotes
      displayValue = `'${param.replace(/'/g, "''")}'`
    } else if (typeof param === 'boolean') {
      displayValue = param ? 'TRUE' : 'FALSE'
    } else if (typeof param === 'object') {
      displayValue = `'${JSON.stringify(param).replace(/'/g, "''")}'`
    } else {
      displayValue = String(param)
    }

    preview = preview.replace(placeholder, displayValue)
  })

  return preview
}

/**
 * Validate that we can generate valid SQL for an operation
 */
export function validateOperation(operation: EditOperation): { valid: boolean; error?: string } {
  // Check for primary key on UPDATE/DELETE
  if (operation.type === 'update' || operation.type === 'delete') {
    if (operation.primaryKeys.length === 0) {
      return {
        valid: false,
        error: 'Cannot update or delete rows without a primary key'
      }
    }
  }

  // Check for empty changes on UPDATE
  if (operation.type === 'update' && operation.changes.length === 0) {
    return {
      valid: false,
      error: 'No changes to save'
    }
  }

  // Check for empty values on INSERT
  if (operation.type === 'insert') {
    const nonNullValues = Object.values(operation.values).filter(
      (v) => v !== null && v !== undefined
    )
    if (nonNullValues.length === 0) {
      return {
        valid: false,
        error: 'Cannot insert an empty row'
      }
    }
  }

  return { valid: true }
}
