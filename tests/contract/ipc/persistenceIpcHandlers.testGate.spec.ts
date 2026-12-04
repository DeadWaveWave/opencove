import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'

// #889: Main registers persistence.writeWorkspaceStateRaw only under the shared test gate. A
// renderer in a production build has no handler to call, so no state write approves a root.

async function register(env: { nodeEnv: string; userDataDir?: string }) {
  vi.resetModules()
  vi.stubEnv('NODE_ENV', env.nodeEnv)
  if (env.userDataDir === undefined) {
    delete process.env.OPENCOVE_TEST_USER_DATA_DIR
  } else {
    vi.stubEnv('OPENCOVE_TEST_USER_DATA_DIR', env.userDataDir)
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  vi.doMock('electron', () => ({
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    },
  }))
  const { registerPersistenceIpcHandlers } =
    await import('../../../src/platform/persistence/sqlite/ipc/register')
  const approveStateRoots = vi.fn(async () => undefined)
  registerPersistenceIpcHandlers(async () => ({}) as PersistenceStore, { approveStateRoots })
  return { handlers, approveStateRoots }
}

describe('persistence IPC raw write registration (#889)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('V9: registers no raw write handler outside the test gate', async () => {
    const { handlers } = await register({ nodeEnv: 'production' })

    expect(handlers.has(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw)).toBe(false)
    expect(handlers.has(IPC_CHANNELS.persistenceReadWorkspaceStateRaw)).toBe(true)
    expect(handlers.has(IPC_CHANNELS.persistenceWriteAppState)).toBe(true)
  })

  it('registers the raw write handler under NODE_ENV=test', async () => {
    const { handlers } = await register({ nodeEnv: 'test' })
    expect(handlers.has(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw)).toBe(true)
  })

  it('registers the raw write handler under OPENCOVE_TEST_USER_DATA_DIR', async () => {
    const { handlers } = await register({ nodeEnv: 'production', userDataDir: '/tmp/e2e' })
    expect(handlers.has(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw)).toBe(true)
  })
})
