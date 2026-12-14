// @vitest-environment node
import { expect, it, vi } from 'vitest'
import * as z from 'zod'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerProjectHandlers } from '../../../src/app/main/controlSurface/handlers/projectHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import {
  projectRemoveOperation,
  projectRenameOperation,
} from '../../../src/shared/contracts/controlSurface/operations/domains/project'
import { createInMemoryPersistenceStore } from './controlSurfaceHttpServer.sessionStreaming.testUtils'

function node(id: string, kind: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    sessionId: null,
    title: id,
    position: { x: 0, y: 0 },
    width: 320,
    height: 240,
    kind,
    labelColorOverride: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: kind === 'note' ? { text: '' } : null,
    scrollback: null,
    ...overrides,
  }
}

function workspace(id: string, name: string, nodes: ReturnType<typeof node>[]) {
  return {
    id,
    name,
    path: `/work/${id}`,
    worktreesRoot: '',
    pullRequestBaseBranchOptions: [],
    environmentVariables: {},
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
    spaces: [
      {
        id: `${id}-space`,
        name: 'Main',
        directoryPath: `/work/${id}`,
        targetMountId: null,
        labelColor: null,
        nodeIds: nodes.map(candidate => candidate.id),
        rect: { x: 0, y: 0, width: 2000, height: 2000 },
      },
    ],
    activeSpaceId: `${id}-space`,
    nodes,
  }
}

