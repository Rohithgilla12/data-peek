import { createHash, createHmac } from 'crypto'
import { promises as fs } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { utils as sshUtils } from 'ssh2'

/**
 * SSH host key checks for tunnels, trust on first use like OpenSSH:
 *   - a key listed for the host in ~/.ssh/known_hosts is accepted;
 *   - otherwise a key data-peek saved for the host earlier is accepted;
 *   - a new host asks the user to trust its fingerprint, and a changed key asks again
 *     with a warning. Saying no, or closing the dialog, refuses the connection.
 */

export interface HostKeyTarget {
  host: string
  port: number
}

export interface HostKeyInfo {
  /** host:port, as saved */
  id: string
  host: string
  port: number
  keyType: string
  /** OpenSSH style, e.g. SHA256:abc… */
  fingerprint: string
}

export type HostKeyPrompt = (
  kind: 'new' | 'changed',
  info: HostKeyInfo,
  savedFingerprint?: string
) => Promise<boolean>

export interface HostKeyStore {
  get(id: string): string | undefined
  set(id: string, fingerprint: string): void
}

export interface HostKeyDeps {
  store: HostKeyStore
  prompt: HostKeyPrompt
  /** Contents of ~/.ssh/known_hosts, or '' when there is none */
  readKnownHosts: () => Promise<string>
}

export function fingerprintOf(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
}

function keyTypeOf(key: Buffer): string {
  const parsed = sshUtils.parseKey(key)
  return parsed instanceof Error ? 'unknown' : (Array.isArray(parsed) ? parsed[0] : parsed).type
}

/** The host names known_hosts uses: `host` on port 22, `[host]:port` otherwise. */
function knownHostsName({ host, port }: HostKeyTarget): string {
  return port === 22 ? host : `[${host}]:${port}`
}

function hostPatternMatches(pattern: string, name: string): boolean {
  if (pattern.startsWith('|1|')) {
    const [, , salt, hash] = pattern.split('|')
    if (!salt || !hash) return false
    const hmac = createHmac('sha1', Buffer.from(salt, 'base64')).update(name).digest('base64')
    return hmac === hash
  }
  return pattern
    .split(',')
    .some((p) => !p.startsWith('!') && p.toLowerCase() === name.toLowerCase())
}

/** True when known_hosts lists exactly this key for the host. */
export function knownHostsHasKey(text: string, target: HostKeyTarget, key: Buffer): boolean {
  const name = knownHostsName(target)
  const blob = key.toString('base64')
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    // Skip comments and @cert-authority / @revoked lines; they never make a key trusted.
    if (!line || line.startsWith('#') || line.startsWith('@')) continue
    const [hosts, , keyBlob] = line.split(/\s+/)
    if (keyBlob === blob && hosts && hostPatternMatches(hosts, name)) return true
  }
  return false
}

const pending = new Map<string, Promise<boolean>>()

export async function verifyHostKey(
  target: HostKeyTarget,
  key: Buffer,
  deps: HostKeyDeps
): Promise<boolean> {
  const knownHosts = await deps.readKnownHosts().catch(() => '')
  if (knownHostsHasKey(knownHosts, target, key)) return true

  const info: HostKeyInfo = {
    id: `${target.host}:${target.port}`,
    host: target.host,
    port: target.port,
    keyType: keyTypeOf(key),
    fingerprint: fingerprintOf(key)
  }
  const saved = deps.store.get(info.id)
  if (saved === info.fingerprint) return true

  // A pool can open several tunnels to the same host at once; ask the user once.
  const pendingKey = `${info.id} ${info.fingerprint}`
  const existing = pending.get(pendingKey)
  if (existing) return existing

  const decision = deps
    .prompt(saved ? 'changed' : 'new', info, saved)
    .catch(() => false)
    .then((trusted) => {
      if (trusted) deps.store.set(info.id, info.fingerprint)
      return trusted
    })
    .finally(() => pending.delete(pendingKey))
  pending.set(pendingKey, decision)
  return decision
}

export function readUserKnownHosts(): Promise<string> {
  return fs.readFile(join(homedir(), '.ssh', 'known_hosts'), 'utf-8')
}
