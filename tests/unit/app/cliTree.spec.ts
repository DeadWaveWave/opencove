// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { displayWidth } from '../../../src/app/cli/core/displayWidth'
import { identityFixture, who, project } from './cliIdentity.helpers'

const frame = (x: number, y: number) => ({ x, y, width: 200, height: 100 })
const sp = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  directoryPath: '/work/lab',
  targetMountId: null,
  parentSpaceId: null,
  boundary: { kind: 'project' },
  sortOrder: 0,
  nodeIds: [],
  nodes: [],
  rect: { x: 0, y: 0, width: 800, height: 600 },
  ...extra,
})
const nd = (
  id: string,
  spaceId: string | null,
  kind: string,
  title: string,
  x: number,
  y: number,
) => ({
  id,
  projectId: who.projectId,
  spaceId,
  kind,
  title,
  frame: frame(x, y),
})

const runRecord = {
  state: 'running',
  sessionId: 's',
  exitCode: null,
  startedAt: null,
  endedAt: null,
  command: null,
}

function labFixture(inside = true) {
  const f = identityFixture(inside)
  f.values['project.list'] = {
    projects: [{ ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' }],
  }
  f.values['system.whoami'] = inside
    ? { ...who, projectId: 'cd1662aa-0000', nodeId: '140cce11-aaaa' }
    : { kind: 'bearer', scopeTier: 'admin' }
  f.values['space.list'] = {
    projectId: 'cd1662aa-0000',
    spaces: [
      sp('979e4a11-0000', 'Space 1', { sortOrder: 0 }),
      sp('80f54d11-0000', 'Review', { sortOrder: 1, directoryPath: '/work' }),
      sp('b71c2011-0000', 'Review notes', { sortOrder: 2, parentSpaceId: '979e4a11-0000' }),
    ],
  }
  f.values['node.list'] = {
    nodes: [
      nd('51ad3511-0000', '979e4a11-0000', 'note', 'Progress', 300, 0),
      nd('541fbd11-0000', '979e4a11-0000', 'agent', 'Builder', 0, 200),
      {
        ...nd('140cce11-aaaa', '979e4a11-0000', 'terminal', 'Lead', 0, 0),
        terminal: { ...runRecord, state: 'running' },
      },
      nd('8c25b311-0000', null, 'note', 'Scratch', 0, 0),
    ],
  }
  // A Space read names its own project, like the Worker.
  f.values['space.get'] = { projectId: 'cd1662aa-0000', space: sp('979e4a11-0000', 'Space 1') }
  if (inside) {
    f.io.env.OPENCOVE_PROJECT_ID = 'cd1662aa-0000'
    f.io.env.OPENCOVE_NODE_ID = '140cce11-aaaa'
  }
  f.values['agent.list'] = {
    agents: [{ nodeId: '541fbd11-0000', state: 'working', provider: 'codex', sessionId: 's' }],
  }
  return f
}

it('renders nesting, reading order, states, the caller and the root canvas', async () => {
  const f = labFixture()
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).toBe(
    [
      'Lab  project cd1662',
      '├─ Space 1  979e4a  /work/lab',
      '│  ├─ terminal  Lead      140cce  running  ← you',
      '│  ├─ note      Progress  51ad35',
      '│  ├─ agent     Builder   541fbd  working  codex',
      '│  └─ Review notes  b71c20',
      '│     └─ (empty)',
      '└─ Review  80f54d',
      '   └─ (empty)',
      '(not in a Space)',
      '└─ note  Scratch  8c25b3',
      '',
    ].join('\n'),
  )
})

it('shows a child Space directory only when it differs from its parent', async () => {
  const f = labFixture()
  const spaces = (f.values['space.list'] as { spaces: Record<string, unknown>[] }).spaces
  spaces[2].directoryPath = '/work/lab-review'
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).toContain('└─ Review notes  b71c20  /work/lab-review\n')
})

