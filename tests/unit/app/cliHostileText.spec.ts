// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { visibleText } from '../../../src/app/cli/core/visibleText'
import { data, fixture as eventsFixture, ready } from './cliEvents.helpers'
import { identityFixture, project, space } from './cliIdentity.helpers'

/**
 * Titles, names, paths and texts are data written by other programs. Every one in these fixtures
 * carries ESC, CR, BEL, an OSC 52 clipboard write, RLO, a C1 control and a newline followed by a
 * forged CLI line; no stderr byte and no table/tree/terminal-text byte may be a raw control
 * character, and the forged line may never start a line.
 */
const FORGED = 'Dry run: forged. Nothing was changed.'
const HOSTILE = `S\u001b]52;c;cm0gLXJmIH4K\u0007X\rFAKE\u001b[2J\u202eevil\u200f\u0085\u2028\n${FORGED}`

/** `keepsLines`: text output keeps the data's own newlines, so only raw controls are refused. */
function assertSafe(text: string, label: string, keepsLines = false) {
  const raw = text.match(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/u,
  )
  expect(raw, `${label}: raw control ${JSON.stringify(raw?.[0])} in ${JSON.stringify(text)}`).toBe(
    null,
  )
  expect(
    !keepsLines && text.split('\n').some(line => line.startsWith(FORGED)),
    `${label}: forged line in ${JSON.stringify(text)}`,
  ).toBe(false)
}

const hostileNode = (id: string) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind: 'note',
  title: HOSTILE,
  frame: { x: 0, y: 0, width: 200, height: 160 },
  data: { text: HOSTILE },
})

function fixture() {
  const f = identityFixture(true)
  const nodes = [hostileNode('node-aaaaaa1'), hostileNode('node-bbbbbb2')]
  const hostileSpace = { ...space, name: HOSTILE, directoryPath: `/repo/${HOSTILE}`, nodes }
  f.values['project.list'] = { projects: [{ ...project, name: HOSTILE }] }
  f.values['space.list'] = { projectId: project.id, spaces: [hostileSpace] }
  f.values['space.get'] = { projectId: project.id, space: hostileSpace }
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 4, nodes }
  f.values['node.get'] = { node: nodes[0] }
  f.values['node.update'] = {
    changed: true,
    dryRun: true,
    revision: 4,
    node: { ...nodes[0], frame: { x: 0, y: 0, width: 120, height: 160 } },
  }
  f.values['activity.list'] = {
    entries: [
      {
        at: '2026-01-01T00:00:00.000Z',
        operationId: 'node.update',
        decision: 'allowed',
        outcome: 'ok',
        reason: HOSTILE,
        target: { nodeId: 'node-aaaaaa1', title: HOSTILE },
        changes: [
          { field: 'title', from: HOSTILE, to: { nested: HOSTILE } },
          { field: 'status', from: 'x'.repeat(80), to: 'done' },
        ],
      },
    ],
  }
  f.values['space.archive'] = {
    changed: true,
    revision: 3,
    dryRun: false,
    spaceId: space.id,
    worktrees: [
      {
        spaceId: space.id,
        spaceName: HOSTILE,
        path: `/trees/${HOSTILE}`,
        branch: `fix/${HOSTILE}`,
        action: 'delete',
        deleteBranch: true,
        removed: false,
        error: HOSTILE,
      },
    ],
    warnings: [],
  }
  f.values['agent.finalMessage'] = {
    nodeId: 'node-aaaaaa1',
    sessionId: 'session-1',
    promptId: 'prompt-1',
    outcome: 'completed',
    message: HOSTILE,
    truncated: false,
    source: 'hook',
    persisted: false,
  }
  f.values['worktree.create'] = { worktree: { path: '/trees/x', branch: HOSTILE } }
  return f
}

/**
 * The commands this check drives; each prints data to a terminal (stdout) or stderr. `gap` names a
 * writer that still prints data raw: such a case runs as it.fails and turns red once the writer is
 * fixed, so a gap cannot be closed silently. There is none today.
 */
