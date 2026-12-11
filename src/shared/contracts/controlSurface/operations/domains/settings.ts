import * as z from 'zod'
import { createAppError } from '../../../../errors/appError'
import { defineOperation } from '../defineOperation'

/** One request may change at most this many settings, atomically. */
export const SETTINGS_SET_MAX_CHANGES = 20

const settingKey = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('Setting key, or key.entry for a declared map or object entry')
const settingValue = z.unknown().describe('New value as JSON; arrays and maps are replaced whole')
const settingChange = z.strictObject({ key: settingKey, value: settingValue })
const dryRun = z
  .boolean()
  .optional()
  .describe('Validate and report what would change; nothing is written')

function requireValue<T extends { key: string; value?: unknown }>(change: T) {
  if (change.value === undefined) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Missing value for ${change.key}. Nothing was changed.`,
      details: { reason: 'missing_setting_value', key: change.key },
    })
  }
  return { key: change.key, value: change.value }
}

export const settingsListOperation = defineOperation({
  id: 'settings.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List settings with their section, type, current value and agent access',
  input: z.union([
    z.null(),
    z.strictObject({
      search: z
        .string()
        .max(200)
        .optional()
        .describe('Match words in the key, title, section or aliases'),
      section: z.string().max(40).optional().describe('Only settings on this Settings page'),
      changedOnly: z.boolean().optional().describe('Only settings that differ from the default'),
      detail: z
        .boolean()
        .optional()
        .describe('Return every field per row instead of key, title, section, value and access'),
    }),
  ]),
  normalize: input => ({
    search: input?.search?.trim() || undefined,
    section: input?.section?.trim() || undefined,
    changedOnly: input?.changedOnly === true,
    detail: input?.detail === true,
  }),
  errors: ['persistence.unavailable'],
})

export const settingsGetOperation = defineOperation({
  id: 'settings.get',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Read one setting with its default and agent access',
  input: z.strictObject({ key: settingKey }),
  errors: ['persistence.unavailable'],
})

export const settingsSetOperation = defineOperation({
  id: 'settings.set',
  kind: 'command',
  scope: 'admin',
  availability: 'always',
  summary: 'Change one or more settings atomically, refusing values OpenCove would alter',
  input: z.union([
    settingChange.extend({ dryRun }),
    z.strictObject({
      changes: z.array(settingChange).min(1).max(SETTINGS_SET_MAX_CHANGES),
      dryRun,
    }),
  ]),
  normalize: input => {
    const dry = input.dryRun === true ? { dryRun: true } : {}
    return 'changes' in input
      ? { changes: input.changes.map(requireValue), ...dry }
      : { ...requireValue(input), ...dry }
  },
  errors: ['persistence.invalid_state', 'persistence.io_failed', 'persistence.unavailable'],
})

export const settingsResetOperation = defineOperation({
  id: 'settings.reset',
  kind: 'command',
  scope: 'admin',
  availability: 'always',
  summary: 'Return one setting to its default',
  input: z.strictObject({ key: settingKey }),
  errors: ['persistence.invalid_state', 'persistence.io_failed', 'persistence.unavailable'],
})

export const settingsOperations = [
  settingsGetOperation,
  settingsListOperation,
  settingsResetOperation,
  settingsSetOperation,
] as const