async function setup(options: { failKill?: boolean; settings?: Record<string, unknown> } = {}) {
  const store = createInMemoryPersistenceStore()
  const written = await store.writeAppState({
    formatVersion: 1,
    activeWorkspaceId: 'alpha',
    workspaces: [
      workspace('alpha', 'Alpha', [
        node('alpha-shell', 'terminal', { sessionId: 'session-shell', status: 'running' }),
        node('alpha-note', 'note'),
      ]),
      workspace('beta', 'Beta', [node('beta-note', 'note')]),
    ],
    settings: options.settings ?? {},
  })
  expect(written.ok).toBe(true)
  const killed: string[] = []
  const surface = createControlSurface()
  registerProjectHandlers(surface, async () => store, {
    topology: {
      listMounts: async ({ projectId }) => ({
        projectId,
        mounts: [
          {
            mountId: `${projectId}-mount`,
            projectId,
            name: 'Local',
            sortOrder: 0,
            endpointId: 'local',
            targetId: 't',
            rootPath: `/work/${projectId}`,
            rootUri: `file:///work/${projectId}`,
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
    },
    killSession: async sessionId => {
      killed.push(sessionId)
      if (options.failKill) {
        throw new Error('refused')
      }
    },
  })
  const invoke = (
    id: string,
    payload: unknown,
    grant?: { projectId: string; nodeId: string | null; sessionId: string },
  ) =>
    surface.invoke(
      {
        now: () => new Date(),
        ...(grant
          ? {
              requestAuth: {
                kind: 'session-grant',
                grant: new SessionGrantRegistry(() => true).issue({ spaceId: 's', ...grant }).grant,
                // project.remove is class configure: only an operator grant reaches the handler,
                // so the self-scope refusal is exercised at that level.
                control: { level: 'operator', setting: 'operator' },
              },
            }
          : {}),
      } as ControlSurfaceContext,
      { kind: 'command', id, payload },
    )
  const projects = async () =>
    ((await store.readAppState()) as { workspaces: { id: string; name: string }[] }).workspaces
  return { store, killed, invoke, projects }
}

it('exports strict wire schemas and trims in normalize', () => {
  for (const [operation, keys] of [
    [projectRenameOperation, ['projectId', 'name']],
    [projectRemoveOperation, ['projectId', 'dryRun', 'includingSelf']],
  ] as const) {
    const schema = z.toJSONSchema(operation.input, { io: 'input', unrepresentable: 'throw' })
    expect(Object.keys(schema.properties ?? {})).toEqual(keys)
    expect(schema.additionalProperties).toBe(false)
  }
  expect(projectRenameOperation.normalize({ projectId: ' p ', name: ' New ' })).toEqual({
    projectId: 'p',
    name: 'New',
  })
  expect(() => projectRenameOperation.normalize({ projectId: 'p', name: '  ' })).toThrow()
})

it('lists projects without the placeholder active project, which no window owns', async () => {
  const { store } = await setup()
  const surface = createControlSurface()
  registerProjectHandlers(surface, async () => store)
  const listed = await surface.invoke({ now: () => new Date() } as ControlSurfaceContext, {
    kind: 'query',
    id: 'project.list',
    payload: null,
  })
  expect(listed.ok).toBe(true)
  expect(listed.ok && listed.value).not.toHaveProperty('activeProjectId')
  expect(listed.ok && (listed.value as { projects: { id: string }[] }).projects).toMatchObject([
    { id: 'alpha' },
    { id: 'beta' },
  ])
})

it('renames with one write, reports a same name as unchanged and rejects blank or unknown', async () => {
  const { invoke, store, projects } = await setup()
  const before = await store.readAppStateRevision()
  const renamed = await invoke('project.rename', { projectId: 'beta', name: '  Review  ' })
  expect(renamed).toMatchObject({
    ok: true,
    value: { changed: true, id: 'beta', name: 'Review', previousName: 'Beta', warnings: [] },
  })
  expect(await store.readAppStateRevision()).toBe(before + 1)
  expect((await projects()).map(item => item.name)).toEqual(['Alpha', 'Review'])

  const same = await invoke('project.rename', { projectId: 'beta', name: 'Review' })
  expect(same).toMatchObject({ ok: true, value: { changed: false, revision: before + 1 } })
  expect(await store.readAppStateRevision()).toBe(before + 1)

  expect(await invoke('project.rename', { projectId: 'beta', name: ' ' })).toMatchObject({
    ok: false,
    error: { code: 'common.invalid_input' },
  })
  expect(await invoke('project.rename', { projectId: 'nope', name: 'X' })).toMatchObject({
    ok: false,
    error: { code: 'project.not_found' },
  })
  expect(await store.readAppStateRevision()).toBe(before + 1)
})

it('dry run reports the scope and writes nothing', async () => {
  const { invoke, store, killed, projects } = await setup()
  const before = await store.readAppStateRevision()
  const result = await invoke('project.remove', { projectId: 'alpha', dryRun: true })
  // A preview reports what WOULD change: the removal would change the document.
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      dryRun: true,
      revision: before,
      id: 'alpha',
      name: 'Alpha',
      scope: {
        spaces: 1,
        nodes: { total: 2, byKind: { terminal: 1, note: 1 } },
        sessions: [{ nodeId: 'alpha-shell', sessionId: 'session-shell', status: 'running' }],
        mounts: [{ mountId: 'alpha-mount', rootPath: '/work/alpha', endpointId: 'local' }],
        containsCaller: false,
      },
    },
  })
  expect(killed).toEqual([])
  expect(await store.readAppStateRevision()).toBe(before)
  expect((await projects()).map(item => item.id)).toEqual(['alpha', 'beta'])
})

it('removes the project, moves the active project, drops its settings and stops its sessions', async () => {
  const { invoke, store, killed, projects } = await setup({
    settings: {
      taskPromptTemplatesByWorkspaceId: { alpha: { a: 1 }, beta: { b: 1 } },
      projectRolesByWorkspaceId: { alpha: [] },
      keep: 1,
    },
  })
  const before = await store.readAppStateRevision()
  const result = await invoke('project.remove', { projectId: 'alpha' })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      dryRun: false,
      revision: before + 1,
      activeProjectId: 'beta',
      runtimeCleanup: { attempted: true, ok: true, failed: [] },
      warnings: [],
    },
  })
  expect(killed).toEqual(['session-shell'])
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
  const state = (await store.readAppState()) as { activeWorkspaceId: string; settings: unknown }
  expect(state.activeWorkspaceId).toBe('beta')
  expect(state.settings).toEqual({
    taskPromptTemplatesByWorkspaceId: { beta: { b: 1 } },
    projectRolesByWorkspaceId: {},
    keep: 1,
  })
  expect(await invoke('project.remove', { projectId: 'alpha' })).toMatchObject({
    ok: false,
    error: { code: 'project.not_found' },
  })
})

it('removes the last project too, as the GUI does', async () => {
  const { invoke, projects } = await setup()
  expect((await invoke('project.remove', { projectId: 'alpha' })).ok).toBe(true)
  expect(await invoke('project.remove', { projectId: 'beta' })).toMatchObject({
    ok: true,
    value: { activeProjectId: null },
  })
  expect(await projects()).toEqual([])
})

it('keeps a removal committed and reports a session that refuses to stop', async () => {
  const { invoke, projects } = await setup({ failKill: true })
  const result = await invoke('project.remove', { projectId: 'alpha' })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      runtimeCleanup: { attempted: true, ok: false, failed: ['session-shell'] },
      warnings: ['runtime_stop_failed'],
    },
  })
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
})

