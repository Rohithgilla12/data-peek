import { app, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { is } from '@electron-toolkit/utils'
import { createLogger } from './lib/logger'
import { isAppUrl, isSafeExternalUrl, type AppOrigin } from './navigation-policy'

const log = createLogger('navigation-guard')

function appOrigin(): AppOrigin {
  return {
    devServerUrl: is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined,
    rendererFileUrl: pathToFileURL(join(__dirname, '../renderer/index.html')).href
  }
}

/** Open a URL in the OS default handler, but only for http(s) and mailto. */
export function openExternalSafely(url: string): void {
  if (!isSafeExternalUrl(url)) {
    log.warn('Refused to open external URL with a disallowed scheme:', url)
    return
  }
  void shell.openExternal(url)
}

/**
 * Keep every window on the app's own renderer. A page that is not the renderer
 * would still get the preload bridge, so any other navigation is cancelled and
 * http(s) links go to the system browser instead.
 */
function installNavigationLock(): void {
  const origin = appOrigin()

  app.on('web-contents-created', (_event, contents) => {
    // Fires for main frames and subframes, before `will-navigate`.
    contents.on('will-frame-navigate', (details) => {
      if (isAppUrl(details.url, origin)) return
      details.preventDefault()
      if (details.isMainFrame) openExternalSafely(details.url)
    })

    // Backstop for main-frame navigations; opening is handled above.
    contents.on('will-navigate', (details) => {
      if (!isAppUrl(details.url, origin)) details.preventDefault()
    })

    contents.on('will-redirect', (details) => {
      if (!isAppUrl(details.url, origin)) details.preventDefault()
    })

    contents.on('will-attach-webview', (event) => event.preventDefault())

    contents.setWindowOpenHandler(({ url }) => {
      openExternalSafely(url)
      return { action: 'deny' }
    })
  })
}

/**
 * Reject IPC from any frame that is not the app's renderer. Wraps
 * `ipcMain.handle` / `ipcMain.on` so every handler, present and future, is
 * covered without each one opting in. Must run before handlers are registered.
 */
function installIpcSenderCheck(): void {
  const origin = appOrigin()
  const isTrusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const url = event.senderFrame?.url
    return url !== undefined && isAppUrl(url, origin)
  }

  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener): void => {
    handle(channel, (event, ...args) => {
      if (!isTrusted(event)) {
        log.warn(`Rejected IPC '${channel}' from untrusted frame:`, event.senderFrame?.url)
        throw new Error('IPC sender is not the data-peek renderer')
      }
      return listener(event, ...args)
    })
  }

  const on = ipcMain.on.bind(ipcMain)
  ipcMain.on = (channel, listener) =>
    on(channel, (event: IpcMainEvent, ...args: unknown[]) => {
      if (!isTrusted(event)) {
        log.warn(`Dropped IPC '${channel}' from untrusted frame:`, event.senderFrame?.url)
        return
      }
      listener(event, ...args)
    })
}

let installed = false

/** Install the navigation lock and IPC sender check. Call once, before any IPC or window setup. */
export function installNavigationGuard(): void {
  if (installed) return
  installed = true
  installNavigationLock()
  installIpcSenderCheck()
}
