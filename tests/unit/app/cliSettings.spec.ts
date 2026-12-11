// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'
import { describeSettingType } from '../../../src/contexts/settings/application/settingsControlValues'
import { SETTINGS_REGISTRY } from '../../../src/contexts/settings/domain/settingsRegistry'

/** What settings.get returns, so the CLI parses by the Worker's declared type. */
function settingsFixture(inside = false) {
  const f = identityFixture(inside)
  const fetch = f.io.fetch
  f.io.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    if (request.id === 'settings.get') {
      const [head, entry] = String(request.payload.key).split('.')
      const descriptor = SETTINGS_REGISTRY[head as keyof typeof SETTINGS_REGISTRY]
      f.requests.push(request)
      return new Response(
        JSON.stringify({
          ok: true,
          value: {
            key: request.payload.key,
            type: describeSettingType(descriptor.type),
            value: entry
              ? (descriptor.default as Record<string, unknown>)[entry]
              : descriptor.default,
          },
        }),
      )
    }
    return fetch(url as string, init)
  })
  return f
}

it.each([
  [['settings', 'list'], 'settings.list', {}],
  [
    ['settings', 'list', '--search', 'font', '--section', 'terminal', '--changed'],
    'settings.list',
    { search: 'font', section: 'terminal', changedOnly: true },
  ],
  [['settings', 'get', 'uiFontSize'], 'settings.get', { key: 'uiFontSize' }],
  [['settings', 'set', 'uiFontSize', '20'], 'settings.set', { key: 'uiFontSize', value: 20 }],
  [
    ['settings', 'set', 'focusNodeOnClick', 'off'],
    'settings.set',
    { key: 'focusNodeOnClick', value: false },
  ],
  [['settings', 'set', 'language', 'zh-CN'], 'settings.set', { key: 'language', value: 'zh-CN' }],
  [
    ['settings', 'set', 'customModelEnabledByProvider.codex', 'true'],
    'settings.set',
    { key: 'customModelEnabledByProvider.codex', value: true },
  ],
  [
    ['settings', 'set', 'taskTagOptions', '["bug"]'],
    'settings.set',
    { key: 'taskTagOptions', value: ['bug'] },
  ],
  [
    ['settings', 'set', 'terminalFontFamily', '--json', 'null'],
    'settings.set',
    { key: 'terminalFontFamily', value: null },
  ],
  [
    ['settings', 'set', 'terminalFontFamily', '--value', '-Mono'],
    'settings.set',
    { key: 'terminalFontFamily', value: '-Mono' },
  ],
  [['settings', 'reset', 'uiFontSize'], 'settings.reset', { key: 'uiFontSize' }],
])('maps %j to %s', async (args, id, payload) => {
  const f = settingsFixture()
  f.values[id] = { changed: true }
  expect(await run(args, f.io)).toBe(0)
  expect(f.requests.at(-1)).toEqual(expect.objectContaining({ id, payload }))
})

it('reads the value from a file or standard input without its final newline', async () => {
  const f = settingsFixture()
  f.io.readStdinText = vi.fn(async () => 'Review\n')
  expect(await run(['settings', 'set', 'taskTitleModel', '--value-file', '-'], f.io)).toBe(0)
  expect(f.requests.at(-1)).toMatchObject({ payload: { key: 'taskTitleModel', value: 'Review' } })
})

it.each([
  [['settings', 'set', 'uiFontSize', 'large'], 'must be a number'],
  [['settings', 'set', 'focusNodeOnClick', 'maybe'], 'must be true or false'],
  [['settings', 'set', 'taskTagOptions', 'bug'], 'must be JSON'],
  [['settings', 'set', 'uiFontSize'], 'Missing the value for uiFontSize'],
])('refuses %j before writing', async (args, message) => {
  const f = settingsFixture()
  expect(await run([...args, '-o', 'json'], f.io)).toBe(2)
  expect(f.error().message).toContain(message)
  expect(f.requests.some(r => r.id === 'settings.set')).toBe(false)
})

it('returns exit 5 before a settings write on an older Worker', async () => {
  const f = identityFixture(false)
  f.values['system.operations'] = { operations: [] }
  expect(await run(['settings', 'set', 'uiFontSize', '20', '-o', 'json'], f.io)).toBe(5)
  expect(f.requests.some(r => r.id === 'settings.set')).toBe(false)
})

it('prints the Worker refusal sentence and its next command', async () => {
  const f = identityFixture()
  const message =
    'Only a person can change agentFullAccess. Ask the user to change "Full Access Mode" in Settings → Agent. Nothing was changed.'
  f.io.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body))
    return request.id === 'settings.set'
      ? new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'common.forbidden',
              debugMessage: message,
              details: {
                reason: 'human_only_setting',
                message,
                hint: 'Ask the user to change "Full Access Mode" in Settings → Agent.',
              },
            },
          }),
        )
      : new Response(JSON.stringify({ ok: true, value: f.values[request.id] ?? {} }))
  })
  expect(await run(['settings', 'set', 'agentFullAccess', 'true', '-o', 'json'], f.io)).toBe(4)
  expect(f.error()).toMatchObject({
    code: 'common.forbidden',
    message,
    hint: 'Ask the user to change "Full Access Mode" in Settings → Agent.',
  })
})
