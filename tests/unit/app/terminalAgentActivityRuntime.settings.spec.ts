// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createTerminalAgentActivityRuntime } from '../../../src/app/main/controlSurface/terminalAgentActivityRuntime'
import { AgentProviderRegistry } from '../../../src/contexts/agent/application/services/AgentProviderRegistry'

const captured = vi.hoisted(() => ({ resolve: undefined as undefined | (() => Promise<boolean>) }))
vi.mock(
  '../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityGateway',
  () => ({
    TerminalAgentActivityGateway: class {
      constructor(options: { resolveCodexReuseRunningAppServer: () => Promise<boolean> }) {
        captured.resolve = options.resolveCodexReuseRunningAppServer
      }
      async dispose() {}
    },
  }),
)
it('normalizes persisted Codex reuse settings at each gateway prepare instead of caching startup settings', async () => {
  let settings: Record<string, unknown> = {}
  const readAppState = vi.fn(async () => ({ settings }))
  const runtime = createTerminalAgentActivityRuntime({
    userDataPath: '/tmp/opencove-runtime-policy-unit',
    agentHookChannels: [],
    agentProviderRegistry: new AgentProviderRegistry([]),
    getPersistenceStore: async () => ({ readAppState }),
  })
  try {
    await expect(captured.resolve!()).resolves.toBe(false)
    settings = { codexReuseRunningAppServer: true }
    await expect(captured.resolve!()).resolves.toBe(true)
    settings = { codexReuseRunningAppServer: false }
    await expect(captured.resolve!()).resolves.toBe(false)
    expect(readAppState).toHaveBeenCalledTimes(3)
  } finally {
    await runtime.dispose()
  }
})

it('reads resident guidance from the executing Worker settings on every SessionStart', async () => {
  let settings: Record<string, unknown> = {}
  let resolveSettings!: () => Promise<{ controlLevel: string } | null>
  const runtime = createTerminalAgentActivityRuntime({
    userDataPath: '/tmp/opencove-runtime-policy-unit',
    agentHookChannels: [
      {
        setResidentContextSettings(resolve) {
          resolveSettings = resolve
        },
        async start() {},
        async dispose() {},
        onMetadata: () => () => {},
      } as unknown as import('../../../src/shared/runtime/agentHook/agentHookChannel').AgentHookChannel,
    ],
    agentProviderRegistry: new AgentProviderRegistry([]),
    getPersistenceStore: async () => ({ readAppState: async () => ({ settings }) }),
  })
  try {
    // The level comes from the normalized setting: a missing key is operator.
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'operator' })
    settings = { agentResidentContext: 'off' }
    await expect(resolveSettings()).resolves.toBeNull()
    // Other saved settings without the key resolve the same way.
    settings = { agentResidentContext: 'invalid' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'operator' })
    settings = { language: 'en' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'operator' })
    // A present but invalid value never widens authority.
    settings = { language: 'en', agentControlLevel: 'root' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'collaborator' })
    // Explicit values are respected.
    settings = { language: 'en', agentControlLevel: 'collaborator' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'collaborator' })
    settings = { agentControlLevel: 'operator' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'operator' })
    settings = { language: 'en', agentControlLevel: 'operator' }
    await expect(resolveSettings()).resolves.toEqual({ controlLevel: 'operator' })
    settings = { agentResidentContext: 'off', agentControlLevel: 'operator' }
    await expect(resolveSettings()).resolves.toBeNull()
  } finally {
    await runtime.dispose()
  }
})
