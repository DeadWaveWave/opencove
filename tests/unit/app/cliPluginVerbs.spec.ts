// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { CONTROL_SURFACE_PROTOCOL_VERSION } from '../../../src/shared/contracts/controlSurface'
import { isGitPluginSource } from '../../../src/app/cli/commands/pluginInstall'
import type { CliIo } from '../../../src/app/cli/core/io'

const details = {
  plugin: {
    id: 'sample-clock',
    status: 'ready',
    enabled: true,
    commands: [
      { id: 'status', title: 'Status', target: 'plugin', usage: 'No params' },
      { id: 'focus', title: 'Focus', target: 'window' },
    ],
    preferences: [
      { id: 'format', title: 'Format', type: 'string', default: '24h', enum: ['12h', '24h'] },
      { id: 'interval', title: 'Interval', type: 'number', default: 10, minimum: 1, maximum: 60 },
      { id: 'sound', title: 'Sound', type: 'boolean', default: false },
    ],
  },
  logs: Array.from({ length: 5 }, (_, i) => `line ${i + 1}`),
}

type Reply = (payload: Record<string, unknown>) => unknown
function fixture(replies: Record<string, Reply | unknown>) {
  let out = '',
    err = ''
  const requests: { id: string; payload: Record<string, unknown> }[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    requests.push({ id: body.id, payload: body.payload })
    if (body.id === 'system.capabilities') {
      return new Response(
        JSON.stringify({ ok: true, value: { protocolVersion: CONTROL_SURFACE_PROTOCOL_VERSION } }),
      )
    }
    const reply = replies[body.id]
    const value = typeof reply === 'function' ? (reply as Reply)(body.payload) : reply
    if (value instanceof Error) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'plugin.operation_failed',
            params: { reason: value.message },
            debugMessage: value.message,
          },
        }),
      )
    }
    return new Response(JSON.stringify({ ok: true, value: value ?? null }))
  })
  const io: CliIo = {
    stdout: { write: s => void (out += s) },
    stderr: { write: s => void (err += s) },
    env: { OPENCOVE_CONTROL_URL: 'http://fake', OPENCOVE_CONTROL_TOKEN: 'fake' },
    fetch,
    now: Date.now,
    readStdinText: vi.fn(),
    readTextFile: vi.fn(),
  }
  return {
    io,
    requests,
    sent: (id: string) => requests.filter(r => r.id === id).map(r => r.payload),
    out: () => JSON.parse(out),
    err: () => JSON.parse(err).error,
  }
}

it.each([
  ['https://github.com/example/sample-clock.git', true],
  ['https://github.com/example/sample-clock', true],
  ['git@github.com:example/sample-clock.git', true],
  ['ssh://git@example.com/sample-clock', true],
  ['file:///srv/repos/sample-clock', true],
  ['/srv/repos/sample-clock.git', true],
  ['./sample-clock', false],
  ['/srv/plugins/sample-clock', false],
  ['sample-clock', false],
  ['C:\\plugins\\sample-clock', false],
])('detects %s as a Git source: %s', (source, git) => {
  expect(isGitPluginSource(source)).toBe(git)
})

it('installs a Git URL through plugin.git.install and reports a plugin waiting for a person', async () => {
  const f = fixture({
    'plugin.git.install': {
      status: 'installed',
      candidateId: 'c',
      candidateDirectory: '/plugins/c',
      plugin: { id: 'sample-clock', enabled: false, status: 'disabled' },
    },
  })
  const url = 'https://github.com/example/sample-clock.git'
  expect(await run(['plugin', 'install', url, '--ref', 'v1', '--build', 'pnpm'], f.io)).toBe(0)
  expect(f.sent('plugin.git.install')).toEqual([
    {
      repository: url,
      ref: 'v1',
      directory: '.',
      build: { kind: 'pnpm', script: 'build', outputDirectory: '.' },
    },
  ])
  expect(f.out()).toMatchObject({
    changed: true,
    id: 'sample-clock',
    status: 'disabled',
    running: false,
    waitingFor: 'person',
    message: expect.stringContaining('Settings → Plugins'),
  })
})

it('installs a directory and says when the plugin is running', async () => {
  const f = fixture({ 'plugin.install': { id: 'sample-clock', enabled: true, status: 'ready' } })
  expect(await run(['plugin', 'install', '/srv/plugins/sample-clock'], f.io)).toBe(0)
  expect(f.sent('plugin.install')).toEqual([{ directory: '/srv/plugins/sample-clock' }])
  expect(f.out()).toEqual({
    changed: true,
    id: 'sample-clock',
    enabled: true,
    status: 'ready',
    running: true,
    warnings: [],
  })
})

it('refuses Git options for a directory source before connecting', async () => {
  const f = fixture({})
  expect(await run(['plugin', 'install', './sample-clock', '--ref', 'main'], f.io)).toBe(2)
  expect(f.err().message).toContain('--ref applies only to a Git source')
  expect(f.requests).toEqual([])
})

it('lists declared commands with the command line that runs each', async () => {
  const f = fixture({ 'plugin.details': details })
  expect(await run(['plugin', 'commands', 'sample-clock'], f.io)).toBe(0)
  expect(f.out()).toEqual({
    pluginId: 'sample-clock',
    status: 'ready',
    commands: [
      {
        id: 'status',
        title: 'Status',
        target: 'plugin',
        usage: 'No params',
        run: 'opencove plugin run sample-clock status',
      },
      {
        id: 'focus',
        title: 'Focus',
        target: 'window',
        run: 'opencove plugin run sample-clock focus',
      },
    ],
  })
})

