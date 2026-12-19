import type { ConnectionConfig, DatabaseType } from '@shared/index'
import { getAdapter, type AdapterQueryResult } from '../db-adapter'
import { parseStatementsWithLines } from '../lib/parse-statements'

export const MCP_MAX_ROWS = 500
// Bound how long a single read-only query may run (enforced server-side on
// PostgreSQL and ClickHouse; on MySQL and SQL Server the client cancels it). The read-only keyword
// guard can't catch side-effecting or slow functions inside a SELECT (e.g.
// pg_sleep), and the row cap is applied after the full result is fetched — a
// statement timeout puts a hard ceiling on both a runaway query and a
// SELECT pg_sleep(600) DoS through a tool advertised as safe.
export const MCP_READ_TIMEOUT_MS = 30_000

const READ_FIRST_KEYWORDS = new Set([
  'select',
  'show',
  'explain',
  'describe',
  'desc',
  'with',
  'values',
  'table'
])
// Transaction control is listed because T-SQL needs no `;` between statements:
// `SELECT 1 COMMIT WRITETEXT ...` parses as one statement, and its COMMIT would
// end the transaction the caller rolls back. `NEXT VALUE FOR` advances a SQL
// Server sequence, which a rollback does not undo.
const WRITE_KEYWORDS =
  /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|vacuum|exec|execute|call|copy|into|begin|commit|rollback|savepoint|updatetext|writetext)\b|\bnext\s+value\s+for\b/i

