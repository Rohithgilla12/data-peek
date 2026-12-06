---
workflow: motion-graphics
flow: automation
storyboard: no
message: "Query ClickHouse with exact 64-bit results, native column types, and 7-day query_log performance analysis"
destination: README.md Connections and security section and datapeek.dev /databases/clickhouse
aspect: 16:10
length: 8s
language: en
---

# clickhouse

An 8 s seamless loop (1920 × 1200, 30 fps, no audio) for the README and `/databases/clickhouse` on
datapeek.dev. Follow `../KIT.md` and `../design.md` exactly.

## What the viewer sees

A cropped data-peek query window connected to `analytics-ch` with `ClickHouse` shown as a plain
monospace label (no third-party brand logo). The editor toolbar shows `Run ⌘↵`, `Explain`, and
`Analyze` — deliberately omitting `Step` and `Auto-commit`, which are disabled for ClickHouse.

1. **Opening / loop anchor (0.0 to 0.4 s).** Empty SQL editor with a blinking `#6b8cf5` block
   cursor on line 1. The results pane shows the real empty state (`Write a query to get started`
   and the `⌘↵ Run` shortcut hint).
2. **Type & run ClickHouse SQL (0.4 to 2.4 s).** A five-line ClickHouse analytics query using
   ClickHouse-native functions (`toStartOfHour`, `uniqExact`, `count`) over `events` filtered by
   `event_date >= today() - 7` types glyph-by-glyph as the block cursor advances. Then `⌘↵`
   flashes and `Run` presses.
3. **Typed results & exact 64-bit values (2.4 to 5.0 s — dominant beat).** The column header lands
   with verbatim ClickHouse column type badges (`DateTime`, `LowCardinality(String)`, `UInt64`,
   `Decimal(18, 2)`), and five result rows cascade in (`expo.out`) with unrounded 64-bit `UInt64`
   integers and `Decimal(18, 2)` amounts. The results footer lands with a green status dot,
   `5 rows returned`, `42ms`, and the `Analyze` button.
4. **ClickHouse Performance Analysis (5.0 to 7.2 s).** The pointer glides to `Analyze` in the
   results footer and clicks it. The `Performance Analysis` panel slides open below the footer,
   showing `No issues found`, `Analyzed in 19ms`, the verbatim 7-day `system.query_log` runtime
   stats strip (`query_log, 7 days: 14 runs, p50 38 ms, p95 64 ms, reads 1.2M rows / 48 MB, peak 112 MB`),
   and `Query looks good!`.
5. **Seamless reset (7.2 to 8.0 s).** The panel, results footer, rows, and SQL exit (`power2.in`)
   back to the exact frame-0 empty editor state so frame 0 and the final frame match with no
   visible jump.

## Dominant motif

Typed ClickHouse columns (`LowCardinality(String)`, `UInt64`, `Decimal(18, 2)`, `DateTime`) with
exact 64-bit values cascading into the grid, followed by the live `system.query_log` stats strip
when Performance Analysis opens.

## Truth sources (copy is verbatim; read these before writing any UI)

- Toolbar `Run` + `⌘↵`, `Explain`, `Analyze`:
  - `apps/desktop/src/renderer/src/components/query-editor/editor-toolbar.tsx:131-143` (`Run` button with `PlayIcon` and `{keys.mod}{keys.enter}`)
  - `apps/desktop/src/renderer/src/components/query-editor/editor-toolbar.tsx:218-231` (`Explain` button with `ChartBarIcon`)
  - `apps/desktop/src/renderer/src/components/query-editor/editor-toolbar.tsx:243-256` (`Analyze` button with `ActivityIcon`)
- ClickHouse capabilities (no `Step`, `Auto-commit`, or inline edit; `performanceAnalysis: true`):
  - `packages/shared/src/db-capabilities.ts:96-113` (`clickhouse` capability row: `inlineEdit: false`, `transactions: false`, `stepThrough: false`, `performanceAnalysis: true`, `columnStats: true`)
  - `apps/desktop/src/renderer/src/components/query-editor/editor-toolbar.tsx:145` (`can.stepThrough`) and `:170` (`can.transactions`)
- Column header `col.dataType` badge:
  - `apps/desktop/src/renderer/src/components/data-table.tsx:412-417` (`<Badge variant="outline" ...>{col.dataType}</Badge>`)
- ClickHouse functions and data types:
  - `apps/desktop/src/renderer/src/constants/sql-functions.ts:71-105` (ClickHouse-specific functions including `uniqExact`)
  - `apps/desktop/src/renderer/src/constants/sql-types.ts:29-52` (ClickHouse-specific types including `UInt64`, `DateTime64`, `LowCardinality`)
- Results footer and empty state:
  - `apps/desktop/src/renderer/src/components/query-editor/query-results.tsx:417-421` (`bg-success` dot, `{rowCount} rows returned`, `{durationMs}ms`)
  - `apps/desktop/src/renderer/src/components/query-editor/query-results.tsx:453-485` (`Analyze` button gated by `tabResult && can.performanceAnalysis`)
  - `apps/desktop/src/renderer/src/components/query-editor/query-results.tsx:567` (`Write a query to get started`)
- Performance Analysis panel and ClickHouse `system.query_log` runtime stats format:
  - `apps/desktop/src/renderer/src/components/perf-indicator-panel.tsx:60` (`Performance Analysis`)
  - `apps/desktop/src/renderer/src/components/perf-indicator-panel.tsx:109` (`No issues found`)
  - `apps/desktop/src/renderer/src/components/perf-indicator-panel.tsx:115` (`Analyzed in {analysis.durationMs.toFixed(0)}ms`)
  - `apps/desktop/src/renderer/src/components/perf-indicator-panel.tsx:201-204` (`Query looks good!`, `No performance issues detected in this query.`)
  - `apps/desktop/src/renderer/src/components/perf-indicator-panel.tsx:234-246` (`describeRuntimeStats`: `query_log, ${stats.windowDays} days: ${runs}, p50 ..., p95 ..., reads ... rows / ..., peak ...`)
  - `apps/desktop/src/main/performance/clickhouse.ts:12` (`RUNTIME_WINDOW_DAYS = 7`)
  - `apps/desktop/src/main/performance/clickhouse.ts:110-168` (`RUNTIME_STATS_SQL` and `fetchRuntimeStats` querying `system.query_log`)

## Honesty notes

- `ClickHouse` appears only as a plain monospace label. No third-party logos or brand colours.
- `Step` and `Auto-commit` are intentionally absent from the toolbar because ClickHouse does not
  support step-through execution or manual transactions (`DB_CAPABILITIES.clickhouse`).
- Inline row editing controls are absent because `inlineEdit` is disabled for ClickHouse.
- Result numbers and `query_log` stats are illustrative sample data using the exact formatting
  produced by `describeRuntimeStats` and ClickHouse's native 64-bit types.
