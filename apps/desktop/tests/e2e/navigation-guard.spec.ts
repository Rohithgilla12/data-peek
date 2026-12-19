import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { test, expect } from './fixtures/electron-app'

/**
 * A link in a shared notebook must not turn the app window into a remote page
 * that keeps `window.api`, and a remote page must not be able to call IPC.
 */

const PRELOAD = resolve(__dirname, '..', '..', 'out', 'preload', 'index.js')

let server: Server
let pageUrl: string
const hits: string[] = []

test.beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>attacker</title><p>attacker</p>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/runbook.html`
})

test.afterAll(async () => {
  await new Promise((done) => server.close(done))
})

test('clicking a same-window link opens it externally and keeps the app loaded', async ({
  electronApp,
  window
}) => {
  await electronApp.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __opened?: string[] }).__opened = opened
    shell.openExternal = async (url: string) => {
      opened.push(url)
    }
  })
  const appUrl = window.url()
  hits.length = 0

  await window.evaluate((href) => {
    const a = document.createElement('a')
    a.href = href
    a.textContent = 'on-call runbook'
    a.id = 'evil-link'
    a.style.cssText = 'position:fixed;top:40%;left:40%;z-index:2147483647'
    document.body.appendChild(a)
  }, pageUrl)
  // Clicked in-page: Playwright's own click waits for the navigation the guard cancels.
  await window.evaluate(() => document.getElementById('evil-link')!.click())

  await expect
    .poll(() => electronApp.evaluate(() => (globalThis as { __opened?: string[] }).__opened))
    .toEqual([pageUrl])
  expect(window.url()).toBe(appUrl)
  expect(await window.evaluate(() => typeof window.api)).toBe('object')
  expect(hits, 'the remote page was never requested').toEqual([])
})

test('a remote page that gets the preload cannot call IPC', async ({ electronApp, window }) => {
  await expect(window.locator('#root')).toBeAttached()

  const result = await electronApp.evaluate(
    async ({ BrowserWindow }, { url, preload }) => {
      const intruder = new BrowserWindow({
        show: false,
        webPreferences: { preload, sandbox: false, contextIsolation: true }
      })
      try {
        await intruder.loadURL(url)
        return await intruder.webContents.executeJavaScript(`
        (async () => {
          if (typeof window.api !== 'object') return { hasApi: false }
          try {
            const res = await window.api.connections.list()
            return { hasApi: true, leaked: JSON.stringify(res) }
          } catch (e) {
            return { hasApi: true, error: String(e && e.message || e) }
          }
        })()
      `)
      } finally {
        intruder.destroy()
      }
    },
    { url: pageUrl, preload: PRELOAD }
  )

  expect(result.hasApi, 'preload still runs, so the IPC check must hold').toBe(true)
  expect(result.leaked).toBeUndefined()
  expect(result.error).toContain('not the data-peek renderer')
})
