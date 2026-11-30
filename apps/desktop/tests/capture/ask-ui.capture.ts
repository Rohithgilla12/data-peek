import { _electron } from '@playwright/test'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test as recordingTest, expect } from './fixtures/recording-app'

const MAIN_ENTRY = resolve(__dirname, '..', '..', 'out', 'main', 'index.js')
const OUT_DIR = resolve(__dirname, '..', '..', 'test-results', 'ask-ui')
const SIZE = { width: 1280, height: 800 }

const test = recordingTest.extend({
  recordedApp: async ({ userDataDir }, use) => {
    if (!existsSync(MAIN_ENTRY)) throw new Error('Run `pnpm build` first.')
    const app = await _electron.launch({
      args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
      env: { ...process.env, DP_E2E: '1', NODE_ENV: 'production' }
    })
    await use(app)
    await app.close()
  }
})

/**
 * Stills of the Ask composer and the connection dialog in both themes.
 * Run: `pnpm capture -g ask-ui`, output in `test-results/ask-ui/`.
 */
for (const theme of ['light', 'dark'] as const) {
  test(`ask-ui ${theme}`, async ({ window, recordedApp, pg }) => {
    mkdirSync(OUT_DIR, { recursive: true })
    await recordedApp.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setContentSize(size.width, size.height)
    }, SIZE)
    const shot = async (name: string): Promise<void> => {
      await window.waitForTimeout(500)
      await window.screenshot({ path: resolve(OUT_DIR, `${theme}-${name}.png`) })
    }

    await window.evaluate(async () => {
      await window.api.ai.setMultiProviderConfig({
        providers: { ollama: { baseUrl: 'http://localhost:11434' } },
        activeProvider: 'ollama',
        activeModels: { ollama: 'llama3' }
      })
    })
    await window.addInitScript((t) => localStorage.setItem('data-peek-theme', t), theme)
    await window.reload()
    await window.waitForSelector('#root', { timeout: 15000 })
    await expect(window.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await shot('pick-database')

    await window.locator('[data-sidebar="menu-button"]').first().click()
    await window.locator('[role="menuitem"]').filter({ hasText: pg.config.name }).click()
    await expect(window.locator('header').getByText(pg.config.name)).toBeVisible({ timeout: 8000 })

    const input = window.getByLabel('Ask a question or type SQL')
    await expect(input).toBeVisible({ timeout: 15000 })
    await expect(window.getByText('What do you want to know?')).toBeVisible()
    await window.waitForTimeout(1500)
    await shot('ask-empty')

    await input.fill('Which organizations have the most paid invoices')
    await shot('ask-question')

    await input.fill(
      'SELECT id, status, amount_cents FROM invoices ORDER BY created_at DESC LIMIT 20'
    )
    await shot('ask-sql-auto')

    await input.press('Tab')
    await shot('ask-sql-flipped')

    await input.fill('')
    await input.press('Tab')
    await shot('ask-empty-after-tab')
    await input.press('Escape')

    await input.fill(
      'SELECT id, status, amount_cents FROM invoices ORDER BY created_at DESC LIMIT 5'
    )
    await input.press('Enter')
    await expect(window.getByText(/5 rows/).first()).toBeVisible({ timeout: 15000 })
    await shot('ask-sql-result')

    await window.locator('[data-sidebar="menu-button"]').first().click()
    await window.getByRole('menuitem', { name: /add connection/i }).click()
    const dialog = window.getByTestId('connection-dialog')
    await expect(dialog).toBeVisible({ timeout: 5000 })
    await shot('connection-dialog')
    await dialog.getByRole('button', { name: /ClickHouse/ }).click()
    await shot('connection-dialog-clickhouse')
    await dialog.getByRole('button', { name: /SQLite/ }).click()
    await shot('connection-dialog-sqlite')
  })
}
