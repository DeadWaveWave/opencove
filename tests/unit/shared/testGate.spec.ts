import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTestGateEnabled } from '../../../src/shared/runtime/testGate'
import { isDebugCrashHostEnabled } from '../../../src/contexts/terminal/presentation/main-ipc/debugCrashHost'

// One shared test gate (#889): the debug-crash-host switch and the raw state write read the same
// helper, so the condition cannot drift between them.
describe('the shared test gate', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    { nodeEnv: 'test', userData: undefined, enabled: true },
    { nodeEnv: 'production', userData: '/tmp/e2e', enabled: true },
    { nodeEnv: 'production', userData: undefined, enabled: false },
    { nodeEnv: undefined, userData: undefined, enabled: false },
  ])('NODE_ENV=$nodeEnv OPENCOVE_TEST_USER_DATA_DIR=$userData -> $enabled', row => {
    vi.stubEnv('NODE_ENV', row.nodeEnv as string)
    vi.stubEnv('OPENCOVE_TEST_USER_DATA_DIR', row.userData as string)
    if (row.nodeEnv === undefined) {
      delete process.env.NODE_ENV
    }
    if (row.userData === undefined) {
      delete process.env.OPENCOVE_TEST_USER_DATA_DIR
    }

    expect(isTestGateEnabled()).toBe(row.enabled)
    expect(isDebugCrashHostEnabled()).toBe(row.enabled)
  })
})
