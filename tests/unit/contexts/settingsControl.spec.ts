import { describe, expect, it } from 'vitest'
import {
  getSetting,
  listSettings,
  resetSetting,
  setSettings,
  type SettingsStateStore,
} from '../../../src/contexts/settings/application/settingsControl'
import type { SettingsCaller } from '../../../src/contexts/settings/application/settingsControlValues'
import {
  DEFAULT_AGENT_SETTINGS,
  normalizeAgentSettings,
} from '../../../src/contexts/settings/domain/agentSettings'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

const person: SettingsCaller = { kind: 'person' }
const operator: SettingsCaller = { kind: 'grant', level: 'operator' }
const collaborator: SettingsCaller = { kind: 'grant', level: 'collaborator' }
const CANARY = 'sk-canary-7f3a9c'

function memoryStore(settings: unknown, beforeWrite?: (store: MemoryStore) => void) {
  const store = {
    revision: 4,
    writes: 0,
    state: {
      formatVersion: 1,
      activeWorkspaceId: 'project-123',
      workspaces: [{ id: 'project-123', name: 'Review', nodes: [] }],
      settings,
    } as Record<string, unknown>,
    readAppStateRevision: async () => store.revision,
    readAppState: async () => structuredClone(store.state),
    writeAppState: async (next: unknown, options: { expectedRevision: number }) => {
      const hook = beforeWrite
      beforeWrite = undefined
      hook?.(store)
      if (options.expectedRevision !== store.revision) {
        return {
          ok: false as const,
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: `App state revision conflict (expected=${options.expectedRevision}, current=${store.revision}).`,
          }),
        }
      }
      store.state = structuredClone(next) as Record<string, unknown>
      store.revision += 1
      store.writes += 1
      return { ok: true as const, revision: store.revision }
    },
  }
  return store satisfies SettingsStateStore
}
type MemoryStore = ReturnType<typeof memoryStore>

const stored = (store: MemoryStore) => store.state.settings as Record<string, unknown>
const withEnv = () => ({
  ...DEFAULT_AGENT_SETTINGS,
  agentEnvByProvider: {
    ...DEFAULT_AGENT_SETTINGS.agentEnvByProvider,
    codex: [{ id: 'row-1', key: 'OPENAI_API_KEY', value: CANARY, enabled: true }],
  },
})

async function failure(run: () => Promise<unknown>) {
  try {
    await run()
  } catch (error) {
    const appError = error as Error & { code?: string; debugMessage?: string; details?: unknown }
    // The descriptor's debugMessage is what reaches the caller over the Control Surface.
    return {
      code: appError.code,
      message: appError.debugMessage ?? appError.message,
      details: appError.details as Record<string, unknown> | undefined,
    }
  }
  throw new Error('expected a refusal')
}

