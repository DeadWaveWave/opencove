// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { installGrantTargetGuard } from '../../../src/app/main/controlSurface/grantTargetGuard'
import { OPERATION_CLASSES } from '../../../src/app/main/controlSurface/http/operationClasses'
import { grantControlMatters } from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { grantWriteTargets } from '../../../src/app/main/controlSurface/http/sessionGrantTargets'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import type { SchemaOperation } from '../../../src/shared/contracts/controlSurface/operations/defineOperation'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { GRANT_TARGET_REFUSAL_REASONS } from '../../../src/shared/errors/grantTargetRefusal'

const WRITE_CLASSES = new Set(['canvas', 'runtime', 'coordinate'])
const writeOperations = Object.entries(OPERATION_CLASSES)
  .filter(([, operationClass]) => WRITE_CLASSES.has(operationClass))
  .map(([id]) => id)
  .sort()

function node(id: string, kind: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    kind,
    title: id,
    sessionId: kind === 'agent' || kind === 'terminal' ? `${id}-session` : null,
    position: { x: 0, y: 0 },
    width: 100,
    height: 100,
    labelColorOverride: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: null,
    scrollback: null,
    ...extra,
  }
}

function project(prefix: 'own' | 'foreign') {
  const p = prefix === 'own' ? 'o' : 'f'
  const nodes = ['agent', 'terminal', 'note', 'task', 'website'].map(kind =>
    node(`${p}-${kind}`, kind),
  )
  return {
    id: prefix,
    name: prefix,
    path: `/${prefix}`,
    worktreesRoot: `/${prefix}`,
    nodes,
    spaces: [
      {
        id: `${p}-space`,
        name: `${prefix} space`,
        directoryPath: `/${prefix}`,
        targetMountId: null,
        labelColor: null,
        nodeIds: nodes.map(candidate => candidate.id),
        rect: null,
      },
    ],
  }
}

const state = {
  formatVersion: 1,
  activeWorkspaceId: 'own',
  settings: {},
  workspaces: [project('own'), project('foreign')],
} as unknown as NodeControlAppState

/** One payload per targeting operation, naming the foreign project's things (`f-…`). */
const FOREIGN: Record<string, Record<string, unknown>> = {
  'agent.history.clear': { nodeId: 'f-agent' },
  'agent.prompt': { nodeId: 'f-agent', text: 'Review the notes' },
  'agent.reload': { nodeId: 'f-agent' },
  'canvas.arrange': { projectId: 'foreign' },
  'canvas.focus': { target: { kind: 'node', nodeId: 'f-note' } },
  'filesystem.copyEntryInMount': {
    mountId: 'f-mount',
    sourceUri: 'file:///review/a.md',
    targetUri: 'file:///review/b.md',
  },
  'filesystem.createDirectoryInMount': { mountId: 'f-mount', uri: 'file:///review/docs' },
  'filesystem.deleteEntryInMount': { mountId: 'f-mount', uri: 'file:///review/a.md' },
  'filesystem.moveEntryInMount': {
    mountId: 'f-mount',
    sourceUri: 'file:///review/a.md',
    targetUri: 'file:///review/b.md',
  },
  'filesystem.renameEntryInMount': {
    mountId: 'f-mount',
    sourceUri: 'file:///review/a.md',
    targetUri: 'file:///review/b.md',
  },
  'filesystem.writeFileTextInMount': {
    mountId: 'f-mount',
    uri: 'file:///review/a.md',
    content: 'Review',
  },
  'gitWorktree.createInMount': {
    mountId: 'f-mount',
    worktreesRootUri: 'file:///review/worktrees',
    branchMode: { kind: 'new', name: 'review', startPoint: 'main' },
  },
  'gitWorktree.removeInMount': {
    mountId: 'f-mount',
    worktreeUri: 'file:///review/worktrees/review',
  },
  'gitWorktree.renameBranchInMount': {
    mountId: 'f-mount',
    worktreeUri: 'file:///review/worktrees/review',
    currentName: 'review',
    nextName: 'progress',
  },
  'node.convert': { nodeId: 'f-note', to: 'task' },
  'node.create': { kind: 'note', projectId: 'foreign' },
  'node.delete': { nodeIds: ['f-note'] },
  'node.move': { nodeIds: ['f-note'], to: { kind: 'root' } },
  'node.update': { kind: 'note', nodeId: 'f-note', title: 'Review' },
  'note.append': { nodeId: 'f-note', text: 'More' },
  'note.create': { spaceId: 'f-space', text: 'Review' },
  'session.kill': { sessionId: 'f-agent-session' },
  'session.stopNode': { nodeId: 'f-terminal', sessionId: 'f-terminal-session' },
  'space.archive': { spaceId: 'f-space' },
  'space.create': { projectId: 'foreign', name: 'Review' },
  'space.createChild': { parentSpaceId: 'f-space', name: 'Review' },
  'space.move': { spaceId: 'f-space', by: { dx: 10, dy: 10 } },
  'space.update': { spaceId: 'f-space', name: 'Review' },
  'task.claim': { taskNodeId: 'f-task' },
  'task.release': { taskNodeId: 'f-task', status: 'todo' },
  'terminal.send': { nodeId: 'f-terminal', data: 'ls' },
  'website.control': { nodeId: 'f-website', action: 'reload' },
  'website.navigate': { nodeId: 'f-website', url: 'https://example.com/' },
  'worktree.archive': { spaceId: 'f-space' },
  'worktree.create': { spaceId: 'f-space' },
}

