import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { createRuntimeDeps } from '../../../src/app/main/controlSurface/handlers/nodeControlRuntime'
import { fixture } from './nodeControlNear.helpers'

// Where `opencove node create` starts a window outside every Space: the default location, and the
// project's own folder only when the project has no location (`resolveLaunchLocation`).

function surface() {
  const controlSurface = createControlSurface()
  const launches: Array<{ id: string; payload: unknown }> = []
  for (const id of ['session.launchAgent', 'session.launchAgentInMount', 'pty.spawn']) {
    controlSurface.register(id, {
      kind: 'command',
      defaultErrorCode: 'common.unexpected',
      validate: (payload: unknown) => payload,
      handle: async (_ctx: unknown, payload: unknown) => {
        launches.push({ id, payload })
        return {
          sessionId: 'session-1',
          provider: 'codex',
          resumeSessionId: null,
          effectiveModel: null,
          startedAt: '2026-10-12T00:00:00Z',
          profileId: null,
          runtimeKind: 'posix',
        }
      },
    })
  }
  return {
    launches,
    runtime: createRuntimeDeps(
      controlSurface,
      { now: () => new Date(), capabilities: {} } as ControlSurfaceContext,
      undefined,
    ),
  }
}

function onRootCanvas(workspacePath = '/repo') {
  const { launches, runtime } = surface()
  const { locatorDeps, run, runtime: fake, state } = fixture()
  state().workspaces[0].path = workspacePath
  Object.assign(fake, { launchAgent: runtime.launchAgent, spawnTerminal: runtime.spawnTerminal })
  return {
    launches,
    locatorDeps,
    create: (kind: 'agent' | 'terminal') =>
      run({
        kind,
        near: undefined,
        projectId: 'project',
        data: kind === 'agent' ? { provider: 'codex', prompt: 'Inspect' } : {},
      }),
    created: () => state().workspaces[0].nodes.at(-1)!,
  }
}

const worker = {
  mountId: 'worker',
  projectId: 'project',
  name: 'Worker',
  sortOrder: 0,
  endpointId: 'worker-1',
  targetId: 'worker-1',
  rootPath: '/srv/project',
  rootUri: 'file:///srv/project',
  createdAt: '',
  updatedAt: '',
}

describe('node create on the root canvas', () => {
  it('starts an agent in the own folder of a project without locations', async () => {
    const { create, created, launches, locatorDeps } = onRootCanvas()
    locatorDeps.listMounts = async () => []
    await create('agent')
    expect(launches).toMatchObject([
      { id: 'session.launchAgent', payload: { cwd: '/repo', prompt: 'Inspect' } },
    ])
    expect(launches[0].payload).not.toHaveProperty('spaceId')
    expect(created()).toMatchObject({
      agent: { executionDirectory: '/repo' },
      workerBinding: { endpointId: 'local', mountId: null },
    })
  })

  it('starts a terminal there too', async () => {
    const { create, launches, locatorDeps } = onRootCanvas()
    locatorDeps.listMounts = async () => []
    await create('terminal')
    expect(launches).toMatchObject([{ id: 'pty.spawn', payload: { cwd: '/repo' } }])
  })

  it('starts nothing in a project that has neither a folder nor a location', async () => {
    const { create, launches, locatorDeps } = onRootCanvas('/data/projects/project')
    locatorDeps.listMounts = async () => []
    await expect(create('agent')).rejects.toMatchObject({
      debugMessage: 'Project has no default mount.',
    })
    expect(launches).toEqual([])
  })

  it('never falls back to the own folder when the default location is not reachable', async () => {
    const { create, launches, locatorDeps } = onRootCanvas()
    const local = await locatorDeps.listMounts('project')
    locatorDeps.listMounts = vi.fn(async () => [worker, ...local])
    await expect(create('agent')).rejects.toMatchObject({ code: 'worker.unavailable' })
    expect(launches).toEqual([])
  })
})
