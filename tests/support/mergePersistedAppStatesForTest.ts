import type { NormalizedPersistedAppStateContract } from '../../src/shared/contracts/normalizedPersistedAppState'
import { mergePersistedAppStates as mergeWithSettingsPolicy } from '../../src/shared/sync/mergePersistedAppStates'
import type { AgentSettings } from '../../src/contexts/settings/domain/agentSettings'
import { mergeAgentSettings } from '../../src/contexts/settings/domain/terminalDisplayReferenceMerge'

type State = NormalizedPersistedAppStateContract<AgentSettings>

/** The production merge with the production settings policy; the ancestor is optional in tests. */
export function mergePersistedAppStates(
  latest: State,
  local: State,
  ancestor: State | null = null,
): State {
  return mergeWithSettingsPolicy(latest, local, ancestor, mergeAgentSettings)
}