/** The same payload naming the grant's own project's things. */
function own(payload: unknown): unknown {
  return JSON.parse(
    JSON.stringify(payload).replaceAll('"f-', '"o-').replaceAll('"foreign"', '"own"'),
  )
}

/** Operations with no project target, each with the reason the table states. */
const NO_PROJECT_TARGET = writeOperations.filter(id => {
  const targets = grantWriteTargets(id)
  return targets !== null && 'none' in targets
})

/** Each project's mount (a remote mount is listed by `mount.list`, a read). */
const MOUNT_PROJECTS: Record<string, string> = { 'o-mount': 'own', 'f-mount': 'foreign' }

function setup() {
  const surface = createControlSurface()
  installGrantTargetGuard(surface, async () => ({
    readAppState: async () => structuredClone(state),
    resolveMountProject: async (mountId: string) => MOUNT_PROJECTS[mountId] ?? null,
    nodeLineage: { readMany: async () => new Map() },
    // Every session has ended, so only the project rule decides here (a session the runtime
    // cannot show ended counts as live for the creation-tree rule: sessionGrantEndSession.spec).
    observeTerminalRun: () => ({ session: { status: 'exited', exitCode: 0 }, command: null }),
  }))
  for (const id of writeOperations) {
    const operation = getControlSurfaceOperation(id)
    if (operation?.contract === 'schema') {
      registerOperation(surface, operation as SchemaOperation<string, 'command', never, unknown>, {
        handle: async () => 'reached',
        defaultErrorCode: 'common.unexpected',
      })
    }
  }
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'own', spaceId: 'o-space', nodeId: 'o-agent', sessionId: 'o-agent-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  return (id: string, payload: unknown, level: 'collaborator' | 'operator' | 'personShell') =>
    surface.invoke(
      {
        ...base,
        requestAuth: {
          kind: 'session-grant',
          grant,
          control:
            level === 'personShell'
              ? { level: 'collaborator', setting: null, hostsAgent: false, personShell: true }
              : { level, setting: level, hostsAgent: true },
        },
      },
      { kind: getControlSurfaceOperation(id)?.kind ?? 'command', id, payload },
    )
}

it('lists every canvas, runtime and coordinate operation in the project-target table', () => {
  expect(writeOperations.length).toBeGreaterThan(0)
  for (const id of writeOperations) {
    expect(grantWriteTargets(id), id).not.toBeNull()
    // The level is resolved for every such request, so the rule can widen at Operator.
    expect(grantControlMatters(id), id).toBe(true)
  }
  expect(Object.keys(FOREIGN).sort()).toEqual(
    writeOperations.filter(id => !NO_PROJECT_TARGET.includes(id)),
  )
})