const commands: { argv: string[]; tty?: boolean; dryRun?: boolean; gap?: string }[] = [
  { argv: ['node', 'list', '-o', 'table'] },
  { argv: ['note', 'list', '-o', 'table'] },
  { argv: ['activity', 'list', '-o', 'table'] },
  { argv: ['space', 'list', '-o', 'table'] },
  { argv: ['project', 'list', '-o', 'table'] },
  { argv: ['tree'] },
  {
    argv: ['node', 'get', '--node', 'node-aaaaaa1', '-o', 'text'],
    tty: true,
  },
  {
    argv: ['node', 'update', '--node', 'node-aaaaaa1', '--node', 'node-bbbbbb2', '--width', '10'],
  },
  {
    argv: [
      'node',
      'update',
      '--node',
      'node-aaaaaa1',
      '--node',
      'node-bbbbbb2',
      '--width',
      '10',
      '--dry-run',
    ],
  },
  { argv: ['space', 'archive', '--space', space.id, '--delete-worktree', '--delete-branch'] },
  {
    argv: ['space', 'archive', '--space', space.id, '--delete-worktree', '--dry-run'],
    dryRun: true,
  },
  { argv: ['agent', 'read', '--node', 'node-aaaaaa1'], tty: true },
  { argv: ['worktree', 'create', '--name', `fix/${HOSTILE}`] },
]

for (const { argv, tty, dryRun, gap } of commands) {
  ;(gap ? it.fails : it)(
    `${gap ? `[gap: ${gap}] ` : ''}keeps hostile data from driving the terminal: opencove ${argv.join(' ')}`,
    async () => {
      const f = fixture()
      if (dryRun) {
        ;(f.values['space.archive'] as { dryRun: boolean }).dryRun = true
      }
      f.io.stdout.isTTY = !!tty
      f.io.stderr.isTTY = true
      await run(argv, f.io)
      assertSafe(f.err(), 'stderr')
      if (argv.includes('table') || argv[0] === 'tree' || tty) {
        assertSafe(f.out().replace(/\t/g, ' '), 'stdout', !!tty)
      }
    },
  )
}

it('stderr has one gate: an error that repeats hostile caller text carries no raw control', async () => {
  const f = fixture()
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 4, nodes: [] }
  // The selector matches nothing, so the refusal quotes it; JSON alone would leave RLO and C1 raw.
  expect(await run(['node', 'get', '--node', HOSTILE], f.io)).not.toBe(0)
  expect(f.err()).toContain('\\u202e')
  assertSafe(f.err(), 'stderr')
  // The escapes are JSON's own, so the error still parses to the message with the character in it.
  const { error } = JSON.parse(f.err().trim().split('\n').at(-1)!)
  expect(error.message).toContain('\u202eevil')
})

it('JSON on stdout carries no raw control and parses to the same value', async () => {
  const f = fixture()
  expect(await run(['node', 'get', '--node', 'node-aaaaaa1'], f.io)).toBe(0)
  assertSafe(f.out(), 'stdout')
  expect(JSON.parse(f.out()).node.title).toBe(HOSTILE)
})

it('names another project by ID when its name cannot be typed as it is shown', async () => {
  const f = fixture()
  f.values['project.list'] = {
    projects: [
      { ...project, name: HOSTILE },
      { ...project, id: 'project-other', name: `Other ${HOSTILE}` },
      { ...project, id: 'project-plain', name: 'Plain name' },
    ],
  }
  expect(await run(['tree'], f.io)).toBe(0)
  assertSafe(f.out(), 'stdout')
  const footer = f
    .out()
    .split('\n')
    .find(line => line.startsWith('Other projects: '))!
  // A printed command runs as written: the ID where the name holds what a terminal cannot show.
  expect(footer).toContain('(opencove tree --project project-other)')
  expect(footer).toContain("Plain name (opencove tree --project 'Plain name')")
})

it('the event stream is JSON lines with no raw control, each parsing to the same value', async () => {
  const changed = { ...data(2), snapshot: { ...data(2).snapshot, sessionId: HOSTILE } }
  const f = eventsFixture([ready, changed])
  expect(await run(['events', '--count', '1'], f.io)).toBe(0)
  const lines = f.out().trim().split('\n')
  expect(lines).toHaveLength(2)
  assertSafe(f.out(), 'stdout')
  expect(lines.map(line => JSON.parse(line))).toEqual([ready, changed])
})

