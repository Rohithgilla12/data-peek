/**
 * Which URLs may run inside an app window, and which may be handed to the OS.
 *
 * The preload bridge (`window.api`) is injected into every page a window loads,
 * so any page other than the app's own renderer must never be loaded in one.
 * Pure functions only — the Electron wiring lives in `navigation-guard.ts`.
 */

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

export interface AppOrigin {
  /** Dev server URL (`ELECTRON_RENDERER_URL`); trusted by origin. */
  devServerUrl?: string
  /** `file:` URL of the packaged renderer's index.html; trusted by exact path. */
  rendererFileUrl: string
}

/** True only for the app's own renderer page. Query string and hash are ignored. */
export function isAppUrl(url: string, origin: AppOrigin): boolean {
  const target = parse(url)
  if (!target) return false

  if (origin.devServerUrl) {
    const dev = parse(origin.devServerUrl)
    if (dev && (target.protocol === 'http:' || target.protocol === 'https:')) {
      return target.origin === dev.origin
    }
  }

  const renderer = parse(origin.rendererFileUrl)
  if (!renderer || target.protocol !== 'file:') return false
  return target.host === renderer.host && target.pathname === renderer.pathname
}

/** True for URLs that are safe to pass to `shell.openExternal`. */
export function isSafeExternalUrl(url: string): boolean {
  const target = parse(url)
  return target !== null && EXTERNAL_PROTOCOLS.has(target.protocol)
}
