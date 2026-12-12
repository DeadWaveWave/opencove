import { expect, it } from 'vitest'
import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from './agentSettings'

it('starts a new install at operator', () => {
  expect(DEFAULT_AGENT_SETTINGS.agentControlLevel).toBe('operator')
  for (const value of [undefined, null, {}]) {
    expect(normalizeAgentSettings(value).agentControlLevel).toBe('operator')
  }
})

it('resolves saved settings from before the key to operator as well', () => {
  expect(normalizeAgentSettings({ language: 'en' }).agentControlLevel).toBe('operator')
})

it.each([{ agentControlLevel: 'admin' }, { agentControlLevel: true }, { agentControlLevel: null }])(
  'never widens authority for an invalid value %j',
  value => {
    expect(normalizeAgentSettings(value).agentControlLevel).toBe('collaborator')
  },
)

it.each(['operator', 'collaborator'] as const)('keeps an explicit %s choice', level => {
  expect(normalizeAgentSettings({ agentControlLevel: level }).agentControlLevel).toBe(level)
})
