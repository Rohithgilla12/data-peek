import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import net from 'net'
import { createHmac, randomBytes } from 'crypto'
import { Server, utils } from 'ssh2'
import type { ConnectionConfig } from '@shared/index'

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  dialog: { showMessageBox: vi.fn() }
}))
vi.mock('../storage', () => ({ DpStorage: { create: vi.fn() } }))

import { createTunnel, closeTunnel } from '../ssh-tunnel-service'
import { fingerprintOf, knownHostsHasKey, type HostKeyDeps } from '../ssh-host-keys'

const hostKey = utils.generateKeyPairSync('ed25519')
const hostKeyBlob = Buffer.from(hostKey.public.split(' ')[1], 'base64')

let sshServer: Server
let echo: net.Server
let sshPort: number
let echoPort: number

beforeAll(async () => {
  echo = net.createServer((s) => s.pipe(s))
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r))
  echoPort = (echo.address() as net.AddressInfo).port

  sshServer = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === 'pw') ctx.accept()
      else ctx.reject(['password'])
    })
    client.on('ready', () => {
      client.on('tcpip', (accept, _reject, info) => {
        const stream = accept()
        const upstream = net.connect(info.destPort, info.destIP)
        stream.pipe(upstream).pipe(stream)
      })
    })
    client.on('error', () => {})
  })
  await new Promise<void>((r) => sshServer.listen(0, '127.0.0.1', r))
  sshPort = (sshServer.address() as net.AddressInfo).port
})

afterAll(() => {
  sshServer.close()
  echo.close()
})

const config = (): ConnectionConfig =>
  ({
    id: 'c1',
    name: 'via bastion',
    host: '127.0.0.1',
    port: echoPort,
    ssh: true,
    sshConfig: {
      host: '127.0.0.1',
      port: sshPort,
      user: 'me',
      password: 'pw',
      authMethod: 'Password',
      privateKeyPath: ''
    }
  }) as unknown as ConnectionConfig

function deps(answer: boolean, saved: Record<string, string> = {}, knownHosts = '') {
  const prompt = vi.fn(async () => answer)
  const d: HostKeyDeps = {
    store: { get: (id) => saved[id], set: (id, fp) => void (saved[id] = fp) },
    prompt,
    readKnownHosts: async () => knownHosts
  }
  return { d, prompt, saved }
}

async function roundTrip(localPort: number): Promise<string> {
  const sock = net.connect(localPort, '127.0.0.1')
  sock.write('ping')
  const reply = await new Promise<string>((r) => sock.once('data', (b) => r(b.toString())))
  sock.destroy()
  return reply
}

describe('SSH tunnel host key check', () => {
  it('refuses a new host the user does not trust, and saves nothing', async () => {
    const { d, prompt, saved } = deps(false)
    await expect(createTunnel(config(), d)).rejects.toThrow(/host key .* was not trusted/)
    expect(prompt).toHaveBeenCalledWith(
      'new',
      expect.objectContaining({ fingerprint: fingerprintOf(hostKeyBlob), keyType: 'ssh-ed25519' }),
      undefined
    )
    expect(saved).toEqual({})
  })

  it('connects once the user trusts the key, then reconnects without asking', async () => {
    const { d, prompt, saved } = deps(true)
    const first = await createTunnel(config(), d)
    expect(await roundTrip(first.localPort)).toBe('ping')
    closeTunnel(first)
    expect(saved).toEqual({ [`127.0.0.1:${sshPort}`]: fingerprintOf(hostKeyBlob) })

    prompt.mockClear()
    const second = await createTunnel(config(), d)
    expect(prompt).not.toHaveBeenCalled()
    closeTunnel(second)
  })

  it('warns about a changed key and refuses unless the user replaces it', async () => {
    const id = `127.0.0.1:${sshPort}`
    const { d, prompt, saved } = deps(false, { [id]: 'SHA256:old' })
    await expect(createTunnel(config(), d)).rejects.toThrow(/was not trusted/)
    expect(prompt).toHaveBeenCalledWith('changed', expect.anything(), 'SHA256:old')
    expect(saved[id]).toBe('SHA256:old')
  })

  it('trusts a key already listed in ~/.ssh/known_hosts without asking', async () => {
    const line = `[127.0.0.1]:${sshPort} ${hostKey.public}\n`
    const { d, prompt } = deps(false, {}, line)
    const tunnel = await createTunnel(config(), d)
    expect(prompt).not.toHaveBeenCalled()
    closeTunnel(tunnel)
  })
})

describe('knownHostsHasKey', () => {
  const key = hostKeyBlob
  const blob = key.toString('base64')

  it('matches plain, comma-listed, and hashed host names', () => {
    expect(
      knownHostsHasKey(
        `db.example.com ssh-ed25519 ${blob}`,
        { host: 'db.example.com', port: 22 },
        key
      )
    ).toBe(true)
    expect(
      knownHostsHasKey(`a,[db]:2222 ssh-ed25519 ${blob}`, { host: 'db', port: 2222 }, key)
    ).toBe(true)
    const salt = randomBytes(20)
    const hash = createHmac('sha1', salt).update('bastion').digest('base64')
    const hashed = `|1|${salt.toString('base64')}|${hash} ssh-ed25519 ${blob}`
    expect(knownHostsHasKey(hashed, { host: 'bastion', port: 22 }, key)).toBe(true)
  })

  it('does not match another host, another port, another key, or a revoked line', () => {
    expect(knownHostsHasKey(`other ssh-ed25519 ${blob}`, { host: 'db', port: 22 }, key)).toBe(false)
    expect(knownHostsHasKey(`db ssh-ed25519 ${blob}`, { host: 'db', port: 2222 }, key)).toBe(false)
    expect(knownHostsHasKey(`db ssh-ed25519 AAAAother`, { host: 'db', port: 22 }, key)).toBe(false)
    expect(knownHostsHasKey(`@revoked db ssh-ed25519 ${blob}`, { host: 'db', port: 22 }, key)).toBe(
      false
    )
  })
})
