import { describe, expect, it } from 'vitest'
import { createVaultKey, VaultCrypto } from '@markdown-viewer/crypto/vault-crypto'
import { SyncEngine } from './engine'
import { MemoryServer } from './memory-remote'
import { MemoryFiles, MemoryStore } from './memory-files'
import { MemoryMirrorStore, VaultMirror } from './mirror'
import type { Commit, Remote } from './protocol'

const text = (value: string) => new TextEncoder().encode(value)
const read = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** A phone whose commits wait until `release()` is called: a slow network. */
async function slowSetup() {
  const server = new MemoryServer()
  const crypto = await VaultCrypto.create(await createVaultKey())
  const desktop = new MemoryFiles()
  const engine = new SyncEngine({
    files: desktop,
    store: new MemoryStore(),
    remote: server.remote('mac'),
    crypto,
    deviceName: 'mac',
  })
  const real = server.remote('s25')
  let gate: (() => void) | null = null
  let held = false
  const remote: Remote = {
    ...real,
    commit: async (commit: Commit) => {
      if (held) await new Promise<void>((done) => (gate = done))
      return real.commit(commit)
    },
  }
  const phone = new MemoryFiles()
  const mirror = new VaultMirror({ files: phone, store: new MemoryMirrorStore(), remote, crypto })
  return {
    engine,
    desktop,
    phone,
    mirror,
    hold: () => (held = true),
    release: () => {
      held = false
      gate?.()
    },
  }
}

describe('VaultMirror com rede lenta', () => {
  it('salvar não espera um envio que está na rede', async () => {
    const { mirror, hold, release } = await slowSetup()
    await mirror.write('a.md', text('um'))
    hold()
    const syncing = mirror.sync()
    // Let the push reach the network and wait there.
    await new Promise((done) => setTimeout(done, 20))
    let saved = false
    const writing = mirror.write('a.md', text('um dois')).then(() => (saved = true))
    await new Promise((done) => setTimeout(done, 20))
    expect(saved).toBe(true)
    release()
    await Promise.all([syncing, writing])
  })

  it('o que foi editado durante o envio chega ao servidor na passada seguinte', async () => {
    const { mirror, engine, desktop, hold, release } = await slowSetup()
    await mirror.write('a.md', text('um'))
    hold()
    const syncing = mirror.sync()
    await new Promise((done) => setTimeout(done, 20))
    await mirror.write('a.md', text('um dois'))
    release()
    await syncing
    // Still pending after the first version went up: the edit is not lost.
    expect(await mirror.pendingCount()).toBe(1)
    await mirror.sync()
    expect(await mirror.pendingCount()).toBe(0)
    await engine.syncUntilQuiet()
    expect(read(await desktop.read('a.md'))).toBe('um dois')
  })
})
