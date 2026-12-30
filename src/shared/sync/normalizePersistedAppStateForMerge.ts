import type { NormalizedPersistedAppStateContract } from '@shared/contracts/normalizedPersistedAppState'
import { normalizeOptionalString } from './durableFields'
import { normalizeDurableWorkspace } from './durableWorkspace'
import { isPersistedAppState } from './persistedAppStateValidation'
import { isRecord } from './persistedStateValidationPrimitives'

export type PersistedSettingsNormalizer<TSettings extends object> = (
  value: unknown,
) => TSettings | null

/** The durable form of a whole document, or null when its structure is broken. */
export function normalizePersistedAppStateForMerge<TSettings extends object>(
  value: unknown,
  normalizeSettings: PersistedSettingsNormalizer<TSettings>,
): NormalizedPersistedAppStateContract<TSettings> | null {
  if (!isPersistedAppState(value, isRecord)) {
    return null
  }
  const settings = normalizeSettings(value.settings)
  if (!settings) {
    return null
  }
  const workspaces = value.workspaces
    .map(normalizeDurableWorkspace)
    .filter(workspace => workspace !== null)
  const activeWorkspaceId = normalizeOptionalString(value.activeWorkspaceId)
  return {
    formatVersion: value.formatVersion,
    activeWorkspaceId: workspaces.some(workspace => workspace.id === activeWorkspaceId)
      ? activeWorkspaceId
      : null,
    workspaces,
    settings,
  }
}