it('extends short IDs until they are unique within the project', async () => {
  const f = labFixture()
  f.values['node.list'] = {
    nodes: [
      nd('abcdef111111', '979e4a11-0000', 'note', 'First', 0, 0),
      nd('abcdef112222', '979e4a11-0000', 'note', 'Second', 0, 10),
      nd('abcdef222222', '979e4a11-0000', 'note', 'Third', 0, 20),
    ],
  }
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).toContain('First   abcdef111\n')
  expect(f.out()).toContain('Second  abcdef112\n')
  expect(f.out()).toContain('Third   abcdef2\n')
  expect(f.out()).not.toContain('abcdef22')
})

it('prints untrusted titles on one line and truncates them at 48 characters', async () => {
  const f = labFixture()
  f.values['node.list'] = {
    nodes: [
      nd('aaaaaa11', '979e4a11-0000', 'note', `Line one\nline\u001b[31m two\ttab`, 0, 0),
      nd('bbbbbb11', '979e4a11-0000', 'note', 'x'.repeat(60), 0, 10),
    ],
  }
  expect(await run(['tree'], f.io)).toBe(0)
  const out = f.out()
  // Control characters show as visibleText escapes; a newline as the text \n.
  expect(out).toContain('Line one\\nline\\u001b[31m two tab')
  expect(out.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u)
  expect(out).toContain(`${'x'.repeat(47)}…`)
  expect(out).not.toContain('x'.repeat(48))
})

it('aligns columns by display width when titles mix English and Chinese', async () => {
  const f = labFixture()
  f.values['node.list'] = {
    nodes: [
      nd('aaaaaa11', '979e4a11-0000', 'note', '设计评审', 0, 0),
      nd('bbbbbb11', '979e4a11-0000', 'task', 'Review 设计', 0, 10),
      nd('cccccc11', '979e4a11-0000', 'note', 'Progress', 0, 20),
      nd('dddddd11', '979e4a11-0000', 'note', '中'.repeat(30), 0, 30),
    ],
  }
  expect(await run(['tree'], f.io)).toBe(0)
  const rows = f
    .out()
    .split('\n')
    .filter(line => /(aaaaaa|bbbbbb|cccccc|dddddd)$/u.test(line))
  // The title column is 47 columns wide: 23 wide characters and the ellipsis.
  expect(rows).toEqual([
    `│  ├─ note  设计评审${' '.repeat(39)}  aaaaaa`,
    `│  ├─ task  Review 设计${' '.repeat(36)}  bbbbbb`,
    `│  ├─ note  Progress${' '.repeat(39)}  cccccc`,
    `│  ├─ note  ${'中'.repeat(23)}…  dddddd`,
  ])
  const starts = rows.map(row => displayWidth(row.slice(0, row.search(/[a-d]{6}/u))))
  expect(new Set(starts).size).toBe(1)
})

it('limits the tree to one Space subtree with --space', async () => {
  const f = labFixture()
  expect(await run(['tree', '--space', '979e4a'], f.io)).toBe(0)
  expect(f.out()).toContain('└─ Space 1')
  expect(f.out()).not.toContain('Review  80f54d')
  expect(f.out()).not.toContain('(not in a Space)')
})

it('--depth 1 lists Spaces with node counts only', async () => {
  const f = labFixture()
  expect(await run(['tree', '--depth', '1'], f.io)).toBe(0)
  expect(f.out()).toBe(
    [
      'Lab  project cd1662',
      '├─ Space 1  979e4a  /work/lab  (3 nodes, 1 space)',
      '└─ Review  80f54d  (0 nodes)',
      '(not in a Space)  (1 node)',
      '',
    ].join('\n'),
  )
  expect(await run(['tree', '--depth', '0'], f.io)).toBe(2)
})