describe('settings set', () => {
  it('writes the requested key and keeps every other key byte-for-byte', async () => {
    const store = memoryStore(structuredClone(withEnv()))
    const before = JSON.stringify(normalizeAgentSettings(stored(store)))
    const result = await setSettings(store, person, { key: 'uiFontSize', value: 20 })
    expect(result).toMatchObject({
      changed: true,
      key: 'uiFontSize',
      value: 20,
      previous: 18,
      effect: 'live',
      revision: 5,
      alsoChanged: [],
    })
    const after = stored(store)
    expect(after.uiFontSize).toBe(20)
    expect(JSON.stringify({ ...after, uiFontSize: 18 })).toBe(before)
    expect(store.state.workspaces).toEqual([{ id: 'project-123', name: 'Review', nodes: [] }])
  })

  it('writes agentFullAccess explicitly when the saved object predates it', async () => {
    const legacy: Record<string, unknown> = { language: 'en', uiFontSize: 16 }
    expect(normalizeAgentSettings(legacy).agentFullAccess).toBe(true)
    const store = memoryStore(legacy)
    await setSettings(store, person, { key: 'terminalFontSize', value: 14 })
    expect(stored(store)).toHaveProperty('agentFullAccess', true)
    expect(stored(store).terminalFontSize).toBe(14)
    expect(normalizeAgentSettings(stored(store)).agentFullAccess).toBe(true)
    expect(Object.keys(stored(store)).sort()).toEqual(Object.keys(DEFAULT_AGENT_SETTINGS).sort())
  })

  it.each([
    ['uiFontSize', 99, 'a number from 14 to 24'],
    ['language', 'fr', 'one of en, zh-CN'],
    ['focusNodeTargetZoom', 0.555, 'in steps of 0.01'],
    ['taskTagOptions', ['bug', 'bug'], 'no duplicates'],
    ['terminalFontFamily', '  Mono ', 'without surrounding whitespace'],
    ['agentFullAccess', 'yes', 'true or false'],
  ])('refuses %s=%j instead of storing what normalize makes of it', async (key, value, allowed) => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    const error = await failure(() => setSettings(store, person, { key, value }))
    expect(error.code).toBe('common.invalid_input')
    expect(error.message).toContain(allowed)
    expect(error.message).toContain('Nothing was changed.')
    expect(store.writes).toBe(0)
  })

  it('refuses a coupled value that would not be kept, and accepts it with its partner', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS, updateChannel: 'nightly' })
    const error = await failure(() =>
      setSettings(store, person, { key: 'updatePolicy', value: 'auto' }),
    )
    expect(error.message).toContain('would store "prompt"')
    const batch = await setSettings(store, person, {
      changes: [
        { key: 'updateChannel', value: 'stable' },
        { key: 'updatePolicy', value: 'auto' },
      ],
    })
    expect(batch).toMatchObject({ changed: true, revision: 5 })
    expect(stored(store)).toMatchObject({ updateChannel: 'stable', updatePolicy: 'auto' })
  })

  it('reports keys OpenCove adjusted to stay consistent', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    const result = await setSettings(store, person, {
      key: 'defaultProvider',
      value: 'claude-code',
    })
    expect(result).toMatchObject({ changed: true, warnings: ['related_settings_adjusted'] })
    expect('alsoChanged' in result && result.alsoChanged.map(entry => entry.key)).toEqual([
      'agentProviderOrder',
    ])
    expect((stored(store).agentProviderOrder as string[])[0]).toBe('claude-code')
  })

  it('addresses a declared map entry and leaves the other entries alone', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    await setSettings(store, person, { key: 'customModelEnabledByProvider.codex', value: true })
    expect(stored(store).customModelEnabledByProvider).toEqual({
      ...DEFAULT_AGENT_SETTINGS.customModelEnabledByProvider,
      codex: true,
    })
    const error = await failure(() =>
      setSettings(store, person, { key: 'customModelEnabledByProvider.nope', value: true }),
    )
    expect(error.message).toContain('Entries: claude-code, codex')
    const whole = await failure(() =>
      setSettings(store, person, { key: 'keybindings.app', value: null }),
    )
    expect(whole.message).toContain('changed as a whole value')
  })

  it('is a no-op without a write when the value is already set', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    const result = await setSettings(store, person, { key: 'language', value: 'en' })
    expect(result).toMatchObject({ changed: false, revision: 4 })
    expect(store.writes).toBe(0)
  })

  it('suggests the nearest keys for a typo', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    const error = await failure(() => setSettings(store, person, { key: 'uiFontSise', value: 1 }))
    expect(error.message).toContain('Unknown setting "uiFontSise". Did you mean: uiFontSize')
    expect(error.details).toMatchObject({
      next: ['opencove settings get uiFontSize', 'opencove settings list font'],
    })
    expect(error.details).not.toHaveProperty('hint')
  })

  it("names one key as the caller's only when the text spells that key", async () => {
    const advice = async (key: string) => {
      const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
      const error = await failure(() => setSettings(store, person, { key, value: 16 }))
      expect(store.writes).toBe(0)
      const details = error.details as { candidates: string[]; closest?: string; next: string[] }
      // The Worker's own next commands only read, whatever the text resembles.
      expect(details.next.every(line => /^opencove settings (get|list) /.test(line))).toBe(true)
      return details
    }

    // The same words written another way, or one small typo of exactly one key.
    for (const text of [
      'terminal.fontSize',
      'terminal-font-size',
      'terminal_font_size',
      'TerminalFontSize',
      'terminalfontsize',
      'terminalFontSiz',
      'termnalFontSize',
    ]) {
      const details = await advice(text)
      expect(details, text).toMatchObject({ closest: 'terminalFontSize' })
      expect(details.candidates[0], text).toBe('terminalFontSize')
      expect(details.next[0], text).toBe('opencove settings get terminalFontSize')
    }
    expect(await advice('uiFontSise')).toMatchObject({ closest: 'uiFontSize' })
    expect((await advice('terminal.fontSize')).candidates).toEqual(['terminalFontSize'])

    // A resemblance is listed and never named as the caller's key: two keys hold both words of
    // "fontSize", and "terminal.font" is short of several keys.
    const both = await advice('fontSize')
    expect(both.candidates.slice(0, 2).sort()).toEqual(['terminalFontSize', 'uiFontSize'])
    expect(both).not.toHaveProperty('closest')
    const part = await advice('terminal.font')
    expect(part.candidates).toContain('terminalFontSize')
    expect(part).not.toHaveProperty('closest')
    expect(await advice('terminal')).not.toHaveProperty('closest')

    // key.entry names one entry: it is the caller's only as that entry of a key that declares
    // it. The bare key would be a wider write (every entry instead of one).
    for (const text of ['customModelByProvide.codex', 'custommodelbyprovider.codex']) {
      expect(await advice(text), text).toMatchObject({ closest: 'customModelByProvider.codex' })
    }
    for (const text of [
      'customModelByProvide.nobody',
      'sidebarVie.x',
      'keybinding.x',
      'terminal.fontSiz',
    ]) {
      expect(await advice(text), text).not.toHaveProperty('closest')
    }
    // A text another key begins with, or with a word more than the key has, is not a typo of
    // the shorter key.
    for (const text of [
      'notificationSoundV',
      'notificationSoundE',
      'notificationSoundX',
      'taskPromptTemplatesB',
    ]) {
      const details = await advice(text)
      expect(details, text).not.toHaveProperty('closest')
      expect(details.candidates.length, text).toBeGreaterThan(0)
    }
    expect(await advice('zzz')).toEqual({
      reason: 'unknown_setting',
      key: 'zzz',
      candidates: [],
      next: ['opencove settings list zzz'],
    })
  })

  it('replays a definite revision conflict and keeps the concurrent change', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS }, concurrent => {
      concurrent.state = {
        ...concurrent.state,
        settings: { ...DEFAULT_AGENT_SETTINGS, language: 'zh-CN' },
      }
      concurrent.revision += 1
    })
    const result = await setSettings(store, person, { key: 'uiFontSize', value: 22 })
    expect(result).toMatchObject({ changed: true, revision: 6 })
    expect(stored(store)).toMatchObject({ language: 'zh-CN', uiFontSize: 22 })
    expect(store.writes).toBe(1)
  })

  it('does not replay an unknown write failure', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    let calls = 0
    store.writeAppState = async () => {
      calls += 1
      return {
        ok: false as const,
        error: createAppErrorDescriptor('persistence.io_failed', { debugMessage: 'disk full' }),
      }
    }
    const error = await failure(() => setSettings(store, person, { key: 'uiFontSize', value: 20 }))
    expect(error.code).toBe('persistence.io_failed')
    expect(calls).toBe(1)
  })
})

