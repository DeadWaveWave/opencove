// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { primaryTarget } from '../../../src/app/cli/core/positionalTarget'
import type { Command } from '../../../src/app/cli/core/command'
import { ACCESS_LEVEL_RULES } from '../../../src/app/cli/core/identity'
import { identityFixture, who, project, space, node } from './cliIdentity.helpers'

it.each([true, false])('shows safe whoami fields inside=%s', async inside => {
  const f = identityFixture(inside)
  f.values['system.whoami'] = { ...(f.values['system.whoami'] as object), token: 'do-not-print' }
  expect(await run(['whoami'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual(
    inside
      ? {
          caller: 'session-grant',
          scope: 'interact',
          projectId: who.projectId,
          spaceId: who.spaceId,
          nodeId: who.nodeId,
          sessionId: who.sessionId,
        }
      : {
          caller: 'bearer',
          scope: 'admin',
          projectId: null,
          spaceId: null,
          nodeId: null,
          sessionId: null,
          access: {
            level: null,
            allows: ACCESS_LEVEL_RULES.person,
            guide: 'opencove skill access',
          },
        },
  )
  expect(f.requests).toMatchObject([{ id: 'system.whoami', payload: {} }])
  expect(f.out()).not.toContain('do-not-print')
})

for (const [kind, args, id, name, operation, key] of [
  ['node', ['node', 'get'], node.id, node.title, 'node.get', 'nodeId'],
  ['space', ['space', 'get'], space.id, space.name, 'space.get', 'spaceId'],
  ['project', ['mount', 'list'], project.id, project.name, 'mount.list', 'projectId'],
] as const) {
  it.each(['@self', id, name, id.slice(0, 8)])(`resolves ${kind} selector %s`, async selector => {
    const f = identityFixture()
    expect(await run([...args, `--${kind}`, selector], f.io), JSON.stringify(f.requests)).toBe(0)
    expect(f.requests.at(-1)).toMatchObject({ id: operation, payload: { [key]: id } })
    expect(
      f.requests.filter(
        request =>
          request.id === `${kind}.list` &&
          request.payload?.kind !== 'task' &&
          !request.payload?.spawnedByNodeId,
      ).length,
    ).toBeLessThanOrEqual(1)
  })
  it.each(['missing', id.slice(0, 5), name.toUpperCase()])(
    `reports ${kind} not found: %s`,
    async selector => {
      const f = identityFixture()
      const rejected =
        kind === 'node'
          ? ['node', 'delete']
          : kind === 'space'
            ? ['worktree', 'archive']
            : [...args]
      expect(await run([...rejected, `--${kind}`, selector], f.io)).toBe(1)
      expect(f.error()).toMatchObject({
        code: `${kind}.not_found`,
        message: expect.stringMatching(
          new RegExp(
            `^No ${kind === 'space' ? 'Space' : kind} .*${kind === 'project' ? '' : 'Nothing was changed\\.$'}`,
          ),
        ),
      })
      expect(f.error().next.at(-1)).toBe(
        kind === 'project' ? 'opencove project list' : 'opencove tree',
      )
      const mutation =
        kind === 'node' ? 'node.delete' : kind === 'space' ? 'worktree.archive' : operation
      expect(f.requests.some(request => request.id === mutation)).toBe(false)
    },
  )
  it(`caps ${kind} ambiguity candidates at ten`, async () => {
    const f = identityFixture()
    f.values[`${kind}.list`] = {
      [`${kind === 'space' ? 'spaces' : kind + 's'}`]: Array.from({ length: 12 }, (_, i) => ({
        id: `abcdef-${i}`,
        kind,
        title: 'Same',
        name: 'Same',
        spaceId: 's',
      })),
    }
    const rejected =
      kind === 'node' ? ['node', 'delete'] : kind === 'space' ? ['worktree', 'archive'] : [...args]
    expect(await run([...rejected, `--${kind}`, 'abcdef'], f.io)).toBe(6)
    expect(f.error()).toMatchObject({ code: 'cli.ambiguous', hint: expect.stringContaining('ID') })
    expect(f.error().details).toBeUndefined()
    expect(f.error().candidates).toHaveLength(10)
    expect(f.error().candidates[0]).toEqual({
      id: 'abcdef-0',
      ...(kind === 'node' ? { kind, title: 'Same' } : { name: 'Same' }),
    })
    expect(f.error().next).toEqual(
      [0, 1, 2].map(i => ['opencove', ...rejected, `--${kind}`, `abcdef-${i}`].join(' ')),
    )
    const mutation =
      kind === 'node' ? 'node.delete' : kind === 'space' ? 'worktree.archive' : operation
    expect(f.requests.some(request => request.id === mutation)).toBe(false)
  })
  it(`rejects ${kind} @self for a desktop token`, async () => {
    const f = identityFixture(false)
    expect(await run([...args, `--${kind}`, '@self'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({
      message: expect.stringContaining('only works inside an OpenCove terminal'),
      hint: expect.stringContaining('OPENCOVE_NODE_ID'),
    })
    const mutation =
      kind === 'node' ? 'node.delete' : kind === 'space' ? 'worktree.archive' : operation
    expect(f.requests.some(request => request.id === mutation)).toBe(false)
  })
  it(`falls back to whoami for token-only ${kind} @self`, async () => {
    const f = identityFixture()
    f.io.env = { OPENCOVE_CONTROL_URL: 'http://fixture', OPENCOVE_CONTROL_TOKEN: 'secret' }
    expect(await run([...args, `--${kind}`, '@self'], f.io)).toBe(0)
    expect(f.requests.filter(r => r.id === 'system.whoami')).toHaveLength(1)
    expect(f.requests.at(-1)).toMatchObject({ id: operation, payload: { [key]: id } })
  })
  it(`prefers exact ${kind} ID, then exact name, over prefix`, async () => {
    const f = identityFixture()
    const listKey = kind === 'space' ? 'spaces' : `${kind}s`
    f.values[`${kind}.list`] = {
      [listKey]: [
        { id: 'abcdef', title: 'Other', name: 'Other' },
        { id: 'chosen', title: 'abcdef', name: 'abcdef' },
        { id: 'abcdef-other', title: 'Other', name: 'Other' },
      ],
    }
    expect(await run([...args, `--${kind}`, 'abcdef'], f.io)).toBe(0)
    expect(f.requests.at(-1)?.payload[key]).toBe('abcdef')
    const g = identityFixture()
    g.values[`${kind}.list`] = {
      [listKey]: [
        { id: 'chosen', title: 'abcdef', name: 'abcdef' },
        { id: 'abcdef-other', title: 'Other', name: 'Other' },
      ],
    }
    expect(await run([...args, `--${kind}`, 'abcdef'], g.io)).toBe(0)
    expect(g.requests.at(-1)?.payload[key]).toBe('chosen')
  })
}

it.each(['node', 'space', 'project'])('accepts short exact %s IDs and names', async kind => {
  const f = identityFixture()
  const listKey = kind === 'space' ? 'spaces' : `${kind}s`
  f.values[`${kind}.list`] = { [listKey]: [{ id: 'abc', name: 'xyz', title: 'xyz' }] }
  const args =
    kind === 'node' ? ['node', 'get'] : kind === 'space' ? ['space', 'get'] : ['mount', 'list']
  expect(await run([...args, `--${kind}`, 'xyz'], f.io)).toBe(0)
  expect(Object.values(f.requests.at(-1)!.payload)).toContain('abc')
})

it.each([true, false])('applies defaults only inside OpenCove: %s', async inside => {
  const f = identityFixture(inside)
  expect(await run(['space', 'get'], f.io)).toBe(inside ? 0 : 2)
  if (inside) {
    expect(f.requests.at(-1)).toMatchObject({ payload: { spaceId: space.id } })
  }
  const g = identityFixture(inside)
  expect(await run(['mount', 'list'], g.io)).toBe(inside ? 0 : 2)
  const n = identityFixture(inside)
  expect(await run(['node', 'delete'], n.io)).toBe(2)
  expect(n.fetch).not.toHaveBeenCalled()
})

it('uses the session project for names and an explicit project overrides it', async () => {
  const f = identityFixture()
  expect(await run(['node', 'get', '--node', 'Shell'], f.io)).toBe(0)
  expect(f.requests[0]).toMatchObject({ id: 'node.list', payload: { projectId: project.id } })
  const g = identityFixture()
  g.values['project.list'] = { projects: [{ ...project, id: 'other', name: 'Other' }] }
  expect(await run(['node', 'get', '--node', 'Shell', '--project', 'Other'], g.io)).toBe(0)
  expect(g.requests.find(r => r.id === 'node.list')?.payload).toEqual({ projectId: 'other' })
})

it('keeps explicit locators rather than adding a default space', async () => {
  const f = identityFixture()
  expect(await run(['node', 'list', '--space-name', 'Main'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'node.list')?.payload.space).toEqual({
    kind: 'spaceName',
    name: 'Main',
    projectId: project.id,
  })
})

it('adds selector metadata to every target option, including plugin targets', () => {
  for (const command of commands) {
    for (const [key, spec] of Object.entries(command.options ?? {})) {
      if (['node', 'space', 'project'].includes(key)) {
        expect(spec.selector).toBe(key)
      }
    }
  }
})

it('rejects @self outside OpenCove without trying profile discovery', async () => {
  const f = identityFixture(false)
  f.io.env = {}
  expect(await run(['node', 'get', '--node', '@self'], f.io)).toBe(2)
  expect(f.error().hint).toContain('OPENCOVE_PROJECT_ID')
  expect(f.fetch).not.toHaveBeenCalled()
  expect(f.io.readTextFile).not.toHaveBeenCalled()
})

it('does not treat identity variables alone as permission to use @self', async () => {
  const f = identityFixture(false)
  f.io.env.OPENCOVE_NODE_ID = node.id
  expect(await run(['node', 'get', '--node', '@self'], f.io)).toBe(2)
})

it('uses one whoami fallback for multiple missing environment identities', async () => {
  const f = identityFixture()
  delete f.io.env.OPENCOVE_PROJECT_ID
  delete f.io.env.OPENCOVE_SPACE_ID
  delete f.io.env.OPENCOVE_NODE_ID
  expect(await run(['node', 'create', 'note'], f.io)).toBe(0)
  expect(f.requests.filter(request => request.id === 'system.whoami')).toHaveLength(1)
  expect(f.requests.at(-1)).toMatchObject({
    payload: { space: { kind: 'spaceId', spaceId: space.id } },
  })
})

it.each(['node', 'space'])(
  'reads an exact %s UUID across projects without an active-project list',
  async kind => {
    const f = identityFixture(false)
    const uuid = '00000000-0000-4000-8000-000000000000'
    f.values[`${kind}.get`] = { [kind]: { id: uuid }, projectId: 'another-project' }
    f.values[`${kind}.list`] = { [kind === 'space' ? 'spaces' : 'nodes']: [] }
    expect(await run([kind, 'get', `--${kind}`, uuid], f.io)).toBe(0)
    expect(f.requests.some(request => request.id === `${kind}.list`)).toBe(false)
  },
)

it('lets a bare word name the target on every verb that has one', () => {
  for (const command of commands) {
    const options = Object.entries(command.options ?? {})
      .filter(([, spec]) => spec.selector)
      .map(([key]) => key)
    if (
      !command.positionals?.length &&
      (options.includes('node') || options.includes(command.path[0]))
    ) {
      expect(primaryTarget(command), command.path.join(' ')).toBeDefined()
    }
  }
  expect(
    ['agent stop', 'terminal stop'].map(path =>
      primaryTarget(commands.find(command => command.path.join(' ') === path)!),
    ),
  ).toEqual(['node', 'node'])
})

it('reads several bare words as repeated --node where several targets are allowed', async () => {
  const bare = identityFixture()
  const option = identityFixture()
  for (const f of [bare, option]) {
    f.values['node.get'] = { node: { ...node, kind: 'agent', sessionId: 's' } }
    f.values['node.list'] = {
      nodes: [
        { ...node, kind: 'agent', title: 'Lead' },
        { ...node, id: 'node-654321', kind: 'agent', title: 'Helper' },
      ],
    }
  }
  expect(await run(['agent', 'stop', 'Lead', 'Helper', '--dry-run'], bare.io)).toBe(0)
  expect(
    await run(['agent', 'stop', '--node', 'Lead', '--node', 'Helper', '--dry-run'], option.io),
  ).toBe(0)
  expect(bare.requests).toEqual(option.requests)
  expect(bare.requests.at(-1)).toMatchObject({
    id: 'node.delete',
    payload: { nodeIds: [node.id, 'node-654321'], dryRun: true },
  })
})

type Spelling = 'option' | 'bare'
const targets = commands.flatMap(command =>
  Object.entries(command.options ?? {})
    .filter(([, spec]) => spec.selector)
    .flatMap(([flag, spec]) =>
      ['self', 'id', 'name', 'prefix'].flatMap(form =>
        // A bare word names the target option itself ("agent stop Lead" = --node Lead).
        (flag === primaryTarget(command)
          ? (['option', 'bare'] as const)
          : (['option'] as const)
        ).map((spelling: Spelling) => ({ command, flag, kind: spec.selector!, form, spelling })),
      ),
    ),
)

/** The fixture and argv (without the target itself) that make one target case runnable. */
function prepared(command: Command, flag: string, kind: string, form: string) {
  const f = identityFixture()
  if (command.path.join(' ') === 'agent stop') {
    f.values['node.get'] = { node: { ...node, kind: 'agent', sessionId: 's' } }
    f.values['node.delete'] = { runtimeCleanup: { attempted: true, ok: true } }
  }
  if (command.path.join(' ') === 'task run') {
    f.values['node.get'] = {
      node: { ...node, kind: 'task', data: { kind: 'task', requirement: 'Review' } },
    }
  }
  if (command.path.join(' ') === 'agent get') {
    f.values['node.get'] = { node: { ...node, kind: 'agent' } }
  }
  if (command.path.join(' ') === 'node update') {
    // node update names notes with --kind, which it asserts against the node.
    f.values['node.get'] = { node: { ...node, kind: 'note' } }
    f.values['node.list'] = { nodes: [{ ...node, kind: 'note' }] }
  }
  if (command.path[0] === 'terminal') {
    // Terminal commands require the run state a current Worker reports for terminal nodes; an
    // ended run keeps wait and stop from polling, a running one is what send types into.
    const running = command.path[1] === 'send'
    const terminal = {
      state: running ? 'running' : 'exited',
      sessionId: 'session',
      exitCode: running ? null : 0,
      startedAt: '2026-01-01T10:00:00.000Z',
      endedAt: running ? null : '2026-01-01T10:00:04.000Z',
      command: null,
    }
    f.values['node.get'] = { node: { ...node, terminal } }
    f.values['node.list'] = { nodes: [{ ...node, terminal }] }
    f.values['node.create'] = {
      node: { ...node, terminal, frame: { x: 0, y: 0, width: 220, height: 260 } },
    }
    f.values['terminal.send'] = { nodeId: node.id, sessionId: 'session' }
    f.values['session.presentationSnapshot'] = {
      sessionId: 'session',
      cols: 80,
      rows: 5,
      bufferKind: 'normal',
      serializedScreen: '$ npm test\r\n',
    }
  }
  // A selector that takes one node kind resolves names among that kind only.
  const listedKind = command.options?.[flag]?.nodeKinds?.[0]
  if (listedKind && form !== 'self') {
    const listed = f.values['node.list'] as { nodes: Record<string, unknown>[] }
    f.values['node.list'] = { nodes: listed.nodes.map(item => ({ ...item, kind: listedKind })) }
  }
  f.values['agent.list'] = { epoch: 'e', seq: 1, agents: [] }
  f.values['agent.finalMessage'] = {
    sessionId: 's',
    message: 'Done',
    source: 'hook',
    truncated: false,
  }
  f.values['agent.get'] = {
    nodeId: node.id,
    sessionId: 's',
    provider: 'claude-code',
    state: 'idle',
    blockedReason: null,
    turn: null,
    lastTransitionAt: 1,
    source: 'claude_hook',
    quality: 'authoritative',
    turnOutcome: null,
  }
  const target = {
    node: { id: node.id, name: node.title },
    space: { id: space.id, name: space.name },
    project: { id: project.id, name: project.name },
  }[kind]
  const value =
    form === 'self'
      ? '@self'
      : form === 'id'
        ? target.id
        : form === 'name'
          ? target.name
          : target.id.slice(0, 8)
  const args = [...command.path, ...(command.positionals ?? []).map(() => 'sample')]
  if (command.path.join(' ') === 'events') {
    args.push('--count', '1')
  }
  if (command.path.join(' ') === 'agent wait') {
    args.push('--until', 'idle')
  }
  const name = command.path.join(' ')
  if (name === 'node delete' && flag !== 'node') {
    // --node is optional there (the filter form is the alternative), so name a target;
    // --spawned-by is itself a filter and conflicts with --node.
    args.push(...(flag === 'spawned-by' ? ['--all'] : ['--node', '@self']))
  }
  if (['node update', 'node move', 'agent stop', 'terminal stop'].includes(name)) {
    // The other bulk verbs: --node is optional, --spawned-by is a filter, and --space or
    // --project scope the filter form, which is confirmed with --all.
    if (['spawned-by', 'space', 'project'].includes(flag)) {
      args.push(
        '--all',
        ...(name.startsWith('node ') && flag !== 'spawned-by' ? ['--kind', 'note'] : []),
      )
    } else if (flag !== 'node') {
      args.push('--node', '@self')
    }
    if (name === 'node update') {
      // A set shares only a few attributes; one of them has to change.
      args.push('--color', 'red')
    }
  }
  for (const [key, spec] of Object.entries(command.options ?? {})) {
    if (key === flag) {
      continue
    }
    if (spec.required) {
      args.push(
        `--${key}`,
        spec.selector
          ? '@self'
          : key === 'url'
            ? 'https://example.com'
            : key === 'root-path'
              ? '/repo'
              : Array.isArray(spec.choices)
                ? spec.choices[0]
                : 'sample',
      )
    }
  }
  if (command.targetSpace === 'required' && flag === 'project') {
    args.push('--space', '@self')
  }
  if (name === 'node move' && flag !== 'to') {
    // A move needs a destination; none of its destination options is required alone.
    args.push('--root-canvas')
  }
  if (command.path.join(' ') === 'space update') {
    // It needs --name or --frame; neither is required alone.
    args.push('--name', 'sample')
  }
  if (command.path.join(' ') === 'project get') {
    // It composes four reads; the fixture only stubs the selector's own list.
    f.values['space.list'] = { spaces: [] }
    f.values['node.list'] = { nodes: [] }
    f.values['mount.list'] = { mounts: [] }
  }
  if (command.path.join(' ') === 'terminal send') {
    // It needs --text or --keys; neither is required alone.
    args.push('--text', 'sample')
  }
  if (command.path.join(' ') === 'plugin open') {
    // --near places the window beside the anchor node, so it reads that node's frame.
    f.values['node.get'] = { node: { ...node, frame: { x: 0, y: 0, width: 220, height: 260 } } }
  }
  if (
    ['website', 'task', 'note'].includes(command.path[0]) &&
    ['get', 'update', 'done'].includes(command.path[1])
  ) {
    // The kind nouns' get/update refuse a node of any other kind; an update needs a change.
    const noun = command.path[0]
    f.values['node.get'] = { node: { ...node, kind: noun, data: { kind: noun } } }
    f.values['node.update'] = { changed: true, revision: 2, node: { ...node, kind: noun } }
    if (command.path[1] === 'update') {
      args.push('--title', 'sample')
    }
  }
  if (command.path.join(' ') === 'agent restart') {
    // A window claims the request and the node is then read back with its new session.
    f.values['node.get'] = { node: { ...node, kind: 'agent', sessionId: 'session-new' } }
    f.values['agent.reload'] = {
      nodeId: node.id,
      projectId: project.id,
      previousSessionId: 'session-old',
      requestId: 'request',
      accepted: true,
    }
  }
  if (command.path.join(' ') === 'worktree rename-branch') {
    // It renames the branch of the Space's own worktree, never the repository's main folder.
    const tree = '/repo/.opencove/worktrees/main'
    f.values['space.get'] = { projectId: project.id, space: { ...space, directoryPath: tree } }
    f.values['gitWorktree.listWorktrees'] = {
      worktrees: [
        { path: '/repo', head: null, branch: 'main' },
        { path: tree, head: null, branch: 'review' },
      ],
    }
  }
  if (name === 'canvas focus') {
    // The bare word is looked up among the project's nodes and Spaces.
    f.values['node.list'] = { nodes: [{ ...node, title: 'sample' }] }
  }
  if (command.path.join(' ') === 'space move') {
    // It needs a placement or a destination; none is required alone.
    args.push('--by', '1,1')
  }
  if (command.path.join(' ') === 'agent prompt') {
    // The positional 'sample' above is its text; adding --text too would be rejected.
    f.values['agent.prompt'] = {
      deliveryId: 'delivery',
      nodeId: node.id,
      sessionId: 'session',
      phase: 'submission_observed',
      textComparison: 'unavailable',
      turnId: 'turn',
    }
  }
  return { f, args, value }
}

it.each(targets)(
  'applies selector and caller policy to $command.path --$flag using $form ($spelling) through run()',
  async ({ command, flag, kind, form, spelling }) => {
    const { f, args, value } = prepared(command, flag, kind, form)
    if (spelling === 'bare') {
      args.splice(command.path.length, 0, value)
    } else {
      args.push(`--${flag}`, value)
    }
    const name = command.path.join(' ')
    const code = await run(args, f.io)
    if (spelling === 'bare') {
      // The bare word sends exactly what the option sends.
      const same = prepared(command, flag, kind, form)
      await run([...same.args, `--${flag}`, value], same.f.io)
      expect(f.requests).toEqual(same.f.requests)
    }
    if (command.operation === 'session.launchAgent') {
      expect(code).toBe(4)
      expect(f.error()).toMatchObject({
        code: 'common.forbidden',
        details: { spawnReason: 'node_create_required' },
      })
      expect(f.requests.map(r => r.id)).toEqual(['system.whoami', 'system.capabilities'])
      return
    }
    if (name === 'terminal restart') {
      // The fixture terminal is a shell without a command; the target still resolves.
      expect(code, JSON.stringify(f.requests)).toBe(2)
      expect(f.error()).toMatchObject({ code: 'terminal.no_command' })
    } else if (name === 'node copy') {
      // The fixture node is a terminal, which is not copied; the target still resolves.
      expect(code, JSON.stringify(f.requests)).toBe(2)
      expect(f.error()).toMatchObject({ code: 'node.unsupported_operation' })
    } else {
      expect(code, JSON.stringify(f.requests)).toBe(0)
    }
    expect(
      f.requests.filter(
        request =>
          request.id === `${kind}.list` &&
          request.payload?.kind !== 'task' &&
          !request.payload?.spawnedByNodeId,
      ).length,
    ).toBeLessThanOrEqual(1)
    // No symbolic selector may cross the CLI boundary into an operation payload.
    expect(JSON.stringify(f.requests.map(request => request.payload))).not.toContain('@self')
  },
)

it.each(['node', 'space'])(
  'prefers an exact legacy %s ID in another project over a local name',
  async kind => {
    const f = identityFixture(false)
    const legacyId = 'legacy-id'
    f.values[`${kind}.get`] = { [kind]: { id: legacyId }, projectId: 'another-project' }
    f.values[`${kind}.list`] = {
      [kind === 'space' ? 'spaces' : 'nodes']: [{ id: 'local', title: legacyId, name: legacyId }],
    }
    expect(await run([kind, 'get', `--${kind}`, legacyId], f.io)).toBe(0)
    expect(JSON.parse(f.out())[kind].id).toBe(legacyId)
    expect(f.requests.filter(request => request.id === `${kind}.list`)).toHaveLength(1)
    expect(f.requests.filter(request => request.id === `${kind}.get`)).toHaveLength(1)
  },
)
