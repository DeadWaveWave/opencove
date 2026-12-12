import { describe, expect, it } from 'vitest'
import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings, type AgentSettings } from './agentSettings'
import { SETTINGS_REGISTRY, type SettingKey } from './settingsRegistry'
import {
  SETTING_SECTIONS,
  settingReadClass,
  type SettingDescriptor,
} from './settingsRegistry.types'

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
// Compile-time: the registry has exactly the AgentSettings keys (the definitions also `satisfies`
// an exhaustive mapped type, so a new key without a descriptor fails `pnpm check`).
const registryKeysMatch: Exact<keyof typeof SETTINGS_REGISTRY, keyof AgentSettings> = true

const descriptors = Object.values(SETTINGS_REGISTRY) as SettingDescriptor[]

describe('settings registry', () => {
  it('describes every AgentSettings key exactly once', () => {
    expect(registryKeysMatch).toBe(true)
    expect(Object.keys(SETTINGS_REGISTRY).sort()).toEqual(
      Object.keys(DEFAULT_AGENT_SETTINGS).sort(),
    )
    for (const [key, descriptor] of Object.entries(SETTINGS_REGISTRY)) {
      expect(descriptor.key).toBe(key)
      expect(SETTING_SECTIONS).toContain(descriptor.section)
      expect(descriptor.title.trim()).not.toBe('')
    }
  })

  it('takes every default from the defaults file and keeps it valid for its type', () => {
    for (const descriptor of descriptors) {
      const key = descriptor.key as SettingKey
      expect(descriptor.default, key).toEqual(DEFAULT_AGENT_SETTINGS[key])
      const type = descriptor.type
      if (type.kind === 'enum') {
        expect(type.values, key).toContain(descriptor.default)
      }
      if (type.kind === 'number') {
        const value = descriptor.default as number
        expect(value, key).toBeGreaterThanOrEqual(type.min)
        expect(value, key).toBeLessThanOrEqual(type.max)
      }
      if (type.kind === 'boolean') {
        expect(typeof descriptor.default, key).toBe('boolean')
      }
      if (type.kind === 'list') {
        expect(Array.isArray(descriptor.default), key).toBe(true)
      }
    }
  })

  it('declares exactly the values the normalizer keeps', () => {
    for (const descriptor of descriptors) {
      const key = descriptor.key as SettingKey
      const type = descriptor.type
      const samples =
        type.kind === 'enum'
          ? type.values
          : type.kind === 'boolean'
            ? [true, false]
            : type.kind === 'number'
              ? [type.min, type.max]
              : []
      for (const value of samples) {
        const kept = normalizeAgentSettings({ ...DEFAULT_AGENT_SETTINGS, [key]: value })[key]
        expect(kept, `${key}=${String(value)}`).toBe(value)
      }
      if (type.kind === 'number') {
        const outside = normalizeAgentSettings({ ...DEFAULT_AGENT_SETTINGS, [key]: type.max + 1 })
        expect(outside[key], key).not.toBe(type.max + 1)
      }
    }
  })

  it('classifies the authority-sensitive keys deliberately', () => {
    const human = descriptors.filter(d => d.sensitivity === 'human').map(d => d.key)
    expect(human.sort()).toEqual(
      [
        'agentControlLevel',
        'agentEnvByProvider',
        'agentExecutablePathOverrideByProvider',
        'agentFullAccess',
        'agentResidentContext',
        'agentWorkerAccess',
        'archiveSpaceDeleteBranchByDefault',
        'archiveSpaceDeleteWorktreeByDefault',
        'codexReuseRunningAppServer',
        'disabledPluginIds',
        'experimentalRemoteWorkersEnabled',
        'hideWorktreeMismatchDropWarning',
        'projectRolesByWorkspaceId',
        'quickCommands',
        'quickPhrases',
        'taskPromptTemplates',
        'taskPromptTemplatesByWorkspaceId',
        'updateChannel',
        'updatePolicy',
      ].sort(),
    )
    expect(settingReadClass(SETTINGS_REGISTRY.agentEnvByProvider)).toBe('secret')
    expect(settingReadClass(SETTINGS_REGISTRY.agentExecutablePathOverrideByProvider)).toBe(
      'private',
    )
    // Commands a person runs with one click may embed tokens: no session grant reads them.
    expect(
      descriptors
        .filter(d => settingReadClass(d) === 'secret')
        .map(d => d.key)
        .sort(),
    ).toEqual(['agentEnvByProvider', 'quickCommands'])
    // Text and commands that later run or are sent as the person's own are never agent-writable.
    expect(descriptors.filter(d => d.sensitivity === 'private').map(d => d.key)).toEqual([])
    expect(
      descriptors
        .filter(d => settingReadClass(d) === 'private')
        .map(d => d.key)
        .sort(),
    ).toEqual(
      [
        'agentExecutablePathOverrideByProvider',
        'projectRolesByWorkspaceId',
        'quickPhrases',
        'taskPromptTemplates',
        'taskPromptTemplatesByWorkspaceId',
      ].sort(),
    )
  })
})
