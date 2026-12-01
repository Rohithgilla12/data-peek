export type SQLDialect = "postgresql" | "mysql" | "mssql" | "standard";

const SQL_KEYWORDS = new Set([
  "select",
  "from",
  "where",
  "insert",
  "update",
  "delete",
  "create",
  "drop",
  "alter",
  "table",
  "index",
  "view",
  "order",
  "by",
  "group",
  "having",
  "join",
  "left",
  "right",
  "inner",
  "outer",
  "cross",
  "full",
  "on",
  "and",
  "or",
  "not",
  "null",
  "true",
  "false",
  "as",
  "in",
  "is",
  "like",
  "between",
  "case",
  "when",
  "then",
  "else",
  "end",
  "user",
  "role",
  "grant",
  "revoke",
  "limit",
  "offset",
  "values",
  "set",
  "primary",
  "key",
  "foreign",
  "references",
  "unique",
  "check",
  "default",
  "constraint",
  "asc",
  "desc",
  "distinct",
  "all",
  "any",
  "exists",
  "union",
  "intersect",
  "except",
  "into",
  "with",
  "recursive",
  "using",
  "natural",
  "partition",
  "over",
  "window",
  "row",
  "rows",
  "range",
  "current",
  "first",
  "last",
  "next",
  "prior",
  "fetch",
  "percent",
  "only",
  "ties",
]);

export function isSQLKeyword(word: string): boolean {
  return SQL_KEYWORDS.has(word.toLowerCase());
}

export function escapeSQLIdentifier(
  name: string,
  dialect: SQLDialect = "standard",
): string {
  // Postgres folds bare names to lowercase, so any uppercase letter needs quoting.
  const needsQuoting = !/^[a-z_][a-z0-9_]*$/.test(name) || isSQLKeyword(name);

  if (!needsQuoting) {
    return name;
  }

  switch (dialect) {
    case "mysql":
      return `\`${name.replace(/`/g, "``")}\``;
    case "mssql":
      return `[${name.replace(/\]/g, "]]")}]`;
    default:
      return `"${name.replace(/"/g, '""')}"`;
  }
}

// MySQL reads backslash as an escape character inside string literals.
function quoteString(value: string, dialect: SQLDialect): string {
  const escaped = dialect === "mysql" ? value.replace(/\\/g, "\\\\") : value;
  return `'${escaped.replace(/'/g, "''")}'`;
}

/**
 * MySQL rejects the `T...Z` ISO form for DATETIME and TIMESTAMP. mysql2 builds a Date
 * from the local wall-clock value, so local time gives back the stored value.
 */
function mysqlDateTime(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const ms = date.getMilliseconds();
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    (ms ? `.${pad(ms, 3)}` : "")
  );
}

export function escapeSQLValue(
  value: unknown,
  dataType: string,
  dialect: SQLDialect = "standard",
): string {
  if (value === null || value === undefined) {
    return "NULL";
  }

  const lowerType = dataType.toLowerCase();

  // Boolean types
  if (lowerType.includes("bool") || lowerType === "bit") {
    if (dialect === "mysql" || dialect === "mssql") {
      return value ? "1" : "0";
    }
    return value ? "TRUE" : "FALSE";
  }

  // Handle special numeric values
  if (typeof value === "number") {
    if (Number.isNaN(value)) {
      return dialect === "postgresql" ? "'NaN'::float" : "NULL";
    }
    if (!Number.isFinite(value)) {
      if (dialect === "postgresql") {
        return value > 0 ? "'Infinity'::float" : "'-Infinity'::float";
      }
      return "NULL";
    }
  }

  // Handle BigInt
  if (typeof value === "bigint") {
    return value.toString();
  }

  // Numeric types - don't quote
  if (
    lowerType.includes("int") ||
    lowerType.includes("numeric") ||
    lowerType.includes("decimal") ||
    lowerType.includes("float") ||
    lowerType.includes("double") ||
    lowerType.includes("real") ||
    lowerType.includes("money") ||
    lowerType.includes("serial") ||
    lowerType === "number"
  ) {
    const numVal = Number(value);
    if (!Number.isNaN(numVal)) {
      return String(value);
    }
  }

  // UUID types
  if (lowerType.includes("uuid") || lowerType.includes("uniqueidentifier")) {
    const strValue = String(value);
    return quoteString(strValue, dialect);
  }

  // Date/Time types
  if (
    lowerType.includes("date") ||
    lowerType.includes("time") ||
    lowerType.includes("timestamp")
  ) {
    if (value instanceof Date) {
      // mysql2 returns an Invalid Date for zero dates ('0000-00-00 00:00:00').
      if (Number.isNaN(value.getTime())) {
        return "NULL";
      }
      if (dialect === "mysql" && lowerType !== "date") {
        return `'${mysqlDateTime(value)}'`;
      }
      const isoString = value.toISOString();
      if (lowerType === "date") {
        return `'${isoString.split("T")[0]}'`;
      }
      if (lowerType === "time" || lowerType === "time without time zone") {
        return `'${isoString.split("T")[1].replace("Z", "")}'`;
      }
      return `'${isoString}'`;
    }
    const strValue = String(value);
    return quoteString(strValue, dialect);
  }

  // Binary/Bytea types
  if (
    lowerType.includes("bytea") ||
    lowerType.includes("binary") ||
    lowerType.includes("blob") ||
    lowerType.includes("varbinary")
  ) {
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
      const bytes =
        value instanceof ArrayBuffer ? new Uint8Array(value) : value;
      const hex = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      if (dialect === "postgresql") {
        return `'\\x${hex}'`;
      }
      if (dialect === "mysql") {
        return `X'${hex}'`;
      }
      if (dialect === "mssql") {
        return `0x${hex}`;
      }
      return `'${hex}'`;
    }
    const strValue = String(value);
    return quoteString(strValue, dialect);
  }

  // JSON/JSONB types
  if (lowerType.includes("json")) {
    const jsonStr = typeof value === "string" ? value : JSON.stringify(value);
    const quoted = quoteString(jsonStr, dialect);
    if (dialect === "postgresql" && lowerType === "jsonb") {
      return `${quoted}::jsonb`;
    }
    return quoted;
  }

  // Array types (PostgreSQL)
  if (
    lowerType.startsWith("_") ||
    lowerType.includes("[]") ||
    lowerType === "array"
  ) {
    if (Array.isArray(value)) {
      if (dialect === "postgresql") {
        const arrayLiteral = JSON.stringify(value)
          .replace(/^\[/, "{")
          .replace(/\]$/, "}")
          .replace(/'/g, "''");
        return `'${arrayLiteral}'`;
      }
      return quoteString(JSON.stringify(value), dialect);
    }
  }

  // Handle arrays that weren't caught by type
  if (Array.isArray(value)) {
    return quoteString(JSON.stringify(value), dialect);
  }

  // Object types
  if (typeof value === "object" && value !== null) {
    return quoteString(JSON.stringify(value), dialect);
  }

  // String and other types
  const stringValue = String(value);
  return quoteString(stringValue, dialect);
}
