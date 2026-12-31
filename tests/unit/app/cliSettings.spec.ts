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
            allowed: 'the allowed values',
            default: entry
              ? (descriptor.default as Record<string, unknown>)[entry]
              : descriptor.default,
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
  [['settings', 'list', 'terminal', 'font'], 'settings.list', { search: 'terminal font' }],
  [['settings', 'list', '--fields', 'key,type'], 'settings.list', { detail: true }],
  [['settings', 'get', 'uiFontSize'], 'settings.get', { key: 'uiFontSize' }],
  [
    ['settings', 'set', 'uiFontSize', '20', '--dry-run'],
    'settings.set',
    { key: 'uiFontSize', value: 20, dryRun: true },
  ],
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
  f.io.readStdinText = vi.fn(async () => 'Mono\n')
  expect(await run(['settings', 'set', 'terminalFontFamily', '--value-file', '-'], f.io)).toBe(0)
  expect(f.requests.at(-1)).toMatchObject({ payload: { key: 'terminalFontFamily', value: 'Mono' } })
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
    'settings.set is not available to agent terminals: it needs the Operator agent control level; a person can turn it on in Settings → Agent → Permissions → Agent control. Nothing was changed.'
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
                reason: 'operation_denied',
                operationId: 'settings.set',
                operationClass: 'configure',
                requires: 'operator_level',
                message,
              },
            },
          }),
        )
      : new Response(JSON.stringify({ ok: true, value: f.values[request.id] ?? {} }))
  })
  expect(await run(['settings', 'set', 'agentFullAccess', 'true', '-o', 'json'], f.io)).toBe(4)
  expect(f.error()).toMatchObject({
    code: 'common.forbidden',
    retryable: false,
    details: { reason: 'operation_denied', requires: 'operator_level' },
    next: ['opencove settings get agentFullAccess'],
  })
})

it('names the allowed values and a valid command when a value does not parse', async () => {
  const f = settingsFixture()
  expect(await run(['settings', 'set', 'uiFontSize', 'large', '-o', 'json'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    message: 'The value for uiFontSize must be a number: the allowed values. Nothing was changed.',
    next: ['opencove settings set uiFontSize 18'],
  })
})

/** A Worker that refuses these operations with this error, and answers others from f.values. */
function refusing(f: ReturnType<typeof identityFixture>, id: string | string[], error: unknown) {
  const refused = new Set([id].flat())
  f.io.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body))
    f.requests.push(request)
    return refused.has(request.id)
      ? new Response(JSON.stringify({ ok: false, error }))
      : new Response(JSON.stringify({ ok: true, value: f.values[request.id] ?? {} }))
  })
}

const unknownKey = (key: string, candidates: string[], closest?: string) => ({
  code: 'common.invalid_input',
  debugMessage: `Unknown setting "${key}". Did you mean: ${candidates.join(', ')}? Nothing was changed.`,
  details: {
    reason: 'unknown_setting',
    candidates,
    ...(closest ? { closest } : {}),
    next: [`opencove settings get ${candidates[0]}`, 'opencove settings list font'],
  },
})

it("offers the caller's command with the key the Worker says the text spells", async () => {
  const cases: Array<[string[], string, string]> = [
    [['set', 'terminal.fontSize', '16'], 'settings.get', 'set terminalFontSize 16'],
    [
      ['set', 'terminal.fontSize', '16', '--dry-run'],
      'settings.get',
      'set terminalFontSize 16 --dry-run',
    ],
    [
      ['set', 'terminal.fontSize', '--json', '16'],
      'settings.set',
      'set terminalFontSize --json 16',
    ],
    // The words the caller typed are kept: the file is named again, not copied into the line.
    [
      ['set', 'terminal.fontSize', '--value-file', 'size.txt'],
      'settings.get',
      'set terminalFontSize --value-file size.txt',
    ],
    [['reset', 'terminal.fontSize'], 'settings.reset', 'reset terminalFontSize'],
  ]
  for (const [words, operation, corrected] of cases) {
    const f = identityFixture()
    f.io.readTextFile = vi.fn(async () => '16')
    refusing(
      f,
      operation,
      unknownKey('terminal.fontSize', ['terminalFontSize'], 'terminalFontSize'),
    )
    expect(await run(['settings', ...words, '-o', 'json'], f.io), corrected).toBe(2)
    expect(f.error(), corrected).toMatchObject({
      candidates: ['terminalFontSize'],
      next: [
        `opencove settings ${corrected} -o json`,
        'opencove settings get terminalFontSize',
        'opencove settings list font',
      ],
    })
    expect(f.requests.filter(r => r.id !== operation && r.id.startsWith('settings.'))).toEqual([])
  }
})

