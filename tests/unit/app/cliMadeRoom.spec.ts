// @vitest-environment node
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { commandWrites } from '../../../src/app/cli/core/commandWrites'
import { madeRoomNotice } from '../../../src/app/cli/core/madeRoom'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, space } from './cliIdentity.helpers'

const docs = {
  id: 'web-1',
  kind: 'node',
  title: 'Docs',
  from: { x: 0, y: 0 },
  to: { x: 400, y: 0 },
}
const review = { id: 'space-2', name: 'Review' }
const writes = commands
  .filter(command => commandWrites(command))
  .filter(command => !['space update', 'canvas arrange'].includes(command.path.join(' ')))

/** Each command whose result can carry `pushed`, as the caller would type it. */
const PUSHING: Record<string, string[] | 'cliTerminalRestart.spec'> = {
  'node convert': ['node', 'convert', node.id, '--kind', 'task'],
  'node create agent': ['node', 'create', 'agent', '--prompt', 'Review'],
  'node create document': ['node', 'create', 'document', 'README.md'],
  'node create folder': ['node', 'create', 'folder', 'src'],
  'node create note': ['node', 'create', 'note', '--title', 'Progress'],
  'node create task': ['node', 'create', 'task', '--title', 'Review', '--requirement', 'R'],
  'node create terminal': ['node', 'create', 'terminal'],
  'node create website': ['node', 'create', 'website', '--url', 'https://example.com'],
  'node move': ['node', 'move', node.id, '--to', 'Main'],
  'space create': ['space', 'create', '--name', 'Drafts', '--in', 'Main'],
  'task run': ['task', 'run', '--task', node.id],
  // Restart stops, creates and deletes in order; its own spec drives that sequence.
  'terminal restart': 'cliTerminalRestart.spec',
  'terminal run': ['terminal', 'run', 'echo hi'],
}

/** One result shape for every operation these commands call, carrying what was pushed. */
function pushingFixture(dryRun: boolean) {
  const f = identityFixture()
  // Node writes report what they pushed; only a child Space also reports the Spaces that grew.
  const moved = { pushed: [docs], ...(dryRun ? { dryRun: true } : {}) }
  const frame = { x: 0, y: 0, width: 400, height: 300 }
  // A created terminal reports its run state, as a current Worker does.
  const terminal = {
    state: 'running',
    sessionId: 's',
    exitCode: null,
    startedAt: null,
    endedAt: null,
  }
  const created = { ...node, frame, terminal }
  const write = { changed: true, revision: 2, projectId: 'p', spaceId: space.id, node: created }
  for (const id of ['node.create', 'node.move', 'node.convert']) {
    f.values[id] = { ...write, ...moved }
  }
  f.values['space.createChild'] = {
    projectId: 'p',
    activeSpaceId: null,
    childSpace: { id: 'c', name: 'Drafts', nodeIds: [], nodes: [], rect: created.frame },
    movedNodeIds: [],
    ...moved,
    ancestorsGrown: [review],
  }
  // task run starts an agent on a task node.
  f.values['node.get'] = {
    node: { ...node, kind: 'task', data: { kind: 'task', requirement: 'Review' } },
  }
  f.values['node.list'] = { nodes: [{ ...node, kind: 'task' }] }
  return f
}

const madeRoomLine = (path: string) =>
  path === 'space create'
    ? 'Notice: made room: moved "Docs" aside; Space "Review" grew along.'
    : 'Notice: made room: moved "Docs" aside.'

it.each(
  Object.entries(PUSHING).filter((entry): entry is [string, string[]] => Array.isArray(entry[1])),
)(
  '%s: a real run says what it moved in exactly one stderr line; a dry run only in its sentence',
  async (_path, argv) => {
    const f = pushingFixture(false)
    await run(argv, f.io)
    const lines = f
      .err()
      .split('\n')
      .filter(line => /Docs|Review/.test(line))
    expect(lines, f.out().slice(0, 300)).toEqual([madeRoomLine(_path)])
    const command = commands.find(c => c.path.join(' ') === _path)
    if (command?.options?.['dry-run']) {
      const d = pushingFixture(true)
      await run([...argv, '--dry-run'], d.io)
      const dry = d
        .err()
        .split('\n')
        .filter(line => /Docs|Review/.test(line))
      expect(dry).toHaveLength(1)
      expect(dry[0]).toMatch(/^Dry run: .* and would move "Docs" aside\. Nothing was changed\.$/)
    }
  },
)

/** The commands whose declared output names `pushed` (the result can carry it). */
const declaresPushed = commands.filter(command =>
  [...(command.render?.fields ?? []), ...(command.render?.projectedEnvelopeFields ?? [])].includes(
    'pushed',
  ),
)

it('covers every command whose result can carry pushed', () => {
  expect(Object.keys(PUSHING).sort()).toEqual(declaresPushed.map(c => c.path.join(' ')).sort())
})

it.each(writes.map(c => [c.path.join(' '), c] as const))(
  '%s: the shared wording names up to 3 moved things, then the Spaces that grew',
  (_path, command) => {
    const others = ['A', 'B'].map(title => ({ ...docs, id: title, title }))
    expect(
      madeRoomNotice(command.path, { pushed: [docs, ...others], ancestorsGrown: [review] }),
    ).toBe('Notice: made room: moved "Docs", "A", "B" aside; Space "Review" grew along.')
    expect(
      madeRoomNotice(command.path, { pushed: [docs, ...others, { ...docs, title: 'C' }] }),
    ).toBe('Notice: made room: moved "Docs", "A", "B" and 1 more aside.')
    expect(madeRoomNotice(command.path, { pushed: [], ancestorsGrown: [] })).toBeUndefined()
  },
)

it('space update and canvas arrange keep their own sentence: no second line', () => {
  for (const path of [
    ['space', 'update'],
    ['canvas', 'arrange'],
  ]) {
    expect(madeRoomNotice(path, { pushed: [docs], ancestorsGrown: [review] })).toBeUndefined()
  }
})

it('space create --in prints the Notice, with -q and with --fields, and not on a dry run', async () => {
  const result = {
    projectId: 'p',
    activeSpaceId: null,
    childSpace: {
      id: 'c',
      name: 'Drafts',
      nodeIds: [],
      nodes: [],
      rect: { x: 0, y: 0, width: 400, height: 300 },
      parentSpaceId: 'space-2',
    },
    movedNodeIds: [],
    pushed: [docs],
    ancestorsGrown: [review],
  }
  const notice = 'Notice: made room: moved "Docs" aside; Space "Review" grew along.\n'
  for (const extra of [[], ['-q'], ['--fields', 'id']]) {
    const f = identityFixture()
    f.values['space.createChild'] = result
    const code = await run(['space', 'create', '--name', 'Drafts', '--in', 'Main', ...extra], f.io)
    expect(f.err()).toBe(notice)
    expect(code).toBe(0)
  }
  const d = identityFixture()
  d.values['space.createChild'] = { ...result, dryRun: true }
  await run(['space', 'create', '--name', 'Drafts', '--in', 'Main', '--dry-run'], d.io)
  expect(d.err()).not.toContain('Notice: made room')
  expect(d.err()).toContain('would move "Docs" aside')
})
