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
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerActivityHandlers } from '../../../src/app/main/controlSurface/handlers/activityHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { unknownOutcomeDetails } from '../../../src/shared/errors/unknownOutcome'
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

it('records no admitted dry run (it wrote nothing), and marks a refused one as a preview', () => {
  const record = (payload: unknown, result: { ok: boolean; error?: { code: string } }) =>
    grantActivityEntry({ auth: { grant }, operationId: 'space.archive', payload, result, now })
  expect(record({ spaceId: 'space-1', dryRun: true }, { ok: true })).toBeNull()
  expect(record({ spaceId: 'space-1', dryRun: true }, { ok: false })).toBeNull()
  expect(
    record(
      { spaceId: 'space-1', dryRun: true },
      { ok: false, error: { code: 'common.forbidden' } },
    ),
  ).toMatchObject({ operationId: 'space.archive', decision: 'denied', dryRun: true })
  expect(record({ spaceId: 'space-1', dryRun: false }, { ok: true })).not.toHaveProperty('dryRun')
  expect(record({ spaceId: 'space-1', dryRun: 'true' }, { ok: true })).not.toHaveProperty('dryRun')
  expect(record({ spaceId: 'space-1' }, { ok: true })).toMatchObject({ outcome: 'ok' })
})

it('names the Space a write created or changed, and says when a focus reached no window', () => {
  const record = (operationId: string, payload: unknown, value: unknown) =>
    grantActivityEntry({ auth: { grant }, operationId, payload, result: { ok: true, value }, now })
  expect(
    record(
      'space.createChild',
      { parentSpaceId: 'space-1' },
      { childSpace: { id: 'k', name: 'Kid' } },
    )?.target,
  ).toMatchObject({ parentSpaceId: 'space-1', name: 'Kid' })
  expect(record('canvas.focus', { spaceId: 'space-1' }, { delivered: false })).toMatchObject({
    outcome: 'not_delivered',
  })
  expect(record('canvas.focus', { spaceId: 'space-1' }, { delivered: true })).toMatchObject({
    outcome: 'ok',
  })
})

it('records a reload no window took as not delivered, and one a window reported failed as failed', () => {
  const reload = (value: Record<string, unknown>) =>
    grantActivityEntry({
      auth: { grant },
      operationId: 'agent.reload',
      payload: { nodeId: 'node-2' },
      result: { ok: true, value: { nodeId: 'node-2', projectId: 'project-1', ...value } },
      now,
    })?.outcome
  expect(reload({ accepted: false, completed: false, ok: false })).toBe('not_delivered')
  expect(reload({ accepted: true, completed: true, ok: false, message: 'spawn failed' })).toBe(
    'failed',
  )
  expect(reload({ accepted: true, completed: true, ok: true })).toBe('ok')
  // A window took it and its outcome did not arrive in time: the request itself went through.
  expect(reload({ accepted: true, completed: false, ok: false })).toBe('ok')
})

it.each([
  // The answer of the other Worker was lost: the terminal may run there.
  ['node.create', 'worker.unavailable', unknownOutcomeDetails('home_to_worker'), 'unknown'],
  ['node.create', 'worker.unavailable', undefined, 'failed'],
  ['session.kill', 'terminal.kill_failed', unknownOutcomeDetails('home_to_worker'), 'unknown'],
  ['session.kill', 'terminal.kill_failed', { sessionId: 'session-2' }, 'failed'],
  // Enter was pressed and no turn was seen to start.
  ['agent.prompt', 'agent.prompt_stalled', { submitDispatchAttempted: true }, 'unknown'],
  ['agent.prompt', 'agent.prompt_interrupted', { submitDispatchAttempted: false }, 'failed'],
])('records %s that ended with %s %j as %s', async (operationId, code, details, outcome) => {
  const log = new GrantActivityLog(await tempDir())
  const recorded = grantActivityEntry({
    auth: { grant },
    operationId,
    payload: { nodeId: 'node-2' },
    result: { ok: false, error: { code, details } },
    now,
  })
  expect(recorded).toMatchObject({ decision: 'allowed', outcome })
  await log.record(recorded!)
  expect((await log.list())[0]).toMatchObject({ operationId, outcome })
})

it('reads accepted, completed and ok as an outcome only in the result of a reload', () => {
  const recorded = grantActivityEntry({
    auth: { grant },
    operationId: 'node.delete',
    payload: { nodeId: 'node-2' },
    result: { ok: true, value: { accepted: false, completed: true, ok: false } },
    now,
  })
  expect(recorded?.outcome).toBe('ok')
})

