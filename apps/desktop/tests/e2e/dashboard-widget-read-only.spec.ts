import type { Page } from '@playwright/test'
import { test, expect } from './fixtures/electron-app'
import { startSeededPostgres, type SeededPostgres } from './fixtures/postgres'

/**
 * Dashboard widgets only display data, and their SQL can come from an imported
 * file, so a widget run must never change the database.
 */

let pg: SeededPostgres

test.beforeAll(async () => {
  pg = await startSeededPostgres()
})

test.afterAll(async () => {
  await pg?.stop()
})

async function sql(window: Page, query: string): Promise<Array<Record<string, unknown>>> {
  const res = await window.evaluate(([cfg, q]) => window.api.db.query(cfg, q), [
    pg.config,
    query
  ] as const)
  expect(res.success, res.error).toBe(true)
  return (res.data as { rows: Array<Record<string, unknown>> }).rows
}

async function runWidget(window: Page, connectionId: string, query: string) {
  const widget = {
    id: 'w-e2e',
    name: 'e2e',
    dataSource: { type: 'inline', sql: query, connectionId },
    config: {},
    layout: { x: 0, y: 0, w: 4, h: 3 },
    createdAt: 0,
    updatedAt: 0
  } as unknown as Parameters<typeof window.api.dashboards.executeWidget>[0]
  const res = await window.evaluate((w) => window.api.dashboards.executeWidget(w), widget)
  expect(res.success, res.error).toBe(true)
  return res.data!
}

test('a widget reads data but cannot write it', async ({ window }) => {
  const added = await window.evaluate((cfg) => window.api.connections.add(cfg), pg.config)
  expect(added.success, added.error).toBe(true)
  const connectionId = added.data!.id

  await sql(window, 'DROP TABLE IF EXISTS widget_e2e')
  await sql(window, 'CREATE TABLE widget_e2e (id int PRIMARY KEY)')
  await sql(window, 'INSERT INTO widget_e2e VALUES (1), (2), (3)')

  const read = await runWidget(window, connectionId, 'SELECT id FROM widget_e2e ORDER BY id')
  expect(read.success, read.error).toBe(true)
  expect(read.data).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
  expect(read.fields?.map((f) => f.name)).toEqual(['id'])

  for (const attack of [
    'DELETE FROM widget_e2e',
    "SELECT '--'; DELETE FROM widget_e2e",
    'WITH gone AS (DELETE FROM widget_e2e RETURNING id) SELECT * FROM gone'
  ]) {
    const run = await runWidget(window, connectionId, attack)
    expect(run.success, attack).toBe(false)
  }
  expect(await sql(window, 'SELECT count(*)::int AS n FROM widget_e2e')).toEqual([{ n: 3 }])
})
