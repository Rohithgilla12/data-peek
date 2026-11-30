import { test, expect } from './fixtures/electron-app'
import { startSeededPostgres, type SeededPostgres } from './fixtures/postgres'

/**
 * The Ask composer answers questions or runs SQL. These pin that the choice is
 * a visible control, reachable by click and by Tab, including on an empty input.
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

test('the mode switch works by click and by Tab on an empty input', async ({ window }) => {
  const input = window.getByLabel('Ask a question or type SQL')
  const modes = window.getByRole('group', { name: 'What the input does' })
  const ask = modes.getByRole('button', { name: 'Ask' })
  const sql = modes.getByRole('button', { name: 'SQL' })

  await expect(ask).toHaveAttribute('aria-pressed', 'true')
  await expect(sql).toHaveAttribute('aria-pressed', 'false')

  await sql.click()
  await expect(sql).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('placeholder', /^Type SQL to run on /)
  await expect(window.getByRole('button', { name: 'Run', exact: true })).toBeVisible()

  await input.press('Tab')
  await expect(ask).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()

  await input.press('Tab')
  await expect(sql).toHaveAttribute('aria-pressed', 'true')

  await input.press('Escape')
  await expect(ask).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()

  await input.press('Escape')
  await expect(input).not.toBeFocused()
})

test('typed SQL is detected, says so, and runs', async ({ window }) => {
  const input = window.getByLabel('Ask a question or type SQL')
  const modes = window.getByRole('group', { name: 'What the input does' })

  await input.fill('how many users signed up')
  await expect(window.getByText('Looks like a question')).toBeVisible()
  await expect(modes.getByRole('button', { name: 'Ask' })).toHaveAttribute('aria-pressed', 'true')

  await input.fill('SELECT id FROM users ORDER BY email LIMIT 3')
  await expect(window.getByText('Looks like SQL')).toBeVisible()
  await expect(modes.getByRole('button', { name: 'SQL' })).toHaveAttribute('aria-pressed', 'true')

  await input.press('Enter')
  await expect(window.getByText(/3 rows/).first()).toBeVisible({ timeout: 15000 })
})