it("replaces the word in the key's place, whatever else of the line is the same word", async () => {
  const cases: Array<[string[], string, string, string]> = [
    // The value is the same word as the key: only the key's place changes.
    [
      ['settings', 'set', '16', '16', '--dry-run'],
      '16',
      'terminalFontSize',
      'opencove settings set terminalFontSize 16 --dry-run',
    ],
    // Options before the command are the caller's too.
    [
      ['-q', 'settings', 'set', 'uifontsize', 'uifontsize'],
      'uifontsize',
      'uiFontSize',
      'opencove -q settings set uiFontSize uifontsize',
    ],
    // A word that is the value of an option is not the key.
    [
      ['settings', 'set', '--value', 'terminal.fontSize', 'terminal.fontSize'],
      'terminal.fontSize',
      'terminalFontSize',
      'opencove settings set --value terminal.fontSize terminalFontSize',
    ],
    // After "--" every word is a positional: the first is the key.
    [
      ['settings', 'set', '--', 'terminal.fontSize', '-5'],
      'terminal.fontSize',
      'terminalFontSize',
      'opencove settings set -- terminalFontSize -5',
    ],
    // "-ojson" carries its own value: the word after it is the key.
    [
      ['settings', 'set', '-ojson', 'uifontsize', '16'],
      'uifontsize',
      'uiFontSize',
      'opencove settings set -ojson uiFontSize 16',
    ],
    // "-" is the value of --value-file (stdin), not an option whose value follows.
    [
      ['settings', 'set', '--value-file', '-', 'uifontsize'],
      'uifontsize',
      'uiFontSize',
      'opencove settings set --value-file - uiFontSize',
    ],
    // One entry of a map stays one entry.
    [
      ['settings', 'reset', 'customModelByProvide.codex'],
      'customModelByProvide.codex',
      'customModelByProvider.codex',
      'opencove settings reset customModelByProvider.codex',
    ],
  ]
  for (const [argv, typed, closest, corrected] of cases) {
    const f = identityFixture()
    f.io.readStdinText = async () => '16'
    refusing(
      f,
      ['settings.get', 'settings.set', 'settings.reset'],
      unknownKey(typed, [closest.split('.')[0]], closest),
    )
    expect(await run(argv, f.io), corrected).toBe(2)
    expect(f.error().next?.[0], corrected).toBe(corrected)
  }
})

it('prints no write for a key the Worker did not list, or one that is not a key', async () => {
  for (const [candidates, closest] of [
    [['terminalFontSize'], '--dry-run'],
    [['terminalFontSize'], 'uiFontSize'],
    [['terminalFontSize'], 'terminalFontSize 16; echo'],
    [['terminalFontSize'], "terminalFontSize'"],
  ] as Array<[string[], string]>) {
    const f = identityFixture()
    refusing(f, 'settings.get', unknownKey('terminal.fontSize', candidates, closest))
    expect(await run(['settings', 'set', 'terminal.fontSize', '16', '-o', 'json'], f.io)).toBe(2)
    expect(f.error().next, closest).toEqual([
      'opencove settings get terminalFontSize',
      'opencove settings list font',
    ])
  }
})

it('a key that only resembles others gets reads, never a write to one of them', async () => {
  for (const words of [
    ['set', 'fontSize', '20'],
    ['set', 'fontSize', '20', '--dry-run'],
    ['set', 'fontSize', '--json', '20'],
    ['reset', 'fontSize'],
    ['get', 'fontSize'],
  ]) {
    const f = identityFixture()
    refusing(
      f,
      ['settings.get', 'settings.set', 'settings.reset'],
      unknownKey('fontSize', ['uiFontSize', 'terminalFontSize']),
    )
    expect(await run(['settings', ...words, '-o', 'json'], f.io), words.join(' ')).toBe(2)
    expect(f.error().next, words.join(' ')).toEqual([
      'opencove settings get uiFontSize',
      'opencove settings list font',
    ])
    expect(f.error().candidates).toEqual(['uiFontSize', 'terminalFontSize'])
  }
})

it('a long settings table names the narrower reads; a short one and JSON add nothing', async () => {
  const row = (i: number) => ({ key: `setting${i}`, value: i, access: 'write', title: `S ${i}` })
  const long = settingsFixture()
  long.values['settings.list'] = {
    revision: 1,
    total: 21,
    settings: Array.from({ length: 21 }, (_, i) => row(i)),
  }
  expect(await run(['settings', 'list', '-o', 'table'], long.io)).toBe(0)
  expect(long.out().trimEnd().split('\n').at(-1)).toBe(
    '21 settings · narrower: opencove settings list agent, or --section canvas',
  )
  const short = settingsFixture()
  short.values['settings.list'] = { revision: 1, total: 2, settings: [row(1), row(2)] }
  expect(await run(['settings', 'list', 'font', '-o', 'table'], short.io)).toBe(0)
  expect(short.out().trimEnd().split('\n').at(-1)).toMatch(/^setting2 /)
  const json = settingsFixture()
  json.values['settings.list'] = long.values['settings.list']
  expect(await run(['settings', 'list'], json.io)).toBe(0)
  expect(JSON.parse(json.out()).settings).toHaveLength(21)
})

it('a long unfiltered settings list leads with notice and total and says once how to narrow it', async () => {
  const row = (i: number) => ({ key: `setting${i}`, value: i, access: 'read', title: `S ${i}` })
  const f = settingsFixture()
  f.values['settings.list'] = {
    revision: 1,
    total: 21,
    settings: Array.from({ length: 21 }, (_, i) => row(i)),
    notice: 'A person allows writes in Settings.',
  }
  expect(await run(['settings', 'list'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(Object.keys(result)).toEqual(['notice', 'total', 'narrow', 'revision', 'settings'])
  expect(result.narrow).toBe(
    'Words search setting names and titles; --section reads one Settings page.',
  )
  expect(result.settings[0]).toEqual(row(0))
  const words = settingsFixture()
  words.values['settings.list'] = { ...f.values['settings.list'], notice: undefined }
  expect(await run(['settings', 'list', 'font'], words.io)).toBe(0)
  expect(Object.keys(JSON.parse(words.out()))).toEqual(['total', 'revision', 'settings'])
})

it('a set refused for the agent control level offers the read of that key', async () => {
  const f = identityFixture()
  const message = 'opencove settings set is not allowed: it needs the Operator agent control level.'
  refusing(f, 'settings.set', {
    code: 'common.forbidden',
    debugMessage: message,
    details: { reason: 'operation_denied', message },
  })
  expect(await run(['settings', 'set', 'terminalFontSize', '--json', '15'], f.io)).toBe(4)
  expect(f.error()).toMatchObject({ message, next: ['opencove settings get terminalFontSize'] })
})
