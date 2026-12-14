import { describe, expect, it } from 'vitest'
import {
  getSetting,
  listSettings,
  resetSetting,
  setSettings,
  type SettingsStateStore,
} from '../../../src/contexts/settings/application/settingsControl'
import {
  allowedSettingValues,
  resolveSettingPath,
  type SettingsCaller,
} from '../../../src/contexts/settings/application/settingsControlValues'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { SETTINGS_REGISTRY } from '../../../src/contexts/settings/domain/settingsRegistry'
import {
  SETTING_EFFECTS,
  SETTING_SECTIONS,
  type SettingDescriptor,
  type SettingValueType,
} from '../../../src/contexts/settings/domain/settingsRegistry.types'
import { UI_THEMES } from '../../../src/contexts/settings/domain/uiSettings'

const person: SettingsCaller = { kind: 'person' }
const operator: SettingsCaller = { kind: 'grant', level: 'operator' }
const collaborator: SettingsCaller = { kind: 'grant', level: 'collaborator' }
const descriptors = Object.values(SETTINGS_REGISTRY) as SettingDescriptor[]

function memoryStore(settings: unknown = { ...DEFAULT_AGENT_SETTINGS }) {
  const store = {
    revision: 4,
    writes: 0,
    state: { formatVersion: 1, activeWorkspaceId: null, workspaces: [], settings } as Record<
      string,
      unknown
    >,
    readAppStateRevision: async () => store.revision,
    readAppState: async () => structuredClone(store.state),
    writeAppState: async (next: unknown) => {
      store.state = structuredClone(next) as Record<string, unknown>
      store.revision += 1
      store.writes += 1
      return { ok: true as const, revision: store.revision }
    },
  }
  return store satisfies SettingsStateStore
}

async function failure(run: () => Promise<unknown>) {
  try {
    await run()
  } catch (error) {
    const appError = error as Error & { debugMessage?: string; details?: Record<string, unknown> }
    return { message: appError.debugMessage ?? appError.message, details: appError.details ?? {} }
  }
  throw new Error('expected a refusal')
}

const keys = async (search: string) =>
  (await listSettings(memoryStore(), person, { search })).settings.map(row => row.key)

describe('settings list is compact, get is complete', () => {
  it('lists every key in a few fields and stays small', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 })
    const list = await listSettings(store, person, {})
    expect(list.total).toBe(descriptors.length)
    for (const row of list.settings) {
      expect(Object.keys(row)).toEqual(
        expect.arrayContaining(['key', 'title', 'section', 'value', 'access']),
      )
      expect(
        Object.keys(row).filter(
          field => !['key', 'title', 'section', 'value', 'access', 'changed'].includes(field),
        ),
      ).toEqual([])
    }
    expect(list.settings.find(row => row.key === 'uiFontSize')).toEqual({
      key: 'uiFontSize',
      title: 'Interface Font Size',
      section: 'appearance',
      value: 20,
      access: 'write',
      changed: true,
    })
    expect(list.settings.find(row => row.key === 'language')).not.toHaveProperty('changed')
    // Field names alone cost ~40 bytes per row; values of maps and lists make up most of the rest.
    expect(JSON.stringify(list).length).toBeLessThan(10 * 1024)
  })

  it('returns every field per row on request', async () => {
    const list = await listSettings(memoryStore(), person, { search: 'font', detail: true })
    expect(list.settings[0]).toMatchObject({ type: expect.any(String), effect: 'live' })
  })

  it('gets the type, allowed values, default, effect, aliases and Settings page', async () => {
    expect(await getSetting(memoryStore(), person, 'uiFontSize')).toEqual({
      key: 'uiFontSize',
      title: 'Interface Font Size',
      section: 'appearance',
      page: 'Settings → Appearance',
      type: 'number(14..24, step 1)',
      allowed: 'a number from 14 to 24 in steps of 1',
      value: 18,
      default: 18,
      changed: false,
      effect: 'live',
      sensitivity: 'normal',
      access: 'write',
      aliases: ['zoom', 'font size', 'text size', 'bigger', 'smaller'],
      revision: 4,
    })
  })
})