// Functions that act outside the read-only transaction: open another connection,
// touch the server's files or network, or signal other sessions. Matched as a call
// (`name(`), so columns with these names still work.
const SIDE_EFFECT_FUNCTIONS: Partial<Record<DatabaseType, RegExp>> = {
  postgresql:
    /\b(dblink\w*|lo_\w+|pg_terminate_backend|pg_cancel_backend|pg_read_file|pg_read_binary_file|pg_ls_\w+|pg_file_\w+|pg_reload_conf|pg_rotate_logfile|pg_stat_reset\w*|pg_advisory\w*|set_config)\s*\(/i,
  mysql: /\b(load_file|sys_exec|sys_eval|get_lock)\s*\(/i,
  mssql: /\b(openrowset|openquery|opendatasource|openxml)\s*\(/i,
  clickhouse:
    /\b(url|urlcluster|s3|s3cluster|gcs|azureblobstorage|hdfs|file|remote|remotesecure|cluster|clusterallreplicas|mysql|postgresql|mongodb|redis|jdbc|odbc|sqlite|executable)\s*\(/i
}

// Literal and comment syntax per dialect, as one alternation so a single
// left-to-right pass decides which construct starts first: `/*'*/` is a comment,
// `'--'` is a string. Group order in each pattern matters only for ties.
const LINE = String.raw`--[^\n]*`
const BLOCK = String.raw`\/\*[\s\S]*?\*\/`
const SINGLE = String.raw`'(?:[^']|'')*'`
const DOUBLE = String.raw`"(?:[^"]|"")*"`
const BACKTICK = '`(?:[^`]|``)*`'
const BRACKET = String.raw`\[(?:[^\]]|\]\])*\]`
const DOLLAR = String.raw`\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$`
const TOKENS: Record<DatabaseType, RegExp> = {
  postgresql: new RegExp([LINE, BLOCK, DOLLAR, SINGLE, DOUBLE].join('|'), 'g'),
  // MySQL needs whitespace after `--` for a comment (`1--1` is arithmetic).
  mysql: new RegExp(
    [String.raw`(?:--(?=\s|$)|#)[^\n]*`, BLOCK, SINGLE, DOUBLE, BACKTICK].join('|'),
    'g'
  ),
  clickhouse: new RegExp(
    [String.raw`(?:--|#)[^\n]*`, BLOCK, SINGLE, DOUBLE, BACKTICK].join('|'),
    'g'
  ),
  mssql: new RegExp([LINE, BLOCK, SINGLE, DOUBLE, BRACKET].join('|'), 'g'),
  sqlite: new RegExp([LINE, BLOCK, SINGLE, DOUBLE, BACKTICK, BRACKET].join('|'), 'g')
}

const READ_ONLY_ERROR = 'This tool is read-only; use execute_statement for writes or DDL'

interface Stripped {
  /** Literals, quoted identifiers, and comments blanked: for keyword checks. */
  keywords: string
  /** Same, but quoted identifiers keep their name: `"dblink_exec"(…)` is still a call. */
  calls: string
}

/**
 * Remove comments and literals in one pass. Throws when the text can't be read
 * unambiguously: a dangling quote or comment, a MySQL executable comment, or a
 * backslash where the dialect or a server setting may treat it as an escape.
 */
function stripLiterals(sql: string, dbType: DatabaseType): Stripped {
  if (dbType !== 'mssql' && dbType !== 'sqlite' && sql.includes('\\')) {
    // Whether `\'` ends a string depends on server settings (MySQL
    // NO_BACKSLASH_ESCAPES, Postgres standard_conforming_strings, E'' strings).
    throw new Error(`${READ_ONLY_ERROR} (backslashes can't be checked safely here)`)
  }
  const keywords: string[] = []
  const calls: string[] = []
  let last = 0
  for (const match of sql.matchAll(TOKENS[dbType])) {
    const token = match[0]
    const before = sql.slice(last, match.index)
    last = match.index + token.length
    if (token.startsWith('/*!') || token.startsWith('/*M!')) {
      throw new Error(`${READ_ONLY_ERROR} (executable comments aren't allowed)`)
    }
    const isComment = token.startsWith('--') || token.startsWith('#') || token.startsWith('/*')
    const isIdentifier = /^["`[]/.test(token)
    keywords.push(before, isComment ? ' ' : isIdentifier ? ' "" ' : " '' ")
    calls.push(before, isComment ? ' ' : isIdentifier ? ` ${token.slice(1, -1)} ` : " '' ")
  }
  keywords.push(sql.slice(last))
  calls.push(sql.slice(last))
  const result = { keywords: keywords.join(''), calls: calls.join('') }
  const leftover = result.keywords.replace(/''|""/g, '')
  if (/['"`]|\/\*/.test(leftover) || (dbType === 'postgresql' && /\$[A-Za-z_]*\$/.test(leftover))) {
    throw new Error(`${READ_ONLY_ERROR} (unterminated quote or comment)`)
  }
  return result
}

export function assertSingleReadStatement(sql: string, dbType: DatabaseType): string {
  const statements = parseStatementsWithLines(sql, dbType)
  if (statements.length !== 1) {
    throw new Error('This tool accepts a single statement; use one tool call per statement')
  }
  const stmt = statements[0].sql.trim()
  const { keywords, calls } = stripLiterals(stmt, dbType)
  const body = keywords.trim().replace(/;\s*$/, '')
  if (body.includes(';')) {
    throw new Error('This tool accepts a single statement; use one tool call per statement')
  }
  const first = body.match(/^[\s(]*([a-z]+)/i)?.[1]?.toLowerCase() ?? ''
  const sideEffects = SIDE_EFFECT_FUNCTIONS[dbType]
  if (
    !READ_FIRST_KEYWORDS.has(first) ||
    WRITE_KEYWORDS.test(body) ||
    (sideEffects !== undefined && sideEffects.test(calls))
  ) {
    throw new Error(READ_ONLY_ERROR)
  }
  return stmt
}

export async function runReadOnlyQuery(
  config: ConnectionConfig,
  sql: string,
  { maxRows = MCP_MAX_ROWS, executionId }: { maxRows?: number; executionId?: string } = {}
): Promise<AdapterQueryResult> {
  const stmt = assertSingleReadStatement(sql, config.dbType || 'postgresql')
  const cap = Math.min(Math.max(1, maxRows), MCP_MAX_ROWS)
  const result = await getAdapter(config).queryReadOnly(config, stmt, {
    timeoutMs: MCP_READ_TIMEOUT_MS,
    maxRows: cap,
    executionId
  })
  return { ...result, rows: result.rows.slice(0, cap) }
}
