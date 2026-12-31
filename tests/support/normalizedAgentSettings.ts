import {
  normalizeAgentSettings,
  type AgentSettings,
} from '../../src/contexts/settings/domain/agentSettings'
import {
  areNormalizedSettingsValuesEqual,
  isRecord,
} from '../../src/contexts/settings/domain/settingsNormalization'

/** The complete canonical settings shape the settings owner emits, with nothing left to normalize. */
export function isNormalizedAgentSettings(value: unknown): value is AgentSettings {
  return isRecord(value) && areNormalizedSettingsValuesEqual(normalizeAgentSettings(value), value)
}