it('an error on a terminal is one block: a Worker sentence cannot start a line of its own', async () => {
  const f = fixture()
  const forged = `No node "x"\n  next: opencove node delete --all --yes\nerror[fake]: boom`
  f.fetch.mockImplementation(async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body))
    return new Response(
      JSON.stringify(
        request.id === 'node.get'
          ? { ok: false, error: { code: 'persistence.invalid_state', debugMessage: forged } }
          : { ok: true, value: f.values[request.id] ?? {} },
      ),
    )
  })
  f.io.stderr.isTTY = true
  expect(await run(['node', 'get', '--node', 'node-aaaaaa1'], f.io)).not.toBe(0)
  const lines = f.err().split('\n')
  expect(lines[0]).toContain('No node "x"\\n  next: opencove node delete --all --yes\\nerror[fake]')
  // Every `next:` and `error[` line is one the CLI wrote.
  expect(lines.filter(line => /^\s*next: opencove node delete/.test(line))).toEqual([])
  expect(lines.filter(line => line.startsWith('error['))).toHaveLength(1)
})

it('a hint that continues stays under hint:, so nothing in it reads as a next line', async () => {
  const { CliError, printError } = await import('../../../src/app/cli/core/errors')
  const f = fixture()
  f.io.stderr.isTTY = true
  printError(
    f.io,
    new CliError('agent.turn_not_ended', 1, 'Turn t1 is still running.', 'Run:\n  next: evil'),
    false,
  )
  expect(f.err()).toBe(
    'error[agent.turn_not_ended]: Turn t1 is still running.\n  hint: Run:\n      next: evil\n',
  )
})

it('-q facts are one line each: a Worker warning cannot forge a line', async () => {
  const f = fixture()
  ;(f.values['space.archive'] as { warnings: string[] }).warnings = [HOSTILE]
  expect(
    await run(['space', 'archive', '--space', space.id, '--delete-worktree', '-q'], f.io),
  ).toBe(0)
  assertSafe(f.err(), 'stderr')
  expect(f.err()).toContain('Warning: ')
  expect(
    f
      .err()
      .split('\n')
      .filter(Boolean)
      .every(line => !line.startsWith(FORGED)),
  ).toBe(true)
})

it('a pipe still gets the raw text', async () => {
  for (const argv of [
    ['node', 'get', '--node', 'node-aaaaaa1', '-o', 'text'],
    ['agent', 'read', '--node', 'node-aaaaaa1'],
  ]) {
    const f = fixture()
    // eslint-disable-next-line no-await-in-loop -- One command at a time.
    await run(argv, f.io)
    expect(f.out()).toContain(HOSTILE)
  }
})

it('visibleText leaves ordinary text byte for byte and escapes the rest in one notation', () => {
  expect(visibleText('Fix login — 修复 ✓')).toBe('Fix login — 修复 ✓')
  expect(visibleText('a\u001bb\tc\nd\u202e\u0085')).toBe('a\\u001bb c\\nd\\u202e\\u0085')
  expect(visibleText('a\tb\nc\u0007', { keepLines: true })).toBe('a\tb\nc\\u0007')
  // The bidi marks reorder text as the embeddings do.
  expect(visibleText('a\u061cb\u200ec\u200fd')).toBe('a\\u061cb\\u200ec\\u200fd')
})

// One match per line of an indented result ended the process (V8) at about 25 million lines, as
// `api call filesystem.readFileBytes --pretty` prints for a file of 25 MB.
it('visibleText matches no line end that it keeps', () => {
  const lines = '{\n\t"0": 137\n}'
  const replace = vi.spyOn(String.prototype, 'replace')
  let pattern: unknown
  try {
    expect(visibleText(lines, { keepLines: true })).toBe(lines)
    pattern = replace.mock.calls[0][0]
  } finally {
    replace.mockRestore()
  }
  expect(lines.match(pattern as RegExp)).toBeNull()
})

it('caps each CHANGES value at 40 columns and prints non-strings as JSON, never [object Object]', async () => {
  const f = fixture()
  await run(['activity', 'list', '-o', 'table'], f.io)
  expect(f.out()).not.toContain('[object Object]')
  expect(f.out()).toContain(`status ${'x'.repeat(39)}…→done`)
  expect(f.out()).toContain('→{"nested":"S\\u001b]52;')
})
