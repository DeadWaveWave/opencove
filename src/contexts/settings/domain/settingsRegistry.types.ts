/** Settings pages a key can appear on; `internal` keys have no control in Settings. */
export const SETTING_SECTIONS = [
  'general',
  'appearance',
  'canvas',
  'agent',
  'plugins',
  'terminal',
  'quick-actions',
  'worker',
  'advanced',
  'internal',
] as const
export type SettingSection = (typeof SETTING_SECTIONS)[number]

/** Where a person finds the control; `internal` keys are edited by the app itself. */
export const SETTING_SECTION_PAGE: Readonly<Record<SettingSection, string>> = {
  general: 'Settings → General',
  appearance: 'Settings → Appearance',
  canvas: 'Settings → Canvas',
  agent: 'Settings → Agent',
  plugins: 'Settings → Plugins',
  terminal: 'Settings → Terminal',
  'quick-actions': 'Settings → Quick Actions',
  worker: 'Settings → Worker',
  advanced: 'Settings → Advanced',
  internal: 'OpenCove (no Settings control)',
}

export type SettingValueType =
  | { kind: 'boolean' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'number'; min: number; max: number; step?: number }
  | { kind: 'string'; nullable?: true; hint?: string }
  | { kind: 'list' }
  /** `keys` declares the entries addressable as `<key>.<entry>`; other maps are replaced whole. */
  | { kind: 'map'; keys?: readonly string[] }
  | { kind: 'object'; keys?: readonly string[] }

/**
 * Who may read and change a key. `private`: content the person typed; readable by an
 * operator-level agent, never by a collaborator. `secret`: never returned to any session grant
 * (reads show `{set}`). `human`: only a person may change it; `humanRead` then says how reads are
 * redacted.
 */
export type SettingSensitivity = 'normal' | 'private' | 'secret' | 'human'
export type SettingReadClass = Exclude<SettingSensitivity, 'human'>

/** When a change takes effect: at once in open windows, for the next launched session, or after a restart. */
export type SettingEffect = 'live' | 'next-launch' | 'restart'

export interface SettingDefinition {
  section: SettingSection
  title: string
  type: SettingValueType
  sensitivity: SettingSensitivity
  humanRead?: SettingReadClass
  effect: SettingEffect
  aliases?: readonly string[]
}

export interface SettingDescriptor<
  Key extends string = string,
  Value = unknown,
> extends SettingDefinition {
  key: Key
  default: Value
}

export function settingReadClass(descriptor: SettingDefinition): SettingReadClass {
  return descriptor.sensitivity === 'human'
    ? (descriptor.humanRead ?? 'normal')
    : descriptor.sensitivity
}