describe('settings authority', () => {
  it.each([
    ['agentFullAccess', true],
    ['agentControlLevel', 'collaborator'],
    ['agentEnvByProvider.codex', []],
    ['codexReuseRunningAppServer', true],
  ])('lets an operator grant change and reset %s', async (key, value) => {
    const store = memoryStore(
      normalizeAgentSettings({ ...withEnv(), agentControlLevel: 'operator' }),
    )
    const written = await setSettings(store, operator, { key, value })
    expect(written).toMatchObject({ changed: true })
    expect(JSON.stringify(written)).not.toContain(CANARY)
    expect(store.writes).toBe(1)
    const reset = await resetSetting(store, operator, key)
    expect(JSON.stringify(reset)).not.toContain(CANARY)
    expect(store.writes).toBeLessThanOrEqual(2)
  })

  it('lets an operator grant lower its own control level', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS, agentControlLevel: 'operator' })
    await setSettings(store, operator, { key: 'agentControlLevel', value: 'collaborator' })
    expect(stored(store).agentControlLevel).toBe('collaborator')
  })

  it('lets an operator grant turn Worker management off, and only a person turn it on', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    expect(stored(store).agentWorkerAccess).toBe(true)
    await setSettings(store, operator, { key: 'agentWorkerAccess', value: false })
    expect(stored(store).agentWorkerAccess).toBe(false)
    const writes = store.writes
    // A write of true, a reset to the default and a dry run of either are one refusal.
    for (const attempt of [
      () => setSettings(store, operator, { key: 'agentWorkerAccess', value: true }),
      () => setSettings(store, operator, { key: 'agentWorkerAccess', value: true, dryRun: true }),
      () =>
        setSettings(store, operator, {
          changes: [
            { key: 'uiFontSize', value: 21 },
            { key: 'agentWorkerAccess', value: true },
          ],
        }),
      () => resetSetting(store, operator, 'agentWorkerAccess'),
    ]) {
      const error = await attempt().then(
        () => null,
        (thrown: { toDescriptor: () => { code: string; details: unknown } }) =>
          thrown.toDescriptor(),
      )
      expect(error).toMatchObject({
        code: 'common.forbidden',
        details: {
          reason: 'field_denied',
          key: 'agentWorkerAccess',
          requires: 'person',
          message:
            'agentWorkerAccess is off, and only a person turns it on: Settings → Agent → Permissions → Agents manage the Worker. Nothing was changed.',
        },
      })
    }
    expect(store.writes).toBe(writes)
    expect(stored(store).agentWorkerAccess).toBe(false)
    expect(stored(store).uiFontSize).toBe(DEFAULT_AGENT_SETTINGS.uiFontSize)

    const result = await setSettings(store, person, { key: 'agentWorkerAccess', value: true })
    expect(result).toMatchObject({ changed: true, value: true, previous: false })
    // Already on: an agent's write of the same value changes nothing and is not a refusal.
    expect(
      await setSettings(store, operator, { key: 'agentWorkerAccess', value: true }),
    ).toMatchObject({ changed: false })
  })

  it('lets a person change a key with human sensitivity', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    const result = await setSettings(store, person, { key: 'agentFullAccess', value: true })
    expect(result).toMatchObject({ changed: true, value: true, previous: false })
  })

  it('never returns a secret to a grant caller', async () => {
    const store = memoryStore(withEnv())
    for (const caller of [operator, collaborator]) {
      const outputs = [
        await listSettings(store, caller, {}),
        await listSettings(store, caller, { search: 'env' }),
        await getSetting(store, caller, 'agentEnvByProvider'),
        await getSetting(store, caller, 'agentEnvByProvider.codex'),
        await setSettings(store, caller, { key: 'uiFontSize', value: 21 }),
        ...(caller === operator
          ? [
              await setSettings(memoryStore(withEnv()), caller, {
                key: 'agentEnvByProvider.codex',
                value: [],
              }),
            ]
          : []),
        await failure(() => getSetting(store, caller, 'agentEnvByProvider.nope')),
      ]
      for (const output of outputs) {
        const text = JSON.stringify(output) + String((output as Error).message ?? '')
        expect(text).not.toContain(CANARY)
      }
      expect((await getSetting(store, caller, 'agentEnvByProvider')).value).toEqual({ set: true })
    }
    const own = await getSetting(store, person, 'agentEnvByProvider.codex')
    expect(JSON.stringify(own)).toContain(CANARY)
  })

  it('shows private content to operators and to people, never to collaborators', async () => {
    const quickPhrases = [
      { id: 'phrase-1', title: 'Review', content: 'Check the diff', enabled: true },
    ]
    const store = memoryStore({
      ...normalizeAgentSettings({ ...DEFAULT_AGENT_SETTINGS, quickPhrases }),
    })
    expect((await getSetting(store, collaborator, 'quickPhrases')).value).toEqual({
      redacted: 'private',
    })
    expect((await getSetting(store, operator, 'quickPhrases')).value).toEqual(
      normalizeAgentSettings({ quickPhrases }).quickPhrases,
    )
    const rows = (await listSettings(store, collaborator, { section: 'agent' })).settings
    expect(rows.find(row => row.key === 'agentFullAccess')?.access).toBe('read')
    expect(rows.find(row => row.key === 'defaultProvider')?.access).toBe('read')
  })
})

