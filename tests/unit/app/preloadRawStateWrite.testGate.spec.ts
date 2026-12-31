// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// #889: the raw workspace-state write is a test-only API. The preload exposes it only when it was
// built for a test run (`meta.isTest`); a production renderer never gets the method.
async function loadPreloadBridge(nodeEnv: string, userDataDir?: string) {
  vi.resetModules()
  vi.unstubAllEnvs()
  if (userDataDir !== undefined) {
    vi.stubEnv('OPENCOVE_TEST_USER_DATA_DIR', userDataDir)
  } else {
    delete process.env.OPENCOVE_TEST_USER_DATA_DIR
  }
  Reflect.deleteProperty(window, '__opencoveBridge')
  vi.stubEnv('NODE_ENV', nodeEnv)
  vi.doMock('electron', () => ({
    contextBridge: { exposeInMainWorld: vi.fn() },
    ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
    webUtils: { getPathForFile: vi.fn(() => '') },
  }))
  await import('../../../src/app/preload/index')
  return window.__opencoveBridge as unknown as { persistence: Record<string, unknown> }
}

describe('preload persistence surface', () => {
  beforeEach(() => {
    vi.resetModules()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('does not expose writeWorkspaceStateRaw outside a test run', async () => {
    const bridge = await loadPreloadBridge('production')

    expect(bridge.persistence.writeWorkspaceStateRaw).toBeUndefined()
    expect(bridge.persistence.readWorkspaceStateRaw).toBeTypeOf('function')
    expect(bridge.persistence.writeAppState).toBeTypeOf('function')
  })

  it('exposes writeWorkspaceStateRaw when the build runs under test', async () => {
    const bridge = await loadPreloadBridge('test')

    expect(bridge.persistence.writeWorkspaceStateRaw).toBeTypeOf('function')
  })

  it('exposes it under the same gate as Main: OPENCOVE_TEST_USER_DATA_DIR without NODE_ENV=test', async () => {
    const bridge = await loadPreloadBridge('production', '/tmp/opencove-scripts')

    expect(bridge.persistence.writeWorkspaceStateRaw).toBeTypeOf('function')
  })
})