it('returns full IDs, frames and the caller in JSON', async () => {
  const f = labFixture()
  expect(await run(['tree', '-o', 'json'], f.io)).toBe(0)
  const tree = JSON.parse(f.out())
  expect(tree.project).toMatchObject({ id: 'cd1662aa-0000', name: 'Lab' })
  const [first, review] = tree.spaces
  expect(first).toMatchObject({ id: '979e4a11-0000', shortId: '979e4a', nodeCount: 3 })
  expect(first.nodes.map((n: { id: string }) => n.id)).toEqual([
    '140cce11-aaaa',
    '51ad3511-0000',
    '541fbd11-0000',
  ])
  expect(first.nodes[0]).toMatchObject({ isSelf: true, state: 'running', frame: frame(0, 0) })
  expect(first.nodes[2]).toMatchObject({ state: 'working', provider: 'codex', isSelf: false })
  expect(first.spaces[0].id).toBe('b71c2011-0000')
  expect(review.nodes).toEqual([])
  expect(tree.rootNodes.map((n: { shortId: string }) => n.shortId)).toEqual(['8c25b3'])
})

it('supports --fields with -o json', async () => {
  const f = labFixture()
  expect(await run(['tree', '-o', 'json', '--fields', 'project.name,spaces.shortId'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    project: { name: 'Lab' },
    spaces: [{ shortId: '979e4a' }, { shortId: '80f54d' }],
  })
})

it('names the other projects and how to see one, in text and JSON', async () => {
  const twoProjects = () => {
    const f = labFixture()
    f.values['project.list'] = {
      projects: [
        { ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' },
        { ...project, id: 'ee0001aa-0000', name: 'Docs', path: '/docs' },
      ],
    }
    return f
  }
  const text = twoProjects()
  expect(await run(['tree'], text.io)).toBe(0)
  expect(text.out().endsWith('\nOther projects: Docs (opencove tree --project Docs)\n')).toBe(true)
  const json = twoProjects()
  expect(await run(['tree', '-o', 'json'], json.io)).toBe(0)
  expect(JSON.parse(json.out()).otherProjects).toEqual([{ id: 'ee0001aa-0000', name: 'Docs' }])
})

it('names at most three other projects, then the list command', async () => {
  const f = labFixture()
  const names = ['Docs', 'Release notes', 'Ideas', 'Archive', 'Drafts']
  f.values['project.list'] = {
    projects: [
      { ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' },
      ...names.map((name, i) => ({ ...project, id: `ee000${i}aa-0000`, name, path: `/p${i}` })),
    ],
  }
  expect(await run(['tree', '--depth', '1'], f.io)).toBe(0)
  expect(f.out()).toContain(
    "\nOther projects: Docs (opencove tree --project Docs), Release notes (opencove tree --project 'Release notes'), Ideas (opencove tree --project Ideas); +2 more: opencove project list\n",
  )
})

it('adds nothing about other projects when there is one project', async () => {
  const f = labFixture()
  expect(await run(['tree', '-o', 'json'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).not.toHaveProperty('otherProjects')
})

it('outside OpenCove asks for --project when several projects exist', async () => {
  const f = labFixture(false)
  f.values['project.list'] = {
    projects: [
      { ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' },
      { ...project, id: 'ee0001aa-0000', name: 'Docs', path: '/docs' },
    ],
  }
  expect(await run(['tree'], f.io)).toBe(6)
  const error = f.error()
  expect(error.message).toContain('--project')
  expect(error.candidates.map((c: { name: string }) => c.name)).toEqual(['Lab', 'Docs'])
  expect(error.next).toEqual([
    'opencove tree --project cd1662aa-0000',
    'opencove tree --project ee0001aa-0000',
    'opencove project list',
  ])
  expect(f.requests.map(r => r.id)).not.toContain('node.list')
  expect(await run(['tree', '--project', 'Lab'], f.io)).toBe(0)
  expect(f.out()).toContain('Lab  project cd1662')
  expect(f.out()).not.toContain('← you')
})

it('outside OpenCove uses the only project without a flag', async () => {
  const f = labFixture(false)
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).toContain('Lab  project cd1662')
})

it('lists tasks and notes through node.list with the kind fixed', async () => {
  const f = labFixture()
  f.values['node.list'] = {
    projectId: 'cd1662aa-0000',
    spaceId: '979e4a11-0000',
    nodes: [
      {
        ...nd('t1000001', '979e4a11-0000', 'task', 'Draft', 0, 0),
        data: { kind: 'task', status: 'todo', priority: 'high' },
      },
      {
        ...nd('t2000002', '979e4a11-0000', 'task', 'Ship', 0, 0),
        data: { kind: 'task', status: 'done', priority: 'low', linkedAgentNodeId: 'a1' },
      },
    ],
  }
  f.values['node.get'] = {
    node: { id: '140cce11-aaaa', projectId: 'cd1662aa-0000', spaceId: '979e4a11-0000' },
  }
  expect(await run(['task', 'list', '--status', 'done', '-o', 'table'], f.io)).toBe(0)
  expect(f.out()).toBe(
    'ID        TITLE  SPACE    STATUS  PRIORITY  TAGS  AGENT\nt2000002  Ship   Space 1  done    low             a1\n' +
      '1 task in Space 1\n',
  )
  expect(f.requests.filter(r => r.id === 'node.list').at(-1)?.payload).toMatchObject({
    kind: 'task',
  })
  expect(await run(['task', 'list', '--status', 'later'], f.io)).toBe(2)
  expect(await run(['note', 'list'], f.io)).toBe(0)
  expect(f.requests.filter(r => r.id === 'node.list').at(-1)?.payload).toMatchObject({
    kind: 'note',
  })
})

it('shows terminal run state, exit codes and the command behind a default title', async () => {
  const f = labFixture()
  const terminal = (id: string, title: string, y: number, record: Record<string, unknown>) => ({
    ...nd(id, '979e4a11-0000', 'terminal', title, 0, y),
    terminal: { ...runRecord, ...record },
  })
  f.values['node.list'] = {
    nodes: [
      terminal('aaaaaa11', 'Terminal', 0, { command: 'npm run dev', state: 'running' }),
      terminal('bbbbbb11', 'Terminal', 10, { command: 'make test', state: 'exited', exitCode: 3 }),
      terminal('cccccc11', 'Terminal', 20, { command: 'true', state: 'exited', exitCode: 0 }),
      terminal('dddddd11', 'Terminal', 30, { command: 'x'.repeat(60), state: 'unknown' }),
      terminal('eeeeee11', 'Dev server', 40, { command: 'npm run dev', state: 'running' }),
      nd('ffffff11', '979e4a11-0000', 'terminal', 'Shell', 0, 50),
      terminal('abcdef11', 'Terminal', 60, {
        command: 'npm start',
        state: 'exited',
        exitCode: null,
        stopped: true,
      }),
    ],
  }
  expect(await run(['tree'], f.io)).toBe(0)
  const out = f.out()
  // Ended by terminal stop: never read as a crash with an empty exit code.
  expect(out).toContain('abcdef  stopped   npm start\n')
  expect(out).toContain('terminal  Terminal    aaaaaa  running   npm run dev\n')
  expect(out).toContain('bbbbbb  exited 3  make test\n')
  expect(out).toContain('cccccc  exited 0  true\n')
  expect(out).toContain(`dddddd            ${'x'.repeat(39)}…\n`)
  expect(out).toContain('Dev server  eeeeee  running\n')
  expect(out).toContain('Shell       ffffff\n')
  const json = labFixture()
  json.values['node.list'] = f.values['node.list']
  expect(await run(['tree', '-o', 'json'], json.io)).toBe(0)
  const nodes = JSON.parse(json.out()).spaces[0].nodes
  expect(nodes[1]).toMatchObject({ state: 'exited', exitCode: 3, command: 'make test' })
  expect(nodes[1]).not.toHaveProperty('stopped')
  expect(nodes.at(-1)).toMatchObject({ state: 'exited', exitCode: null, stopped: true })
})

it('names the way to pick a project when none is in context, and when the name is unknown', async () => {
  const f = labFixture(false)
  f.values['project.list'] = {
    projects: [
      { ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' },
      { ...project, id: 'ee0001aa-0000', name: 'Docs', path: '/docs' },
    ],
  }
  expect(await run(['tree'], f.io)).toBe(6)
  expect(f.error()).toMatchObject({ code: 'cli.ambiguous' })
  expect(f.error().next.at(-1)).toBe('opencove project list')
  const unknown = labFixture(false)
  expect(await run(['tree', '--project', 'Nope'], unknown.io)).toBe(1)
  expect(unknown.error()).toMatchObject({
    code: 'project.not_found',
    next: ['opencove project list'],
  })
})

function bigTree() {
  const f = labFixture()
  f.values['node.list'] = {
    nodes: [
      ...Array.from({ length: 40 }, (_, i) =>
        nd(`aa${String(i).padStart(4, '0')}11`, '979e4a11-0000', 'note', `Note ${i}`, 0, i),
      ),
      ...Array.from({ length: 30 }, (_, i) =>
        nd(`bb${String(i).padStart(4, '0')}11`, '80f54d11-0000', 'note', `Item ${i}`, 0, i),
      ),
      nd('8c25b311-0000', null, 'note', 'Scratch', 0, 0),
    ],
  }
  return f
}

it('prints one count line per Space above 60 rows unless --full', async () => {
  const f = bigTree()
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).toBe(
    [
      'Lab  project cd1662',
      '├─ Space 1  979e4a  /work/lab  (40 nodes)',
      '│  └─ Review notes  b71c20  (0 nodes)',
      '└─ Review  80f54d  (30 nodes)',
      '(not in a Space)  (1 node)',
      '74 rows: showing counts only. Add --full for every node, or --space <selector> for one Space.',
      '',
    ].join('\n'),
  )
  const full = bigTree()
  expect(await run(['tree', '--full'], full.io)).toBe(0)
  expect(full.out()).toContain('Note 39')
  expect(full.out()).not.toContain('counts only')
  const json = bigTree()
  expect(await run(['tree', '-o', 'json'], json.io)).toBe(0)
  expect(JSON.parse(json.out()).spaces[0].nodes).toHaveLength(40)
})

it('keeps the full listing at 60 rows or fewer', async () => {
  const f = labFixture()
  expect(await run(['tree'], f.io)).toBe(0)
  expect(f.out()).not.toContain('counts only')
})

it('--space of another project shows that project, not an empty tree of your own', async () => {
  const f = labFixture()
  f.values['project.list'] = {
    projects: [
      { ...project, id: 'cd1662aa-0000', name: 'Lab', path: '/work' },
      { ...project, id: 'ee000000-0000', name: 'Other', path: '/other' },
    ],
  }
  f.values['space.get'] = {
    projectId: 'ee000000-0000',
    space: sp('aa000000-0000', 'Elsewhere'),
  }
  f.values['space.list'] = {
    projectId: 'ee000000-0000',
    spaces: [sp('aa000000-0000', 'Elsewhere')],
  }
  expect(await run(['tree', '--space', 'aa000000-0000', '-o', 'json'], f.io)).toBe(0)
  const out = JSON.parse(f.out())
  expect(out.project.id).toBe('ee000000-0000')
  expect(out.spaces.map((space: { name: string }) => space.name)).toEqual(['Elsewhere'])
  expect(f.requests.filter(r => r.id === 'space.list').at(-1)?.payload).toEqual({
    projectId: 'ee000000-0000',
  })
})

it('--space outside the chosen project is space.not_found', async () => {
  const f = labFixture(false)
  f.values['space.get'] = { projectId: 'ee000000-0000', space: sp('aa000000-0000', 'Elsewhere') }
  expect(await run(['tree', '--project', 'Lab', '--space', 'aa000000-0000'], f.io)).toBe(1)
  expect(f.error().code).toBe('space.not_found')
})