describe('finding a key by what the person said', () => {
  it.each([
    ['terminal font', 'terminalFontSize'],
    ['terminal font bigger', 'terminalFontSize'],
    ['font size', 'uiFontSize'],
    ['theme', 'uiTheme'],
    ['dark', 'uiTheme'],
    ['default agent', 'defaultProvider'],
    ['provider', 'defaultProvider'],
    ['notifications', 'systemNotificationsEnabled'],
    ['sound', 'notificationSoundEnabled'],
    ['language', 'language'],
  ])('"%s" puts %s first', async (search, first) => {
    expect((await keys(search))[0]).toBe(first)
  })

  it('also lists the other matches, and nothing for words that name nothing', async () => {
    expect(await keys('font size')).toEqual(
      expect.arrayContaining(['uiFontSize', 'terminalFontSize']),
    )
    expect(await keys('terminal font')).not.toContain('uiFontSize')
    expect(await keys('zzzz')).toEqual([])
  })

  it('names up to five candidates and a command for an unknown key', async () => {
    const error = await failure(() => getSetting(memoryStore(), person, 'fontSize'))
    const candidates = error.details.candidates as string[]
    expect(candidates.length).toBeLessThanOrEqual(5)
    expect(candidates).toEqual(expect.arrayContaining(['uiFontSize', 'terminalFontSize']))
    expect(error.details.next).toEqual([
      `opencove settings get ${candidates[0]}`,
      'opencove settings list font',
    ])
  })
})

describe('access is about the caller', () => {
  it('a person may write every key', async () => {
    const list = await listSettings(memoryStore(), person, {})
    expect(new Set(list.settings.map(row => row.access))).toEqual(new Set(['write']))
    expect(list).not.toHaveProperty('notice')
  })

  it('an operator writes every key, including keys with human sensitivity', async () => {
    const list = await listSettings(memoryStore(), operator, {})
    expect(new Set(list.settings.map(row => row.access))).toEqual(new Set(['write']))
    const access = Object.fromEntries(list.settings.map(row => [row.key, row.access]))
    expect(access).toMatchObject({
      uiFontSize: 'write',
      agentFullAccess: 'write',
      agentControlLevel: 'write',
    })
    expect(list).not.toHaveProperty('notice')
  })

  it('a collaborator reads every key, with one notice naming the reason and the place', async () => {
    const list = await listSettings(memoryStore(), collaborator, {})
    expect(new Set(list.settings.map(row => row.access))).toEqual(new Set(['read']))
    const access = Object.fromEntries(list.settings.map(row => [row.key, row.access]))
    expect(access).toMatchObject({ uiFontSize: 'read', agentFullAccess: 'read' })
    expect(list.notice).toBe(
      'Agent control is collaborator: settings are read-only for agents. A person can switch it in Settings → Agent → Permissions → Agent control.',
    )
  })

  it('get of a human-sensitivity key follows the caller, not the key', async () => {
    const asOperator = await getSetting(memoryStore(), operator, 'agentFullAccess')
    expect(asOperator).toMatchObject({ access: 'write' })
    expect(asOperator).not.toHaveProperty('notice')
    const asCollaborator = await getSetting(memoryStore(), collaborator, 'agentFullAccess')
    expect(asCollaborator).toMatchObject({
      access: 'read',
      page: 'Settings → Agent',
      notice:
        'Agent control is collaborator: settings are read-only for agents. A person can switch it in Settings → Agent → Permissions → Agent control.',
    })
  })
})

