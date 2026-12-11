// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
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
      { ...nd('140cce11-aaaa', '979e4a11-0000', 'terminal', 'Lead', 0, 0), status: 'running' },
      nd('8c25b311-0000', null, 'note', 'Scratch', 0, 0),
    ],
  }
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
      'root canvas',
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
  expect(out).toContain('Line one line [31m two tab')
  expect(out.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u)
  expect(out).toContain(`${'x'.repeat(47)}…`)
  expect(out).not.toContain('x'.repeat(48))
})

it('limits the tree to one Space subtree with --space', async () => {
  const f = labFixture()
  expect(await run(['tree', '--space', '979e4a'], f.io)).toBe(0)
  expect(f.out()).toContain('└─ Space 1')
  expect(f.out()).not.toContain('Review  80f54d')
  expect(f.out()).not.toContain('root canvas')
})

it('--depth 1 lists Spaces with node counts only', async () => {
  const f = labFixture()
  expect(await run(['tree', '--depth', '1'], f.io)).toBe(0)
  expect(f.out()).toBe(
    [
      'Lab  project cd1662',
      '├─ Space 1  979e4a  /work/lab  (3 nodes, 1 space)',
      '└─ Review  80f54d  (0 nodes)',
      'root canvas  (1 node)',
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
    'ID        TITLE  STATUS  PRIORITY  LINKEDAGENTNODEID\nt2000002  Ship   done    low       a1\n',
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
