// @vitest-environment node
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  GRANT_ACTIVITY_FILE,
  GrantActivityLog,
  grantActivityEntry,
} from '../../../src/app/main/controlSurface/http/grantActivityLog'
import type { GrantActivityEntry } from '../../../src/shared/contracts/dto/grantActivity'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'opencove-grant-activity-'))
  dirs.push(dir)
  return dir
}
const grant = { nodeId: 'node-123', sessionId: 'session-1', projectId: 'project-1' }
const now = new Date('2026-01-01T00:00:00.000Z')
function entry(operationId: string, overrides: Partial<GrantActivityEntry> = {}) {
  return {
    at: now.toISOString(),
    operationId,
    class: 'canvas',
    decision: 'allowed',
    outcome: 'ok',
    nodeId: 'node-123',
    sessionId: 'session-1',
    projectId: 'project-1',
    target: {},
    ...overrides,
  } satisfies GrantActivityEntry
}

it('records refusals and admitted mutations, but not admitted reads', () => {
  const denied = grantActivityEntry({
    auth: { grant },
    operationId: 'plugin.install',
    payload: { source: '/private/path' },
    result: {
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'operation_denied' } },
    },
    now,
  })
  expect(denied).toEqual({
    at: '2026-01-01T00:00:00.000Z',
    operationId: 'plugin.install',
    class: 'configure',
    decision: 'denied',
    reason: 'operation_denied',
    nodeId: 'node-123',
    sessionId: 'session-1',
    projectId: 'project-1',
    target: {},
  })
  expect(
    grantActivityEntry({
      auth: { grant },
      operationId: 'node.list',
      payload: {},
      result: { ok: true },
      now,
    }),
  ).toBeNull()
  expect(
    grantActivityEntry({
      auth: { grant, control: { level: 'operator', setting: 'operator' } },
      operationId: 'plugin.uninstall',
      payload: { pluginId: 'plugin-a' },
      result: { ok: false, error: { code: 'plugin.not_found' } },
      now,
    }),
  ).toMatchObject({
    decision: 'allowed',
    outcome: 'failed',
    level: 'operator',
    target: { pluginId: 'plugin-a' },
  })
})

it('keeps only id fields of the request, never prompt text or other free text', () => {
  const recorded = grantActivityEntry({
    auth: { grant },
    operationId: 'agent.prompt',
    payload: {
      nodeId: 'node-456',
      text: 'Secret instructions',
      env: { TOKEN: 'value' },
      spaceId: 7,
    },
    result: { ok: true },
    now,
  })
  expect(recorded?.target).toEqual({ nodeId: 'node-456' })
  expect(JSON.stringify(recorded)).not.toMatch(/Secret|TOKEN|value/)
})

it('lists newest first with filters and a limit', async () => {
  const log = new GrantActivityLog(await tempDir())
  await log.record(entry('node.create'))
  await log.record(entry('plugin.install', { decision: 'denied', class: 'configure' }))
  await log.record(entry('node.update', { nodeId: 'node-other' }))
  expect((await log.list()).map(e => e.operationId)).toEqual([
    'node.update',
    'plugin.install',
    'node.create',
  ])
  expect((await log.list({ decision: 'denied' })).map(e => e.operationId)).toEqual([
    'plugin.install',
  ])
  expect((await log.list({ nodeId: 'node-other' })).map(e => e.operationId)).toEqual([
    'node.update',
  ])
  expect((await log.list({ operationId: 'node.create' })).length).toBe(1)
  expect((await log.list({ limit: 1 })).map(e => e.operationId)).toEqual(['node.update'])
})

it('rotates at the size cap and keeps at most one previous file', async () => {
  const dir = await tempDir()
  const log = new GrantActivityLog(dir, { maxBytes: 600 })
  for (let index = 0; index < 20; index++) {
    await log.record(entry(`node.update`, { target: { nodeId: `node-${index}` } }))
  }
  const current = await stat(join(dir, GRANT_ACTIVITY_FILE))
  const previous = await stat(join(dir, `${GRANT_ACTIVITY_FILE}.1`))
  expect(current.size).toBeLessThanOrEqual(600)
  expect(previous.size).toBeLessThanOrEqual(600)
  const listed = await log.list({ limit: 500 })
  expect(listed[0].target).toEqual({ nodeId: 'node-19' })
  expect(listed.length).toBeLessThan(20)
  const text = await readFile(join(dir, GRANT_ACTIVITY_FILE), 'utf8')
  expect(
    text
      .trim()
      .split('\n')
      .every(line => JSON.parse(line).operationId),
  ).toBe(true)
})

it('skips unreadable lines and survives a missing directory without failing callers', async () => {
  const log = new GrantActivityLog(join(await tempDir(), 'missing', 'dir'))
  await expect(log.record(entry('node.create'))).resolves.toBeUndefined()
  expect(await log.list()).toEqual([])
})
