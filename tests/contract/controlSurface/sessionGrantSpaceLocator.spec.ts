// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { createWorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { RequestAuth } from '../../../src/app/main/controlSurface/http/requestAuth'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

/**
 * The own-project rule holds for every Space locator, whatever fields the payload carries: the
 * resolved Space's project is checked, and a grant's locator without a project looks in the
 * grant's own project first.
 */

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opencove-grant-locator-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

type Names = { own: string; other: string }

/** Two projects, `own` and `other`, each with one Space; paths and branches are chosen per test. */
async function setup(options: { names: Names; paths: Names; branches: Names }) {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState(options.paths.own, 'own', 'own-space') as unknown as {
    workspaces: Array<Record<string, unknown> & { spaces: Array<Record<string, unknown>> }>
  }
  const own = state.workspaces[0]
  own.spaces[0].name = options.names.own
  own.nodes = [{ id: 'caller', kind: 'agent', sessionId: 'caller-session', title: 'Caller' }]
  state.workspaces.push({
    ...structuredClone(own),
    id: 'other',
    path: options.paths.other,
    worktreesRoot: options.paths.other,
    nodes: [],
    spaces: [
      {
        ...own.spaces[0],
        id: 'other-space',
        name: options.names.other,
        directoryPath: options.paths.other,
      },
    ],
    activeSpaceId: 'other-space',
  })
  await store.writeAppState(state)
  const topology = createWorkerTopologyStore({ userDataPath: root })
  const surface = createControlSurface()
  surface.register('gitWorktree.listWorktrees', {
    kind: 'query',
    validate: payload => payload as { repoPath: string },
    handle: async (_ctx, payload) => ({
      worktrees: [
        {
          path: payload.repoPath,
          head: null,
          branch:
            payload.repoPath === options.paths.own ? options.branches.own : options.branches.other,
        },
      ],
    }),
  })
  registerNodeControlHandlers(surface, { topology, getPersistenceStore: async () => store })
  const grant = new SessionGrantRegistry(() => true).issue({
    projectId: 'own',
    spaceId: 'own-space',
    nodeId: 'caller',
    sessionId: 'caller-session',
  }).grant
  const auth = (level: 'collaborator' | 'operator' | 'person'): RequestAuth | undefined =>
    level === 'person'
      ? undefined
      : {
          kind: 'session-grant',
          grant,
          control: { level, setting: level, hostsAgent: true },
        }
  const invokes = vi.spyOn(surface, 'invoke')
  const call = (level: 'collaborator' | 'operator' | 'person', id: string, payload: unknown) =>
    surface.invoke(
      { now: () => new Date(), requestAuth: auth(level) },
      { kind: 'command', id, payload },
    )
  return { store, surface, call, invokes }
}

async function nodesByProject(store: PersistenceStore) {
  const state = (await store.readAppState()) as NodeControlAppState
  return Object.fromEntries(state.workspaces.map(w => [w.id, w.nodes.map(n => n.id)]))
}

const LOCATORS = {
  spaceName: (name: string) => ({ kind: 'spaceName', name }),
  workerPath: (path: string) => ({ kind: 'workerPath', worker: 'local', path }),
  workerBranch: (branch: string) => ({ kind: 'workerBranch', worker: 'local', branch }),
} as const
type LocatorKind = keyof typeof LOCATORS

/** A locator for the given value of its kind (a name, a path or a branch). */
function locatorFor(kind: LocatorKind, value: string) {
  return LOCATORS[kind](value)
}

