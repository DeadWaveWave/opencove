// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { CONTROL_SURFACE_PROTOCOL_VERSION } from '../../../src/shared/contracts/controlSurface'
import type { CliIo } from '../../../src/app/cli/core/io'

type Failure = { failure: { reason: string; details?: Record<string, unknown> } }
const fail = (reason: string, details?: Record<string, unknown>): Failure => ({
  failure: { reason, details },
})
const clock = {
  id: 'sample-clock',
  displayName: 'Sample Clock',
  version: '1.2.0',
  description: 'A long description that only plugin get prints',
  enabled: false,
  status: 'disabled',
  commands: [{ id: 'status' }, { id: 'focus' }],
  preferences: [{ id: 'format' }],
}

function fixture(replies: Record<string, unknown>) {
  let out = ''
  let err = ''
  const ids: string[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    ids.push(body.id)
    if (body.id === 'system.capabilities') {
      const value = { protocolVersion: CONTROL_SURFACE_PROTOCOL_VERSION }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    const reply = replies[body.id]
    if (reply && typeof reply === 'object' && 'failure' in reply) {
      const { reason, details } = (reply as Failure).failure
      const error = {
        code: 'plugin.operation_failed',
        params: { reason },
        debugMessage: reason,
        ...(details ? { details } : {}),
      }
      return new Response(JSON.stringify({ ok: false, error }))
    }
    return new Response(JSON.stringify({ ok: true, value: reply ?? null }))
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
  return { io, ids, out: () => JSON.parse(out), raw: () => out, err: () => JSON.parse(err).error }
}

it('leads an install result with what changed and who the plugin waits for, without the manifest', async () => {
  const f = fixture({ 'plugin.install': { ...clock, changed: true } })
  expect(await run(['plugin', 'install', '/srv/plugins/sample-clock'], f.io)).toBe(0)
  const result = f.out()
  expect(Object.keys(result).slice(0, 2)).toEqual(['changed', 'id'])
  expect(result).toEqual({
    changed: true,
    id: 'sample-clock',
    version: '1.2.0',
    enabled: false,
    status: 'disabled',
    running: false,
    waitingFor: 'person',
    message: expect.stringContaining(
      'only a person can enable it, in OpenCove under Settings → Plugins',
    ),
    warnings: [],
  })
})

it('reports a repeated install of the same source as unchanged', async () => {
  const f = fixture({ 'plugin.install': { ...clock, changed: false } })
  expect(await run(['plugin', 'install', '/srv/plugins/sample-clock'], f.io)).toBe(0)
  expect(f.out()).toMatchObject({ changed: false, id: 'sample-clock', waitingFor: 'person' })
})

it('passes the reload next command through when the source changed', async () => {
  const f = fixture({
    'plugin.install': fail('Plugin sample-clock is already installed. Nothing was changed.', {
      reason: 'plugin_already_installed',
      pluginId: 'sample-clock',
      next: ['opencove plugin reload sample-clock'],
    }),
  })
  expect(await run(['plugin', 'install', '/srv/plugins/sample-clock'], f.io)).toBe(1)
  expect(f.err()).toMatchObject({
    code: 'plugin.operation_failed',
    next: ['opencove plugin reload sample-clock'],
  })
  expect(f.ids).not.toContain('plugin.list')
})

it('reports disable as changed: false when the plugin is already disabled', async () => {
  const f = fixture({ 'plugin.setEnabled': { ...clock, changed: false } })
  expect(await run(['plugin', 'disable', 'sample-clock'], f.io)).toBe(0)
  expect(f.out()).toMatchObject({ changed: false, id: 'sample-clock', enabled: false })
  expect(f.out()).not.toHaveProperty('commands')
})

it('lists one short row per plugin', async () => {
  const f = fixture({ 'plugin.list': { plugins: [clock] } })
  expect(await run(['plugin', 'list'], f.io)).toBe(0)
  expect(f.out().plugins).toEqual([
    {
      id: 'sample-clock',
      name: 'Sample Clock',
      version: '1.2.0',
      enabled: false,
      status: 'disabled',
      commands: 2,
    },
  ])
  const table = fixture({ 'plugin.list': { plugins: [clock] } })
  expect(await run(['plugin', 'list', '-o', 'table'], table.io)).toBe(0)
  expect(table.raw()).toContain('Sample Clock')
  expect(table.raw()).not.toContain('long description')
})

it.each([
  [['run', 'sample-clock', 'status'], 'plugin.command.run'],
  [['open', 'sample-clock'], 'plugin.window.open'],
])('says a disabled plugin waits for a person: plugin %j', async (args, operation) => {
  const f = fixture({
    [operation]: fail('Plugin is disabled.'),
    'plugin.list': { plugins: [clock] },
  })
  expect(await run(['plugin', ...args], f.io)).toBe(1)
  expect(f.err()).toMatchObject({
    code: 'plugin.operation_failed',
    message:
      'Plugin sample-clock is disabled; a person enables it in OpenCove under Settings → Plugins. Nothing was changed.',
    details: { reason: 'plugin_disabled', pluginId: 'sample-clock', requires: 'person' },
  })
})

it('points a failed plugin at its logs', async () => {
  const failed = { ...clock, enabled: true, status: 'failed', error: 'Backend exited' }
  const f = fixture({
    'plugin.command.run': fail('Backend exited'),
    'plugin.list': { plugins: [failed] },
  })
  expect(await run(['plugin', 'run', 'sample-clock', 'status'], f.io)).toBe(1)
  expect(f.err()).toMatchObject({
    message: expect.stringContaining('enabled but not running (Backend exited)'),
    next: ['opencove plugin logs sample-clock'],
    details: { reason: 'plugin_failed', pluginId: 'sample-clock' },
  })
})

it.each([
  [['uninstall', 'sample-clok'], 'plugin.uninstall'],
  [['logs', 'sample-clok'], 'plugin.details'],
  [['run', 'sample-clok', 'status'], 'plugin.command.run'],
])('refuses a missing plugin with candidates: plugin %j', async (args, operation) => {
  const f = fixture({
    [operation]: fail('Plugin is not installed: sample-clok'),
    'plugin.list': { plugins: [clock, { ...clock, id: 'weather' }] },
  })
  expect(await run(['plugin', ...args], f.io)).toBe(1)
  expect(f.err()).toMatchObject({
    code: 'plugin.not_found',
    message: 'Plugin sample-clok is not installed. Nothing was changed.',
    next: ['opencove plugin list'],
    candidates: [expect.objectContaining({ id: 'sample-clock' })],
  })
})

it('reports an uninstall with what changed', async () => {
  const f = fixture({ 'plugin.uninstall': { ok: true } })
  expect(await run(['plugin', 'uninstall', 'sample-clock'], f.io)).toBe(0)
  expect(f.out()).toEqual({ changed: true, id: 'sample-clock', warnings: [] })
})
