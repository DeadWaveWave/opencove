import { describe, expect, it } from 'vitest'
import {
  resolveAgentPtySpawnState,
  resolveProviderFromSettings,
} from '../../../src/app/main/controlSurface/handlers/sessionLaunchSupport'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain/agentSettings'

describe('resolveProviderFromSettings', () => {
  it('treats a removed provider (Gemini CLI) as unknown', () => {
    const settings = normalizeAgentSettings({ defaultProvider: 'gemini' })

    expect(settings.defaultProvider).toBe('codex')
    expect(resolveProviderFromSettings('gemini', settings, 'new')).toBe('codex')
    expect(resolveProviderFromSettings('gemini', settings, 'resume')).toBe('codex')
  })

  it('uses a selectable persisted default when a new-session request is not selectable', () => {
    const settings = normalizeAgentSettings({ defaultProvider: 'codex' })

    expect(resolveProviderFromSettings('gemini', settings, 'new')).toBe('codex')
    expect(resolveProviderFromSettings('invalid', settings, 'new')).toBe('codex')
  })

  it('keeps every provider valid for session resume', () => {
    const settings = normalizeAgentSettings({ defaultProvider: 'codex' })

    expect(resolveProviderFromSettings('pi', settings, 'resume')).toBe('pi')
    expect(resolveProviderFromSettings('kimi', settings, 'resume')).toBe('kimi')
    expect(resolveProviderFromSettings('removed-provider', settings, 'resume')).toBe('codex')
  })
})

describe('resolveAgentPtySpawnState', () => {
  it.each(['pi', 'kimi'] as const)(
    'does not claim %s is working before an authoritative observation',
    provider => {
      expect(resolveAgentPtySpawnState(provider, 'Run the task', 'new')).toEqual({
        agentProvider: provider,
        initialAgentState: 'standby',
      })
    },
  )
})