it.each([
  ['its node', { projectId: 'other', nodeId: 'alpha-note', sessionId: 'x' }],
  ['its session', { projectId: 'other', nodeId: null, sessionId: 'session-shell' }],
  ['its project', { projectId: 'alpha', nodeId: null, sessionId: 'x' }],
])('refuses to remove the project of the caller (%s) unless includingSelf', async (_, grant) => {
  const { invoke, store, killed, projects } = await setup()
  const before = await store.readAppStateRevision()
  for (const payload of [{ projectId: 'alpha' }, { projectId: 'alpha', dryRun: true }]) {
    expect(await invoke('project.remove', payload, grant)).toMatchObject({
      ok: false,
      error: { code: 'common.invalid_input', details: { reason: 'including_self_required' } },
    })
  }
  expect(killed).toEqual([])
  expect(await store.readAppStateRevision()).toBe(before)

  const dry = await invoke(
    'project.remove',
    { projectId: 'alpha', dryRun: true, includingSelf: true },
    grant,
  )
  expect(dry).toMatchObject({ ok: true, value: { scope: { containsCaller: true } } })
  expect(
    (await invoke('project.remove', { projectId: 'alpha', includingSelf: true }, grant)).ok,
  ).toBe(true)
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
})

it('lets a caller outside the project remove it', async () => {
  const { invoke, projects } = await setup()
  const grant = { projectId: 'beta', nodeId: 'beta-note', sessionId: 'x' }
  expect((await invoke('project.remove', { projectId: 'alpha' }, grant)).ok).toBe(true)
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
})

it('replans when a concurrent write wins the revision race', async () => {
  const { invoke, store, projects } = await setup()
  const realWrite = store.writeAppState
  const spy = vi.fn(realWrite)
  let raced = false
  store.writeAppState = async (state, options) => {
    if (!raced) {
      raced = true
      const current = (await store.readAppState()) as { workspaces: { name: string }[] }
      await realWrite({
        ...current,
        workspaces: current.workspaces.map(item => ({ ...item, name: `${item.name}!` })),
      })
    }
    return spy(state, options)
  }
  expect((await invoke('project.remove', { projectId: 'alpha' })).ok).toBe(true)
  expect((await projects()).map(item => item.name)).toEqual(['Beta!'])
})

it('reports a managed session as kept and never fails after the removal committed', async () => {
  const { invoke, store, killed, projects } = await setup()
  const realWrite = store.writeAppState
  let committed = false
  store.writeAppState = async (state, options) => {
    const result = await realWrite(state, options)
    committed ||= result.ok
    return result
  }
  // Ownership is read in the plan; a read after the commit fails like an unavailable database.
  Object.assign(store, {
    observeManagedClaudeNode: (nodeId: string) => {
      if (committed) {
        throw new Error('persistence.unavailable')
      }
      return { binding: nodeId === 'alpha-shell' ? { nodeId } : null }
    },
  })
  const dry = await invoke('project.remove', { projectId: 'alpha', dryRun: true })
  expect(dry).toMatchObject({
    ok: true,
    value: {
      changed: true,
      scope: { sessions: [{ nodeId: 'alpha-shell', sessionId: 'session-shell', kept: true }] },
    },
  })
  const result = await invoke('project.remove', { projectId: 'alpha' })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      dryRun: false,
      scope: { sessions: [{ nodeId: 'alpha-shell', sessionId: 'session-shell', kept: true }] },
      runtimeCleanup: { attempted: false, ok: true, failed: [] },
      warnings: [],
    },
  })
  expect(killed).toEqual([])
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
})

it('reads ownership only before the commit, so a failing read after it cannot fail the removal', async () => {
  const { invoke, store, projects } = await setup()
  const realWrite = store.writeAppState
  let committed = false
  store.writeAppState = async (state, options) => {
    const result = await realWrite(state, options)
    committed ||= result.ok
    return result
  }
  Object.assign(store, {
    observeManagedClaudeNode: () => {
      if (committed) {
        throw new Error('persistence.unavailable')
      }
      return { binding: null }
    },
  })
  const result = await invoke('project.remove', { projectId: 'alpha' })
  expect(result).toMatchObject({
    ok: true,
    value: { changed: true, runtimeCleanup: { ok: true }, warnings: [] },
  })
  expect((await projects()).map(item => item.id)).toEqual(['beta'])
})
