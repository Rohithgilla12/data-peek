import { describe, expect, it } from 'vitest'
import { isAppUrl, isSafeExternalUrl } from '../navigation-policy'

const packaged = {
  rendererFileUrl: 'file:///opt/data-peek/resources/app.asar/out/renderer/index.html'
}
const dev = { ...packaged, devServerUrl: 'http://localhost:5173' }

describe('isAppUrl', () => {
  it('trusts the packaged renderer page, ignoring query and hash', () => {
    expect(isAppUrl(packaged.rendererFileUrl, packaged)).toBe(true)
    expect(isAppUrl(`${packaged.rendererFileUrl}?x=1#/notebooks`, packaged)).toBe(true)
  })

  it('rejects remote pages, as a notebook link would load', () => {
    expect(isAppUrl('http://127.0.0.1:8917/runbook.html', packaged)).toBe(false)
    expect(isAppUrl('https://example.com/', packaged)).toBe(false)
  })

  it('rejects other local files and non-navigable schemes', () => {
    expect(isAppUrl('file:///tmp/evil.html', packaged)).toBe(false)
    expect(
      isAppUrl('file:///opt/data-peek/resources/app.asar/out/renderer/other.html', packaged)
    ).toBe(false)
    expect(isAppUrl('data:text/html,<script>1</script>', packaged)).toBe(false)
    expect(isAppUrl('javascript:alert(1)', packaged)).toBe(false)
    expect(isAppUrl('about:blank', packaged)).toBe(false)
    expect(isAppUrl('not a url', packaged)).toBe(false)
  })

  it('in dev, trusts only the dev server origin', () => {
    expect(isAppUrl('http://localhost:5173/', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5173/src/index.html?x', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false)
    expect(isAppUrl('http://127.0.0.1:8917/runbook.html', dev)).toBe(false)
  })
})

describe('isSafeExternalUrl', () => {
  it('allows http, https, and mailto', () => {
    expect(isSafeExternalUrl('https://github.com/x')).toBe(true)
    expect(isSafeExternalUrl('http://127.0.0.1:8917/runbook.html')).toBe(true)
    expect(isSafeExternalUrl('mailto:someone@example.com')).toBe(true)
  })

  it('refuses schemes the OS would execute or open locally', () => {
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeExternalUrl('smb://host/share')).toBe(false)
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeExternalUrl('ms-msdt:/id')).toBe(false)
    expect(isSafeExternalUrl('')).toBe(false)
  })
})
