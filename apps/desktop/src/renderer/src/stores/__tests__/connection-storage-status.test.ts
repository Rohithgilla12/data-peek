import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useConnectionStore } from '../connection-store'
import { useNotificationStore } from '../notification-store'

const storageStatus = vi.fn()
const saved = new Map<string, string>()

vi.stubGlobal('window', {
  api: {
    connections: {
      list: vi.fn().mockResolvedValue({ success: true, data: [] }),
      storageStatus
    }
  }
})
vi.stubGlobal('localStorage', {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key)
})

const notices = () => useNotificationStore.getState().notifications

async function launch(encrypted: boolean) {
  storageStatus.mockResolvedValue({ success: true, data: { encrypted } })
  useConnectionStore.setState({ isInitialized: false, credentialsEncrypted: null })
  useNotificationStore.setState({ notifications: [] })
  await useConnectionStore.getState().initializeConnections()
  await vi.waitFor(() => expect(useConnectionStore.getState().credentialsEncrypted).toBe(encrypted))
}

describe('credential storage status', () => {
  beforeEach(() => saved.clear())

  it('shows no notice when credentials are encrypted', async () => {
    await launch(true)
    expect(notices()).toHaveLength(0)
  })

  it('shows a notice that stays open, once across launches', async () => {
    await launch(false)
    expect(notices()).toMatchObject([
      { type: 'warning', title: 'Credentials are stored unencrypted', duration: 0 }
    ])

    await launch(false)
    expect(notices()).toHaveLength(0)
  })

  it('shows the notice again if secure storage came back and was lost once more', async () => {
    await launch(false)
    await launch(true)
    await launch(false)
    expect(notices()).toHaveLength(1)
  })

  it('still loads connections when the status check fails', async () => {
    storageStatus.mockRejectedValue(new Error('no handler'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useConnectionStore.setState({ isInitialized: false, credentialsEncrypted: null })
    useNotificationStore.setState({ notifications: [] })

    await useConnectionStore.getState().initializeConnections()

    expect(useConnectionStore.getState().isInitialized).toBe(true)
    expect(useConnectionStore.getState().credentialsEncrypted).toBeNull()
    expect(notices()).toHaveLength(0)
  })
})