it('prints the most recent log lines', async () => {
  const f = fixture({ 'plugin.details': details })
  expect(await run(['plugin', 'logs', 'sample-clock', '--lines', '2'], f.io)).toBe(0)
  expect(f.out()).toEqual({ pluginId: 'sample-clock', status: 'ready', logs: ['line 4', 'line 5'] })
  expect(await run(['plugin', 'logs', 'sample-clock', '--lines', '0'], fixture({}).io)).toBe(2)
})

it('gets plugin details under the get spelling', async () => {
  const f = fixture({ 'plugin.details': details })
  expect(await run(['plugin', 'get', 'sample-clock'], f.io)).toBe(0)
  expect(f.sent('plugin.details')).toEqual([{ pluginId: 'sample-clock' }])
  expect(f.out()).toEqual(details)
})

it('lists and reads preferences with their declarations', async () => {
  const f = fixture({ 'plugin.details': details, 'plugin.preferences.get': { format: '12h' } })
  expect(await run(['plugin', 'prefs', 'list', 'sample-clock'], f.io)).toBe(0)
  expect(f.out().preferences.map((p: { id: string; value: unknown }) => [p.id, p.value])).toEqual([
    ['format', '12h'],
    ['interval', 10],
    ['sound', false],
  ])
  const g = fixture({ 'plugin.details': details, 'plugin.preferences.get': { format: '12h' } })
  expect(await run(['plugin', 'prefs', 'get', 'sample-clock', 'format'], g.io)).toBe(0)
  expect(g.out()).toEqual({ pluginId: 'sample-clock', key: 'format', type: 'string', value: '12h' })
})

it.each([
  ['interval', '30', 30],
  ['sound', 'true', true],
  ['format', '12h', '12h'],
])('sets preference %s from %j by its declared type', async (key, raw, value) => {
  const f = fixture({
    'plugin.details': details,
    'plugin.preferences.get': {},
    'plugin.preferences.set': (p: Record<string, unknown>) => ({ [String(p.key)]: p.value }),
  })
  expect(await run(['plugin', 'prefs', 'set', 'sample-clock', key, raw], f.io)).toBe(0)
  expect(f.sent('plugin.preferences.set')).toEqual([{ pluginId: 'sample-clock', key, value }])
  expect(f.out()).toEqual({ changed: true, pluginId: 'sample-clock', key, value, warnings: [] })
})

it('reports changed: false when the preference already has the value', async () => {
  const f = fixture({ 'plugin.details': details, 'plugin.preferences.get': { format: '12h' } })
  expect(await run(['plugin', 'prefs', 'set', 'sample-clock', 'format', '12h'], f.io)).toBe(0)
  expect(f.out()).toMatchObject({ changed: false })
  expect(f.sent('plugin.preferences.set')).toEqual([])
})

it.each([
  ['interval', 'soon', 'expects a number'],
  ['interval', '61', 'from 1 to 60'],
  ['sound', 'yes', 'true or false'],
  ['format', '13h', 'one of the allowed values'],
])('refuses %s=%s without writing', async (key, raw, message) => {
  const f = fixture({ 'plugin.details': details, 'plugin.preferences.get': {} })
  expect(await run(['plugin', 'prefs', 'set', 'sample-clock', key, raw], f.io)).toBe(2)
  expect(f.err().message).toContain(message)
  expect(f.sent('plugin.preferences.set')).toEqual([])
})

it('lists declared preferences for an unknown key', async () => {
  const f = fixture({ 'plugin.details': details })
  expect(await run(['plugin', 'prefs', 'get', 'sample-clock', 'colour'], f.io)).toBe(2)
  expect(f.err()).toMatchObject({
    message: expect.stringContaining('declares no preference "colour"'),
    candidates: [{ id: 'format' }, { id: 'interval' }, { id: 'sound' }],
    next: ['opencove plugin prefs list sample-clock'],
  })
})

it('lists the declared commands when run names an undeclared one', async () => {
  const f = fixture({
    'plugin.details': details,
    'plugin.command.run': new Error('Plugin command is not declared: stauts'),
  })
  expect(await run(['plugin', 'run', 'sample-clock', 'stauts'], f.io)).toBe(2)
  expect(f.err()).toMatchObject({
    message: expect.stringContaining('declares no command "stauts"'),
    candidates: [{ id: 'status' }, { id: 'focus' }],
    next: ['opencove plugin commands sample-clock'],
  })
})

it('opens a window beside a node in that node’s project and Space', async () => {
  const node = {
    id: '3f1c2a64-1d7b-4c43-9a51-0d6c1c2e4b10',
    projectId: 'project-1',
    spaceId: 'space-1',
    frame: { x: 100, y: 50, width: 400, height: 300 },
  }
  const f = fixture({
    'node.get': { node },
    'plugin.window.open': { nodeId: 'node-777', created: true },
  })
  expect(
    await run(
      ['plugin', 'open', 'sample-clock', '--near', '3f1c2a64-1d7b-4c43-9a51-0d6c1c2e4b10'],
      f.io,
    ),
  ).toBe(0)
  expect(f.sent('plugin.window.open')).toEqual([
    {
      pluginId: 'sample-clock',
      projectId: 'project-1',
      spaceId: 'space-1',
      anchor: { x: 524, y: 50 },
    },
  ])
})
