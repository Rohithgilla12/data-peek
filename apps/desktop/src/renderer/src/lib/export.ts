// Export utilities for CSV, JSON, SQL, Markdown, and Excel formats

export { escapeSQLValue, escapeSQLIdentifier, isSQLKeyword } from '@shared/sql-escape'
export type { SQLDialect } from '@shared/sql-escape'

import { escapeSQLIdentifier, escapeSQLValue } from '@shared/sql-escape'
import type { SQLDialect } from '@shared/sql-escape'
import type { DatabaseType } from '@shared/index'

export type ExportFormat = 'csv' | 'json' | 'sql' | 'markdown'
export type ExportDestination = 'download' | 'clipboard'

export interface ExportOptions {
  filename: string
  format: ExportFormat | 'xlsx'
}

export interface ExportData {
  columns: { name: string; dataType: string }[]
  rows: Record<string, unknown>[]
}

// pg and mysql2 return timestamptz and datetime as Date objects;
// JSON.stringify would wrap them in quotes.
function cellText(value: unknown): string {
  if (value instanceof Date) {
    // mysql2 returns an Invalid Date for zero dates ('0000-00-00'); toISOString() throws on it.
    return Number.isNaN(value.getTime()) ? 'null' : value.toISOString()
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function escapeCSVValue(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }

  const stringValue = cellText(value)

  if (
    stringValue.includes(',') ||
    stringValue.includes('\n') ||
    stringValue.includes('\r') ||
    stringValue.includes('"')
  ) {
    return `"${stringValue.replace(/"/g, '""')}"`
  }

  return stringValue
}

export function exportToCSV(data: ExportData): string {
  const headers = data.columns.map((col) => escapeCSVValue(col.name)).join(',')
  const rows = data.rows.map((row) =>
    data.columns.map((col) => escapeCSVValue(row[col.name])).join(',')
  )
  return [headers, ...rows].join('\n')
}

export function exportToJSON(data: ExportData, pretty: boolean = true): string {
  const jsonData = data.rows.map((row) => {
    const obj: Record<string, unknown> = {}
    data.columns.forEach((col) => {
      obj[col.name] = row[col.name]
    })
    return obj
  })
  return pretty ? JSON.stringify(jsonData, null, 2) : JSON.stringify(jsonData)
}

export interface MarkdownExportOptions {
  /** Text rendered for NULL cells. Defaults to an empty string. */
  nullValue?: string
}

function escapeMarkdownValue(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }

  const stringValue = cellText(value)

  return stringValue.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

export function exportToMarkdown(data: ExportData, options?: MarkdownExportOptions): string {
  const nullValue = options?.nullValue ?? ''
  const headers = data.columns.map((col) => escapeMarkdownValue(col.name)).join(' | ')
  const separator = data.columns.map(() => '---').join(' | ')
  const rows = data.rows.map((row) =>
    data.columns
      .map((col) => {
        const cell = row[col.name]
        return cell === null || cell === undefined ? nullValue : escapeMarkdownValue(cell)
      })
      .join(' | ')
  )
  return [`| ${headers} |`, `| ${separator} |`, ...rows.map((row) => `| ${row} |`)].join('\n')
}

/** The identifier/value dialect for a connection's database type. */
export function sqlDialectFor(dbType: DatabaseType | undefined): SQLDialect {
  switch (dbType) {
    case 'postgresql':
    case 'mysql':
    case 'mssql':
      return dbType
    default:
      return 'standard'
  }
}

export interface SQLExportOptions {
  tableName: string
  schemaName?: string
  dialect?: SQLDialect
  batchSize?: number // Number of rows per INSERT statement (for batch mode)
  includeTransaction?: boolean // Wrap in BEGIN/COMMIT
}

// Export data to SQL INSERT statements
export function exportToSQL(data: ExportData, options: SQLExportOptions): string {
  if (data.rows.length === 0) {
    return '-- No data to export'
  }

  const dialect = options.dialect || 'standard'
  const batchSize = options.batchSize || 1

  const qualifiedName = options.schemaName
    ? `${escapeSQLIdentifier(options.schemaName, dialect)}.${escapeSQLIdentifier(options.tableName, dialect)}`
    : escapeSQLIdentifier(options.tableName, dialect)

  const columnNames = data.columns.map((col) => escapeSQLIdentifier(col.name, dialect)).join(', ')

  const lines: string[] = []

  // Add transaction wrapper if requested
  if (options.includeTransaction) {
    lines.push('BEGIN;')
    lines.push('')
  }

  // Add header comment
  lines.push(`-- Exported ${data.rows.length} rows from ${options.tableName}`)
  lines.push(`-- Generated at ${new Date().toISOString()}`)
  lines.push('')

  if (batchSize === 1) {
    // Single row per INSERT
    for (const row of data.rows) {
      const values = data.columns
        .map((col) => escapeSQLValue(row[col.name], col.dataType, dialect))
        .join(', ')
      lines.push(`INSERT INTO ${qualifiedName} (${columnNames}) VALUES (${values});`)
    }
  } else {
    // Batch INSERT (multiple rows per statement)
    for (let i = 0; i < data.rows.length; i += batchSize) {
      const batch = data.rows.slice(i, i + batchSize)
      const valuesClauses = batch.map((row) => {
        const values = data.columns
          .map((col) => escapeSQLValue(row[col.name], col.dataType, dialect))
          .join(', ')
        return `(${values})`
      })

      lines.push(`INSERT INTO ${qualifiedName} (${columnNames})`)
      lines.push(`VALUES ${valuesClauses.join(',\n       ')};`)
      lines.push('')
    }
  }

  // Close transaction if opened
  if (options.includeTransaction) {
    lines.push('')
    lines.push('COMMIT;')
  }

  return lines.join('\n')
}

export function serializeExport(
  data: ExportData,
  format: ExportFormat,
  options?: SQLExportOptions
): string {
  switch (format) {
    case 'csv':
      return exportToCSV(data)
    case 'json':
      return exportToJSON(data)
    case 'sql':
      return exportToSQL(data, options ?? { tableName: 'query_result' })
    case 'markdown':
      return exportToMarkdown(data)
  }
}

export const MASKED_PLACEHOLDER = '[MASKED]'

export function maskExportData(data: ExportData, maskedColumns: Set<string>): ExportData {
  if (maskedColumns.size === 0) return data

  return {
    ...data,
    rows: data.rows.map((row) => {
      const newRow = { ...row }
      for (const column of maskedColumns) {
        newRow[column] = MASKED_PLACEHOLDER
      }
      return newRow
    })
  }
}

function getExportExtension(format: ExportFormat): string {
  switch (format) {
    case 'markdown':
      return 'md'
    default:
      return format
  }
}

function getExportMimeType(format: ExportFormat): string {
  switch (format) {
    case 'csv':
      return 'text/csv'
    case 'json':
      return 'application/json'
    case 'sql':
      return 'text/sql'
    case 'markdown':
      return 'text/markdown'
  }
}

function ensureExportExtension(filename: string, format: ExportFormat): string {
  const extension = getExportExtension(format)
  return filename.endsWith(`.${extension}`) ? filename : `${filename}.${extension}`
}

// Trigger download in browser
export function downloadFile(content: string | Blob, filename: string, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function downloadExport(
  data: ExportData,
  format: ExportFormat,
  filename: string,
  options?: SQLExportOptions
): void {
  const content = serializeExport(data, format, options)
  downloadFile(content, ensureExportExtension(filename, format), getExportMimeType(format))
}

export async function copyExportToClipboard(
  data: ExportData,
  format: ExportFormat,
  options?: SQLExportOptions
): Promise<void> {
  const content = serializeExport(data, format, options)
  await navigator.clipboard.writeText(content)
}

// Export and download CSV
export function downloadCSV(data: ExportData, filename: string): void {
  downloadExport(data, 'csv', filename)
}

// Export and download JSON
export function downloadJSON(data: ExportData, filename: string): void {
  downloadExport(data, 'json', filename)
}

// Export and download SQL
export function downloadSQL(data: ExportData, filename: string, options: SQLExportOptions): void {
  downloadExport(data, 'sql', filename, options)
}

// Generate default filename based on timestamp and optional table name
export function generateExportFilename(tableName?: string): string {
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:.]/g, '-')
  return tableName ? `${tableName}_${timestamp}` : `query_result_${timestamp}`
}
