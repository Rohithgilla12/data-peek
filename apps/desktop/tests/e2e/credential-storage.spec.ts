import { test, expect } from './fixtures/electron-app'

/**
 * Issue #409: without OS secure storage the app saves credentials in plaintext, and has
 * to say so. `--password-store=basic` puts Linux in that state whether or not the
 * machine has a keyring; other platforms have no equivalent switch.
 */
test.skip(process.platform !== 'linux', 'secure storage can only be switched off on Linux')
test.use({ launchArgs: ['--password-store=basic'] })

const NOTICE = 'Credentials are stored unencrypted'

test('says credentials and the MCP token are stored unencrypted', async ({ window }) => {
  await expect(window.getByText(NOTICE)).toBeVisible()

  await window.getByRole('button', { name: 'Add connection' }).first().click()
  const dialog = window.getByRole('dialog')
  await expect(dialog).toContainText('your credentials will be stored unencrypted')
  await expect(dialog).not.toContainText('stored securely')
  await window.keyboard.press('Escape')

  await window.getByRole('link', { name: 'Settings' }).click()
  await window.locator('nav').getByRole('button', { name: 'Integrations', exact: true }).click()
  await expect(window.getByText('this token is stored unencrypted')).toBeVisible()
})

test('shows the notice only once', async ({ window }) => {
  await expect(window.getByText(NOTICE)).toBeVisible()

  await window.reload()
  await expect(window.getByRole('button', { name: 'Add connection' }).first()).toBeVisible()
  await expect
    .poll(() => window.evaluate(() => window.api.connections.storageStatus()))
    .toEqual({ success: true, data: { encrypted: false } })
  await expect(window.getByText(NOTICE)).toHaveCount(0)
})