describe('settings list, get and reset', () => {
  it('filters by search, section and changed values', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS, uiTheme: 'light', uiFontSize: 20 })
    const changed = await listSettings(store, person, { changedOnly: true })
    expect(changed.settings.map(row => row.key).sort()).toEqual(['uiFontSize', 'uiTheme'])
    const theme = await listSettings(store, person, { search: 'theme' })
    expect(theme.settings.map(row => row.key)).toContain('uiTheme')
    const canvas = await listSettings(store, person, { section: 'canvas' })
    expect(canvas.settings.every(row => row.section === 'canvas')).toBe(true)
    expect(canvas.total).toBe(canvas.settings.length)
    const error = await failure(() => listSettings(store, person, { section: 'nowhere' }))
    expect(error.message).toContain('Sections: general, appearance')
  })

  it('reads one setting with its type and default', async () => {
    const store = memoryStore({ ...DEFAULT_AGENT_SETTINGS })
    expect(await getSetting(store, person, 'uiFontSize')).toMatchObject({
      key: 'uiFontSize',
      section: 'appearance',
      title: 'Interface Font Size',
      type: 'number(14..24, step 1)',
      value: 18,
      default: 18,
      changed: false,
      access: 'write',
      revision: 4,
    })
  })

  it('resets to the default and keeps the agent menu consistent with the default agent', async () => {
    const store = memoryStore(
      normalizeAgentSettings({ ...DEFAULT_AGENT_SETTINGS, defaultProvider: 'claude-code' }),
    )
    await setSettings(store, person, { key: 'uiFontSize', value: 22 })
    expect(await resetSetting(store, person, 'uiFontSize')).toMatchObject({
      changed: true,
      value: 18,
      previous: 22,
    })
    const order = await resetSetting(store, person, 'agentProviderOrder')
    expect((order.value as string[])[0]).toBe('claude-code')
  })
})