describe('effect cannot be misread', () => {
  it('uses only the plain vocabulary', () => {
    for (const descriptor of descriptors) {
      expect(SETTING_EFFECTS, descriptor.key).toContain(descriptor.effect)
    }
  })

  it('carries a sentence with every change that is not live', async () => {
    const store = memoryStore()
    const font = await setSettings(store, person, { key: 'terminalFontSize', value: 15 })
    expect(font).toMatchObject({ effect: 'live' })
    expect(font).not.toHaveProperty('effectNote')
    const model = await setSettings(store, person, {
      key: 'customModelByProvider.codex',
      value: 'gpt-example',
    })
    expect(model).toMatchObject({
      effect: 'new-agents',
      effectNote:
        'Applies to agents started from now on; running agents keep the old value until they are restarted.',
    })
    expect(await resetSetting(store, person, 'defaultTerminalProfileId')).toMatchObject({
      effect: 'new-terminals-and-agents',
      effectNote: expect.stringContaining('terminals and agents opened from now on'),
    })
  })
})

/** A value of the wrong shape or outside the allowed set for this type. */
function badValue(type: SettingValueType): unknown {
  switch (type.kind) {
    case 'boolean':
      return 'yes'
    case 'number':
      return type.max + 1000
    case 'enum':
      return 'not-a-choice'
    case 'string':
      return type.choices ? 'not-a-theme' : '  padded  '
    case 'list':
      return 'not-a-list'
    default:
      return 'not-an-object'
  }
}

describe('types say what is allowed', () => {
  it.each(descriptors.map(descriptor => [descriptor.key, descriptor] as const))(
    '%s has a title, a section, a printable type and a refusal naming what is allowed',
    async (key, descriptor) => {
      expect(descriptor.title.trim()).not.toBe('')
      expect(SETTING_SECTIONS).toContain(descriptor.section)
      const row = await getSetting(memoryStore(), person, key)
      expect(row.type).toMatch(/^[a-z]+(\(.+\))?(\|null)?$/)
      expect(row.allowed).not.toMatch(/undefined/)
      const store = memoryStore()
      const error = await failure(() =>
        setSettings(store, person, { key, value: badValue(descriptor.type) }),
      )
      expect(error.message).toContain(allowedSettingValues(resolveSettingPath(key)))
      expect(error.message).toContain('Nothing was changed.')
      const next = error.details.next as string[]
      expect(next.at(-1)).toBe(`opencove settings get ${key}`)
      expect(store.writes).toBe(0)
    },
  )

  it('lists the built-in themes from the Appearance list plus the plugin form', async () => {
    const row = await getSetting(memoryStore(), person, 'uiTheme')
    expect(row.type).toBe(`string(${[...UI_THEMES, 'plugin:<plugin-id>:<theme-id>'].join('|')})`)
    const error = await failure(() =>
      setSettings(memoryStore(), person, { key: 'uiTheme', value: 'neon' }),
    )
    expect(error.message).toContain('one of dark, light, system, or plugin:<plugin-id>:<theme-id>')
    expect(error.details.next).toEqual([
      'opencove settings set uiTheme dark',
      'opencove settings get uiTheme',
    ])
  })
})

describe('settings set result', () => {
  it('explains a related change in warnings and notes', async () => {
    const result = await setSettings(memoryStore(), person, {
      key: 'defaultProvider',
      value: 'claude-code',
    })
    expect(result).toMatchObject({
      warnings: ['related_settings_adjusted'],
      notes: [
        'agentProviderOrder changed too: the default agent is always first in the agent menu order.',
      ],
    })
  })

  it('reports a dry run without writing', async () => {
    const store = memoryStore()
    const result = await setSettings(store, person, {
      key: 'uiFontSize',
      value: 20,
      dryRun: true,
    })
    expect(result).toMatchObject({
      changed: true,
      dryRun: true,
      key: 'uiFontSize',
      value: 20,
      previous: 18,
      revision: 4,
    })
    expect(store.writes).toBe(0)
    const error = await failure(() =>
      setSettings(store, person, { key: 'uiFontSize', value: 99, dryRun: true }),
    )
    expect(error.message).toContain('a number from 14 to 24')
    expect(error.details.next).toEqual([
      'opencove settings set uiFontSize 24',
      'opencove settings get uiFontSize',
    ])
  })
})

