import { registerOperation } from '../registerOperation'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import {
  settingsGetOperation,
  settingsListOperation,
  settingsResetOperation,
  settingsSetOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/settings'
import {
  getSetting,
  listSettings,
  resetSetting,
  setSettings,
  type SettingsCaller,
} from '../../../../contexts/settings/application'

/**
 * A grant caller carries its resolved control level (collaborator when it could not be read). The
 * grant policy keeps configure operations from collaborators; the owner decides what each caller
 * reads.
 */
function settingsCaller(ctx: ControlSurfaceContext): SettingsCaller {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant'
    ? { kind: 'grant', level: auth.control?.level ?? 'collaborator' }
    : { kind: 'person' }
}

/** Committed writes reach open windows through the store's `app_state.updated` publication. */
export function registerSettingsHandlers(
  controlSurface: ControlSurface,
  getPersistenceStore: () => Promise<PersistenceStore>,
): void {
  registerOperation(controlSurface, settingsListOperation, {
    handle: async (ctx, input) =>
      listSettings(await getPersistenceStore(), settingsCaller(ctx), input),
    defaultErrorCode: 'persistence.unavailable',
  })
  registerOperation(controlSurface, settingsGetOperation, {
    handle: async (ctx, input) =>
      getSetting(await getPersistenceStore(), settingsCaller(ctx), input.key),
    defaultErrorCode: 'persistence.unavailable',
  })
  registerOperation(controlSurface, settingsSetOperation, {
    handle: async (ctx, input) =>
      setSettings(await getPersistenceStore(), settingsCaller(ctx), input),
    defaultErrorCode: 'persistence.io_failed',
  })
  registerOperation(controlSurface, settingsResetOperation, {
    handle: async (ctx, input) =>
      resetSetting(await getPersistenceStore(), settingsCaller(ctx), input.key),
    defaultErrorCode: 'persistence.io_failed',
  })
}
