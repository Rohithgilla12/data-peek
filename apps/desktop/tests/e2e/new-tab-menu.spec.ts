import { test, expect } from './fixtures/electron-app'
import { startSeededPostgres, type SeededPostgres } from './fixtures/postgres'

/**
 * The + button in the tab bar offers Ask or SQL. Picking Ask must leave focus in the new
 * composer, not hand it back to the + button, so typing straight away lands in the prompt.
 */

let pg: SeededPostgres

test.beforeAll(async () => {
  pg = await startSeededPostgres()
})

test.afterAll(async () => {
  await pg?.stop()
})

test.beforeEach(async ({ window }) => {
  await window.evaluate(async (cfg) => {
    await window.api.connections.add(cfg)
  }, pg.config)
  await window.reload()
  await window.locator('[data-sidebar="menu-button"]').first().click()
  await window.locator('[role="menuitem"]').filter({ hasText: pg.config.name }).click()
  await expect(window.getByLabel('Ask a question or type SQL')).toBeVisible({ timeout: 15000 })
})

test('+ then Ask leaves the new composer ready to type', async ({ window }) => {
  await window.getByRole('button', { name: 'New tab', exact: true }).click()
  await window.getByRole('menuitem', { name: /Ask/ }).click()

  const composer = window.locator('[aria-label="Ask a question or type SQL"]:focus')
  await expect(composer).toHaveCount(1)
  await window.keyboard.type('hello')
  await expect(composer).toHaveValue('hello')
})

test('+ then SQL query opens the SQL editor', async ({ window }) => {
  await window.getByRole('button', { name: 'New tab', exact: true }).click()
  await window.getByRole('menuitem', { name: /SQL query/ }).click()

  await expect(window.locator('.monaco-editor').first()).toBeVisible()
  await expect(window.getByRole('button', { name: 'New tab', exact: true })).not.toBeFocused()
})
