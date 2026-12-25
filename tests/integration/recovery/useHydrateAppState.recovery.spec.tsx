import React, { useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'
import {
  DEFAULT_AGENT_SETTINGS,
  type AgentSettings,
} from '../../../src/contexts/settings/domain/agentSettings'
import { applyUiLanguage, getActiveUiLanguage } from '../../../src/app/renderer/i18n'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'

const { readPersistedStateWithMeta } = vi.hoisted(() => ({
  readPersistedStateWithMeta: vi.fn(),
}))

vi.mock('../../../src/contexts/workspace/presentation/renderer/utils/persistence', async () => {
  const actual = await vi.importActual<
    typeof import('../../../src/contexts/workspace/presentation/renderer/utils/persistence')
  >('../../../src/contexts/workspace/presentation/renderer/utils/persistence')

  return {
    ...actual,
    readPersistedStateWithMeta,
  }
})

import { useHydrateAppState } from '../../../src/app/renderer/shell/hooks/useHydrateAppState'

describe('useHydrateAppState without a saved state', () => {
  beforeEach(() => {
    useAppStore.getState().setPersistNotice(null)
    readPersistedStateWithMeta.mockReset()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await applyUiLanguage('en')
  })

  it.each([
    [['zh-Hans-CN', 'en-US'], 'zh-CN'],
    [['fr-FR', 'zh-TW'], 'zh-CN'],
    [['en-GB', 'zh-CN'], 'en'],
    [['fr-FR'], 'en'],
  ] as const)('starts a new profile in the language of a %j system', async (system, language) => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(system)
    readPersistedStateWithMeta.mockResolvedValue({ state: null, recovery: null })
    const seen: AgentSettings[] = []

    function Harness() {
      const [agentSettings, setAgentSettings] = useState(DEFAULT_AGENT_SETTINGS)
      const { isHydrated } = useHydrateAppState({ activeWorkspaceId: null, setAgentSettings })
      if (isHydrated) {
        seen.push(agentSettings)
      }
      return null
    }

    render(<Harness />)

    await waitFor(() => expect(seen.at(-1)?.language).toBe(language))
    // The first thing shown is already in it.
    expect(seen.every(settings => settings.language === language)).toBe(true)
    expect(getActiveUiLanguage()).toBe(language)
  })

  describe('with other agents installed', () => {
    const listInstalledProviders = vi.fn()
    let change: React.Dispatch<React.SetStateAction<AgentSettings>>
    let latest: AgentSettings

    function Harness() {
      const [agentSettings, setAgentSettings] = useState(DEFAULT_AGENT_SETTINGS)
      const { isHydrated } = useHydrateAppState({ activeWorkspaceId: null, setAgentSettings })
      change = setAgentSettings
      latest = agentSettings
      return <div data-testid="hydrated">{String(isHydrated)}</div>
    }

    async function start(state: unknown = null) {
      readPersistedStateWithMeta.mockResolvedValue({ state, recovery: null })
      render(<Harness />)
      await screen.findByText('true')
    }

    beforeEach(() => {
      listInstalledProviders.mockReset()
      vi.stubGlobal('opencoveApi', { agent: { listInstalledProviders } })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it.each([
      [['claude-code'], 'claude-code'],
      [['antigravity', 'pi'], 'pi'],
      [['claude-code', 'codex'], 'codex'],
      [[], 'codex'],
    ] as const)('with %j a new profile starts %s', async (providers, expected) => {
      listInstalledProviders.mockResolvedValue({ providers })
      await start()
      await waitFor(() => expect(latest.defaultProvider).toBe(expected))
      expect(latest.agentProviderOrder[0]).toBe(expected)
      expect(new Set(latest.agentProviderOrder)).toEqual(
        new Set(DEFAULT_AGENT_SETTINGS.agentProviderOrder),
      )
    })

    it('opens before it has looked, and keeps a choice made meanwhile', async () => {
      let answer: (value: unknown) => void = () => undefined
      listInstalledProviders.mockReturnValue(new Promise(resolve => (answer = resolve)))
      await start()
      const agentProviderOrder = ['codex', 'opencode'] as const
      act(() => change(current => ({ ...current, agentProviderOrder: [...agentProviderOrder] })))
      await act(async () => answer({ providers: ['claude-code'] }))
      expect(latest).toMatchObject({ defaultProvider: 'codex', agentProviderOrder })
    })

    it('keeps the default when it cannot look', async () => {
      listInstalledProviders.mockRejectedValue(new Error('no answer'))
      await start()
      await act(async () => undefined)
      expect(latest.defaultProvider).toBe('codex')
    })

    it('does not look when a profile is saved', async () => {
      await start({ activeWorkspaceId: null, workspaces: [], settings: DEFAULT_AGENT_SETTINGS })
      expect(listInstalledProviders).not.toHaveBeenCalled()
    })
  })

  it('surfaces persistence recovery reasons via app store notice', async () => {
    readPersistedStateWithMeta.mockResolvedValue({
      state: null,
      recovery: 'corrupt_db',
    })

    function Harness() {
      const [_agentSettings, setAgentSettings] = useState(DEFAULT_AGENT_SETTINGS)
      const _workspaces = useAppStore(state => state.workspaces)
      const _activeWorkspaceId = useAppStore(state => state.activeWorkspaceId)

      const { isHydrated } = useHydrateAppState({
        activeWorkspaceId: _activeWorkspaceId,
        setAgentSettings,
      })

      return <div data-testid="hydrated">{String(isHydrated)}</div>
    }

    render(<Harness />)

    await waitFor(() => {
      expect(useAppStore.getState().persistNotice).toEqual({
        tone: 'warning',
        message: 'Persistence database was corrupted and has been reset.',
        kind: 'recovery',
      })
    })
  })
})