it('says why each operation without a project target has none', () => {
  expect(
    NO_PROJECT_TARGET.every(
      id =>
        id.startsWith('filesystem.') ||
        id.startsWith('gitWorktree.') ||
        [
          'plugin.view.close',
          'plugin.view.setTitle',
          'pty.spawn',
          'pty.spawnInMount',
          'session.launchAgent',
          'session.launchAgentInMount',
          'session.spawnTerminal',
        ].includes(id),
    ),
  ).toBe(true)
  for (const id of NO_PROJECT_TARGET) {
    const targets = grantWriteTargets(id) as { none: string }
    expect(targets.none.trim(), id).not.toBe('')
  }
})

describe.each(Object.keys(FOREIGN))('%s', id => {
  it('is refused at Collaborator for a target in another project, before its handler runs', async () => {
    const result = await setup()(id, FOREIGN[id], 'collaborator')
    expect(result.ok, JSON.stringify(result)).toBe(false)
    const error = (result as { error: { code: string; details: Record<string, unknown> } }).error
    expect(error.code).toBe('common.forbidden')
    expect(error.details).toMatchObject({ reason: 'project_mismatch', operationId: id })
    expect(GRANT_TARGET_REFUSAL_REASONS).toContain(error.details.reason)
    expect(String(error.details.message)).toMatch(new RegExp(`^${id.replace('.', '\\.')} `))
    expect(String(error.details.message)).toContain('Operator agent control level')
    expect(String(error.details.message)).toMatch(/\. Nothing was changed\.$/)
  })

  it("is refused for the person's shell too, without offering the Operator level", async () => {
    expect(await setup()(id, FOREIGN[id], 'personShell')).toMatchObject({
      ok: false,
      error: {
        code: 'common.forbidden',
        details: {
          reason: 'project_mismatch',
          message: `${id} targets another project; a terminal changes only its own project. A person can do this in OpenCove, or run the command from a terminal in that project. Nothing was changed.`,
        },
      },
    })
  })

  it('reaches its handler at Operator for the same target', async () => {
    expect(await setup()(id, FOREIGN[id], 'operator')).toMatchObject({ ok: true, value: 'reached' })
  })

  it('reaches its handler at Collaborator for a target in its own project', async () => {
    expect(await setup()(id, own(FOREIGN[id]), 'collaborator')).toMatchObject({
      ok: true,
      value: 'reached',
    })
  })
})

it('refuses space.create in its own project beside an anchor in another project', async () => {
  for (const near of [
    { kind: 'space', spaceId: 'f-space' },
    { kind: 'node', nodeId: 'f-note' },
  ]) {
    const payload = { projectId: 'own', name: 'Triage', near }
    expect(
      await setup()('space.create', payload, 'collaborator'),
      JSON.stringify(near),
    ).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'project_mismatch' } },
    })
    const ownNear =
      near.kind === 'space'
        ? { kind: 'space', spaceId: 'o-space' }
        : { kind: 'node', nodeId: 'o-note' }
    expect(
      await setup()('space.create', { ...payload, near: ownNear }, 'collaborator'),
    ).toMatchObject({ ok: true, value: 'reached' })
  }
})

it('says what a person can do, not Operator, when it is unknown whether the caller hosts an agent', async () => {
  const surface = createControlSurface()
  installGrantTargetGuard(surface, async () => ({
    readAppState: async () => structuredClone(state),
    nodeLineage: { readMany: async () => new Map() },
    observeTerminalRun: () => ({ session: { status: 'absent', exitCode: null }, command: null }),
  }))
  registerOperation(
    surface,
    getControlSurfaceOperation('note.append') as SchemaOperation<string, 'command', never, unknown>,
    { handle: async () => 'reached', defaultErrorCode: 'common.unexpected' },
  )
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'own', spaceId: 'o-space', nodeId: 'o-agent', sessionId: 'o-agent-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  const result = await surface.invoke(
    {
      ...createControlSurfaceHttpServerContext({
        enableWebShell: false,
        ptyProtocolVersion: 1,
        replayWindowMaxBytes: 10,
      }),
      requestAuth: {
        kind: 'session-grant',
        grant,
        control: { level: 'collaborator', setting: 'collaborator' },
      },
    },
    { kind: 'command', id: 'note.append', payload: FOREIGN['note.append'] },
  )
  expect(result).toMatchObject({
    ok: false,
    error: { details: { reason: 'project_mismatch', retryable: false } },
  })
  const message = String(
    (result as { error: { details: { message: string } } }).error.details.message,
  )
  expect(message).not.toContain('Operator')
  expect(message).toContain('A person can do this in OpenCove')
  expect(message).toMatch(/Nothing was changed\.$/)
})