describe('a custom model that is set but not used', () => {
  const unused =
    "customModelEnabledByProvider.codex is false: codex agents use the provider's default model until it is true."
  const notInUse = (result: { warnings: string[]; notes?: string[] }) => ({
    warnings: result.warnings.filter(code => code === 'related_setting_not_in_use'),
    notes: (result.notes ?? []).filter(note => / is (false|empty): /.test(note)),
  })

  it.each([
    ['one entry', { key: 'customModelByProvider.codex', value: 'gpt-5.2' }],
    [
      'the whole map',
      {
        key: 'customModelByProvider',
        value: { ...DEFAULT_AGENT_SETTINGS.customModelByProvider, codex: 'gpt-5.2' },
      },
    ],
    ['a dry run', { key: 'customModelByProvider.codex', value: 'gpt-5.2', dryRun: true }],
  ])('names the enabled flag to change after setting %s', async (_label, input) => {
    const result = await setSettings(memoryStore(), person, input)
    expect(notInUse(result)).toEqual({ warnings: ['related_setting_not_in_use'], notes: [unused] })
  })

  it('says nothing when the entry is enabled, or when the model is cleared', async () => {
    const enabled = memoryStore({
      ...DEFAULT_AGENT_SETTINGS,
      customModelEnabledByProvider: {
        ...DEFAULT_AGENT_SETTINGS.customModelEnabledByProvider,
        codex: true,
      },
    })
    const used = await setSettings(enabled, person, {
      key: 'customModelByProvider.codex',
      value: 'gpt-5.2',
    })
    expect(notInUse(used)).toEqual({ warnings: [], notes: [] })
    const cleared = await setSettings(
      memoryStore({
        ...DEFAULT_AGENT_SETTINGS,
        customModelByProvider: { ...DEFAULT_AGENT_SETTINGS.customModelByProvider, codex: 'x' },
      }),
      person,
      { key: 'customModelByProvider.codex', value: '' },
    )
    expect(notInUse(cleared)).toEqual({ warnings: [], notes: [] })
  })

  it('names the empty model after enabling a custom model without one', async () => {
    const result = await setSettings(memoryStore(), person, {
      key: 'customModelEnabledByProvider.codex',
      value: true,
    })
    expect(result).toMatchObject({
      warnings: ['related_setting_not_in_use'],
      notes: [
        "customModelByProvider.codex is empty: codex agents use the provider's default model until it is set.",
      ],
    })
  })

  it('says nothing when both entries are set in one change', async () => {
    const result = await setSettings(memoryStore(), person, {
      changes: [
        { key: 'customModelEnabledByProvider.codex', value: true },
        { key: 'customModelByProvider.codex', value: 'gpt-5.2' },
      ],
    })
    expect(notInUse(result)).toEqual({ warnings: [], notes: [] })
  })
})

describe('a map that takes one entry says how to address it', () => {
  it.each(descriptors.map(descriptor => [descriptor.key, descriptor] as const))(
    '%s',
    async (key, descriptor) => {
      const row = await getSetting(memoryStore(), person, key)
      const type = descriptor.type
      const first = 'keys' in type ? type.keys?.[0] : undefined
      if (first === undefined) {
        expect(row.allowed).not.toContain('one entry is')
        return
      }
      expect(row.allowed).toContain(`; one entry is <key>.<name>, e.g. ${key}.${first}`)
      // The form it names is one the owner accepts.
      expect((await getSetting(memoryStore(), person, `${key}.${first}`)).key).toBe(
        `${key}.${first}`,
      )
    },
  )

  it('reads customModelByProvider with its entry form', async () => {
    const row = await getSetting(memoryStore(), person, 'customModelByProvider')
    expect(row.allowed).toBe(
      'a JSON map in canonical form; one entry is <key>.<name>, e.g. customModelByProvider.claude-code',
    )
  })
})