it('keeps bulk node ids, capped in count and length', () => {
  const nodeIds = Array.from({ length: 60 }, (_, index) => `node-${index}`)
  const recorded = grantActivityEntry({
    auth: { grant },
    operationId: 'node.delete',
    payload: {
      nodeIds: [...nodeIds.slice(0, 2), 'x'.repeat(300), ...nodeIds.slice(2)],
    },
    result: { ok: true },
    now,
  })
  const ids = recorded?.target.nodeIds as string[]
  expect(ids).toHaveLength(50)
  expect(ids.slice(0, 2)).toEqual(['node-0', 'node-1'])
  expect(ids[2]).toHaveLength(128)
})

it('records the setting key but never its value, and plugin sources', () => {
  const set = grantActivityEntry({
    auth: { grant },
    operationId: 'settings.set',
    payload: { key: 'ui.theme', value: 'secret-value' },
    result: { ok: true },
    now,
  })
  expect(set?.target).toEqual({ key: 'ui.theme' })
  const batch = grantActivityEntry({
    auth: { grant },
    operationId: 'settings.set',
    payload: {
      changes: [
        { key: 'a.one', value: 'v1' },
        { key: 'a.two', value: 'v2' },
      ],
    },
    result: { ok: true },
    now,
  })
  expect(batch?.target).toEqual({ keys: ['a.one', 'a.two'] })
  expect(JSON.stringify([set, batch])).not.toMatch(/secret-value|v1|v2/)
  expect(
    grantActivityEntry({
      auth: { grant },
      operationId: 'plugin.install',
      payload: { directory: '/plugins/review' },
      result: { ok: true },
      now,
    })?.target,
  ).toEqual({ directory: '/plugins/review' })
  expect(
    grantActivityEntry({
      auth: { grant },
      operationId: 'plugin.git.install',
      payload: { repository: 'https://example.com/review.git' },
      result: { ok: true },
      now,
    })?.target,
  ).toEqual({ repository: 'https://example.com/review.git' })
})

it('records the names of what a canvas or project write touched, from its result', () => {
  const archived = grantActivityEntry({
    auth: { grant },
    operationId: 'space.archive',
    payload: { spaceId: 'space-1' },
    result: { ok: true, value: { name: 'Review', nodes: [{ id: 'n1', title: 'Progress' }] } },
    now,
  })
  expect(archived?.target).toEqual({ spaceId: 'space-1', name: 'Review', names: ['Progress'] })
  const removed = grantActivityEntry({
    auth: { grant },
    operationId: 'node.delete',
    payload: { nodeIds: ['n1'] },
    result: {
      ok: true,
      value: { results: [{ target: 'n1', ok: true, node: { id: 'n1', title: 'Notes' } }] },
    },
    now,
  })
  expect(removed?.target).toEqual({ nodeIds: ['n1'], names: ['Notes'] })
})

it('records a node title as it was when the call was made, never note text or prompts', async () => {
  const log = new GrantActivityLog(await tempDir(), {
    nodeTitles: async ids =>
      new Map(ids.filter(id => id !== 'gone').map(id => [id, `Title of ${id}`] as const)),
  })
  // A single-node write whose result does not name the node (it may no longer exist).
  const titles = await log.titlesBefore('node.update', { nodeId: 'n1', text: 'secret note' })
  const updated = grantActivityEntry({
    auth: { grant },
    operationId: 'node.update',
    payload: { nodeId: 'n1', text: 'secret note' },
    result: { ok: true, value: { changed: true } },
    now,
    titles,
  })
  expect(updated?.target).toEqual({ nodeId: 'n1', title: 'Title of n1' })
  expect(JSON.stringify(updated)).not.toContain('secret note')

  const bulk = await log.titlesBefore('node.delete', { nodeIds: ['n1', 'gone'] })
  expect(
    grantActivityEntry({
      auth: { grant },
      operationId: 'node.delete',
      payload: { nodeIds: ['n1', 'gone'] },
      result: { ok: false, error: { code: 'node.not_found' } },
      now,
      titles: bulk,
    })?.target,
  ).toEqual({ nodeIds: ['n1', 'gone'], names: ['Title of n1'] })

  // A created node is named by its result; reads are never looked up.
  expect(
    grantActivityEntry({
      auth: { grant },
      operationId: 'node.create',
      payload: { kind: 'agent', data: { prompt: 'secret prompt' } },
      result: { ok: true, value: { node: { id: 'n2', title: 'Review' } } },
      now,
    })?.target,
  ).toEqual({ title: 'Review' })
  expect(await log.titlesBefore('node.get', { nodeId: 'n1' })).toBeUndefined()
})