describe.each(Object.keys(LOCATORS) as LocatorKind[])('node.create by %s', kind => {
  const distinct = () => ({
    names: { own: 'Main', other: 'Review' },
    paths: { own: join(root, 'own'), other: join(root, 'other') },
    branches: { own: 'main', other: 'review' },
  })
  const shared = () => ({
    names: { own: 'Main', other: 'Main' },
    paths: { own: join(root, 'shared'), other: join(root, 'shared') },
    branches: { own: 'main', other: 'main' },
  })
  const otherValue = (o: ReturnType<typeof distinct>) =>
    kind === 'spaceName' ? o.names.other : kind === 'workerPath' ? o.paths.other : o.branches.other

  it.each(['note', 'terminal', 'agent'])(
    'refuses a Collaborator grant whose %s would land in another project; nothing is created or spawned',
    async nodeKind => {
      const options = distinct()
      const { store, call, invokes } = await setup(options)
      const before = await store.readAppStateRevision()
      const result = await call('collaborator', 'node.create', {
        kind: nodeKind,
        space: locatorFor(kind, otherValue(options)),
        ...(nodeKind === 'agent' ? { data: { prompt: 'Review the notes' } } : {}),
      })
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'common.forbidden',
          details: { reason: 'project_mismatch', operationId: 'node.create' },
        },
      })
      expect(await store.readAppStateRevision()).toBe(before)
      expect(await nodesByProject(store)).toEqual({ own: ['caller'], other: [] })
      expect(
        invokes.mock.calls.every(([, request]) =>
          ['node.create', 'gitWorktree.listWorktrees'].includes(request.id),
        ),
      ).toBe(true)
    },
  )

  it('answers space.not_found to a Collaborator grant when no project has the Space', async () => {
    const options = distinct()
    const { call } = await setup(options)
    const missing =
      kind === 'spaceName' ? 'Nowhere' : kind === 'workerPath' ? join(root, 'nowhere') : 'nowhere'
    expect(
      await call('collaborator', 'node.create', { kind: 'note', space: locatorFor(kind, missing) }),
    ).toMatchObject({ ok: false, error: { code: 'space.not_found' } })
  })

  it.each(['collaborator', 'operator'] as const)(
    'chooses the own project for a %s grant when both projects match',
    async level => {
      const options = shared()
      const { store, call } = await setup(options)
      const value =
        kind === 'spaceName' ? 'Main' : kind === 'workerPath' ? options.paths.own : 'main'
      const result = await call(level, 'node.create', {
        kind: 'note',
        space: locatorFor(kind, value),
      })
      expect(result, JSON.stringify(result)).toMatchObject({
        ok: true,
        value: { projectId: 'own', spaceId: 'own-space' },
      })
      expect((await nodesByProject(store)).other).toEqual([])
    },
  )

  it('still answers space.ambiguous to a person when both projects match', async () => {
    const options = shared()
    const { call } = await setup(options)
    const value = kind === 'spaceName' ? 'Main' : kind === 'workerPath' ? options.paths.own : 'main'
    expect(
      await call('person', 'node.create', { kind: 'note', space: locatorFor(kind, value) }),
    ).toMatchObject({ ok: false, error: { code: 'space.ambiguous' } })
  })

  it('falls back to every project for an Operator grant', async () => {
    const options = distinct()
    const { store, call } = await setup(options)
    const result = await call('operator', 'node.create', {
      kind: 'note',
      space: locatorFor(kind, otherValue(options)),
    })
    expect(result, JSON.stringify(result)).toMatchObject({
      ok: true,
      value: { projectId: 'other', spaceId: 'other-space' },
    })
    expect((await nodesByProject(store)).other).toHaveLength(1)
  })

  it('checks a locator that names the other project, as before', async () => {
    const options = distinct()
    const { call } = await setup(options)
    expect(
      await call('collaborator', 'node.create', {
        kind: 'note',
        space: { ...locatorFor(kind, otherValue(options)), projectId: 'other' },
      }),
    ).toMatchObject({ ok: false, error: { details: { reason: 'project_mismatch' } } })
  })
})

describe('canvas.focus by a Space locator', () => {
  const options = () => ({
    names: { own: 'Main', other: 'Review' },
    paths: { own: join(root, 'own'), other: join(root, 'other') },
    branches: { own: 'main', other: 'review' },
  })

  it('refuses a Collaborator grant a Space in another project', async () => {
    const { call } = await setup(options())
    expect(
      await call('collaborator', 'canvas.focus', {
        target: { kind: 'space', locator: { kind: 'spaceName', name: 'Review' } },
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'project_mismatch' } },
    })
  })

  it('focuses the own project first and lets an Operator grant reach another', async () => {
    const shared = { ...options(), names: { own: 'Main', other: 'Main' } }
    const { call } = await setup(shared)
    expect(
      await call('collaborator', 'canvas.focus', {
        target: { kind: 'space', locator: { kind: 'spaceName', name: 'Main' } },
      }),
    ).toMatchObject({ ok: true, value: { projectId: 'own', target: { spaceId: 'own-space' } } })
    const distinct = await setup(options())
    expect(
      await distinct.call('operator', 'canvas.focus', {
        target: { kind: 'space', locator: { kind: 'spaceName', name: 'Review' } },
      }),
    ).toMatchObject({ ok: true, value: { projectId: 'other' } })
  })
})