it('answers persistence.unavailable when app state is missing, instead of passing', async () => {
  const surface = createControlSurface()
  installGrantTargetGuard(surface, async () => ({
    readAppState: async () => null,
    nodeLineage: { readMany: async () => new Map() },
    observeTerminalRun: () => ({ session: { status: 'absent', exitCode: null }, command: null }),
  }))
  let reached = false
  registerOperation(
    surface,
    getControlSurfaceOperation('note.append') as SchemaOperation<string, 'command', never, unknown>,
    {
      handle: async () => {
        reached = true
        return 'reached'
      },
      defaultErrorCode: 'common.unexpected',
    },
  )
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'own', spaceId: 'o-space', nodeId: 'o-agent', sessionId: 'o-agent-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  expect(
    await surface.invoke(
      {
        ...createControlSurfaceHttpServerContext({
          enableWebShell: false,
          ptyProtocolVersion: 1,
          replayWindowMaxBytes: 10,
        }),
        requestAuth: {
          kind: 'session-grant',
          grant,
          control: { level: 'collaborator', setting: 'collaborator', hostsAgent: true },
        },
      },
      { kind: 'command', id: 'note.append', payload: FOREIGN['note.append'] },
    ),
  ).toMatchObject({ ok: false, error: { code: 'persistence.unavailable' } })
  expect(reached).toBe(false)
})

describe('a mount write below the Operator level', () => {
  const write = (mountId: string) => ({ mountId, uri: 'file:///review/a.md', content: 'Review' })

  it('passes a mount the Worker does not know to its handler, which answers it as for anyone', async () => {
    expect(
      await setup()('filesystem.writeFileTextInMount', write('nowhere-mount'), 'collaborator'),
    ).toMatchObject({ ok: true, value: 'reached' })
  })

  it('is refused when the mount cannot be resolved to a project', async () => {
    const surface = createControlSurface()
    installGrantTargetGuard(surface, async () => ({
      readAppState: async () => structuredClone(state),
      nodeLineage: { readMany: async () => new Map() },
    }))
    registerOperation(
      surface,
      getControlSurfaceOperation('filesystem.writeFileTextInMount') as SchemaOperation<
        string,
        'command',
        never,
        unknown
      >,
      { handle: async () => 'reached', defaultErrorCode: 'common.unexpected' },
    )
    const { grant } = new SessionGrantRegistry(() => true).issue(
      { projectId: 'own', spaceId: 'o-space', nodeId: 'o-agent', sessionId: 'o-agent-session' },
      new Date('2026-12-01T00:00:00.000Z'),
    )
    expect(
      await surface.invoke(
        {
          ...createControlSurfaceHttpServerContext({
            enableWebShell: false,
            ptyProtocolVersion: 1,
            replayWindowMaxBytes: 10,
          }),
          requestAuth: {
            kind: 'session-grant',
            grant,
            control: { level: 'collaborator', setting: 'collaborator', hostsAgent: true },
          },
        },
        { kind: 'command', id: 'filesystem.writeFileTextInMount', payload: write('o-mount') },
      ),
    ).toMatchObject({ ok: false, error: { details: { reason: 'project_mismatch' } } })
  })
})

it.each(['agent.prompt', 'session.kill'])(
  '%s by a node id that no saved agent or terminal window owns is refused below Operator',
  async id => {
    const payload =
      id === 'agent.prompt' ? { nodeId: 'node-123', text: 'Review' } : { nodeId: 'node-123' }
    // The same reasons as an unowned session id: a kill is an end-session refusal.
    const reason = id === 'session.kill' ? 'not_created_by_caller' : 'project_mismatch'
    expect(await setup()(id, payload, 'collaborator')).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason, operationId: id } },
    })
    expect(await setup()(id, payload, 'operator')).toMatchObject({ ok: true, value: 'reached' })
  },
)