it('filters by time and by the caller project', async () => {
  const log = new GrantActivityLog(await tempDir())
  await log.record(entry('node.create', { at: '2026-01-01T00:00:00.000Z' }))
  await log.record(entry('node.update', { at: '2026-01-02T00:00:00.000Z', projectId: 'other' }))
  await log.record(entry('node.move', { at: '2026-01-03T00:00:00.000Z' }))
  expect((await log.list({ since: '2026-01-02T00:00:00.000Z' })).map(e => e.operationId)).toEqual([
    'node.move',
    'node.update',
  ])
  expect((await log.list({ projectId: 'project-1' })).map(e => e.operationId)).toEqual([
    'node.move',
    'node.create',
  ])
})

it('shows an agent terminal only its own project entries, and a person every entry', async () => {
  const log = new GrantActivityLog(await tempDir())
  await log.record(entry('node.create'))
  await log.record(entry('node.update', { projectId: 'other' }))
  const surface = createControlSurface()
  registerActivityHandlers(surface, log)
  const list = async (ctx: Partial<ControlSurfaceContext>, payload: unknown = {}) => {
    const result = await surface.invoke({ now: () => now, ...ctx } as ControlSurfaceContext, {
      kind: 'query',
      id: 'activity.list',
      payload,
    })
    return result.ok
      ? (result.value as { entries: GrantActivityEntry[] }).entries.map(e => e.operationId)
      : result.error
  }
  expect(await list({})).toEqual(['node.update', 'node.create'])
  const issued = new SessionGrantRegistry(() => true).issue({
    spaceId: 's',
    projectId: 'project-1',
    nodeId: 'node-123',
    sessionId: 'session-1',
  })
  expect(
    await list({
      requestAuth: {
        kind: 'session-grant',
        grant: issued.grant,
        control: { level: 'collaborator', setting: 'collaborator' },
      },
    }),
  ).toEqual(['node.create'])
  expect(await list({}, { since: '2026-01-02T00:00:00Z' })).toEqual([])
  expect(await list({}, { since: 'yesterday' })).toMatchObject({ code: 'common.invalid_input' })
})

it('records what a write changed: field names, with from and to for a title and a task status only', () => {
  const done = grantActivityEntry({
    auth: { grant },
    operationId: 'node.update',
    payload: { nodeId: 'task-1', kind: 'task', data: { status: 'done' } },
    result: {
      ok: true,
      value: {
        changed: true,
        node: { id: 'task-1', title: 'Fix login', data: { kind: 'task', status: 'done' } },
        previous: { data: { status: 'doing' } },
      },
    },
    now,
  })
  expect(done?.changes).toEqual([{ field: 'status', from: 'doing', to: 'done' }])
  const note = grantActivityEntry({
    auth: { grant },
    operationId: 'node.update',
    payload: { nodeId: 'note-1', kind: 'note', title: 'Weekly', data: { text: 'secret plan' } },
    result: {
      ok: true,
      value: {
        changed: true,
        node: {
          id: 'note-1',
          title: 'Weekly',
          frame: { x: 1, y: 2, width: 3, height: 4 },
          data: { kind: 'note', text: 'secret plan' },
        },
        previous: {
          title: 'Draft',
          titleWasAutomatic: true,
          frame: { x: 0, y: 0, width: 3, height: 4 },
          data: { text: 'old secret' },
        },
      },
    },
    now,
  })
  expect(note?.changes).toEqual([
    { field: 'title', from: 'Draft', to: 'Weekly' },
    { field: 'frame' },
    { field: 'text' },
  ])
  // The note's text never reaches the record.
  expect(JSON.stringify(note)).not.toMatch(/secret/)
  const claimed = grantActivityEntry({
    auth: { grant },
    operationId: 'task.claim',
    payload: { taskNodeId: 'task-1' },
    result: {
      ok: true,
      value: { changed: true, node: { id: 'task-1' }, status: { from: 'todo', to: 'doing' } },
    },
    now,
  })
  expect(claimed?.changes).toEqual([{ field: 'status', from: 'todo', to: 'doing' }])
  // A write that changed nothing, and a refusal, have no changes.
  const unchanged = grantActivityEntry({
    auth: { grant },
    operationId: 'node.update',
    payload: { nodeId: 'task-1' },
    result: { ok: true, value: { changed: false, node: { id: 'task-1' } } },
    now,
  })
  expect(unchanged).not.toHaveProperty('changes')
})

it('lists an old entry without changes next to a new one with them', async () => {
  const log = new GrantActivityLog(await tempDir())
  await log.record(entry('node.update'))
  await log.record(
    entry('node.update', { changes: [{ field: 'status', from: 'doing', to: 'done' }] }),
  )
  const listed = await log.list()
  expect(listed[0].changes).toEqual([{ field: 'status', from: 'doing', to: 'done' }])
  expect(listed[1]).not.toHaveProperty('changes')
})
