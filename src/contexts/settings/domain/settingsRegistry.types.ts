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
  /** `choices` are the built-in values; `pattern` spells the other accepted form, if any. */
  | { kind: 'string'; nullable?: true; choices?: readonly string[]; pattern?: string }
  | { kind: 'list' }
  /** `keys` declares the entries addressable as `<key>.<entry>`; other maps are replaced whole. */
  | { kind: 'map'; keys?: readonly string[] }
  | { kind: 'object'; keys?: readonly string[] }

/**
 * Who may read and change a key. `private`: content the person typed; readable by an
 * operator-level agent, never by a collaborator. `secret`: never returned to any session grant
 * (reads show `{set}`). `human`: a person or an Operator-level agent may change it, a
 * collaborator may not; `humanRead` then says how reads are redacted.
 */
export type SettingSensitivity = 'normal' | 'private' | 'secret' | 'human'
export type SettingReadClass = Exclude<SettingSensitivity, 'human'>

/**
 * When a change takes effect, checked against the code that reads the key: `live` (open windows
 * and terminals update at once), `new-agents` (read when an agent starts), or
 * `new-terminals-and-agents` (read when a terminal or agent session starts).
 */
export const SETTING_EFFECTS = ['live', 'new-agents', 'new-terminals-and-agents'] as const
export type SettingEffect = (typeof SETTING_EFFECTS)[number]

/** A sentence an agent can repeat to the person after a change that is not live. */
export const SETTING_EFFECT_NOTE: Readonly<Record<Exclude<SettingEffect, 'live'>, string>> = {
  'new-agents':
    'Applies to agents started from now on; running agents keep the old value until they are restarted.',
  'new-terminals-and-agents':
    'Applies to terminals and agents opened from now on; open ones keep the old value until they are restarted.',
}

export interface SettingDefinition {
  section: SettingSection
  title: string
  type: SettingValueType
  sensitivity: SettingSensitivity
  humanRead?: SettingReadClass
  effect: SettingEffect
  aliases?: readonly string[]
  /**
   * Each entry of this map is used only while the same entry of the boolean map `key` is true;
   * `otherwise` says what happens meanwhile, `<entry>` standing for the entry name.
   */
  usedWhen?: { key: string; otherwise: string }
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
