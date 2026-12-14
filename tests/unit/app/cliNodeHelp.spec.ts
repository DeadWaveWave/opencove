// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { nodeCreateInput } from '../../../src/shared/contracts/controlSurface/operations/domains/nodeInputs'
import {
  SELECTABLE_AGENT_PROVIDERS,
  isSelectableAgentProvider,
} from '../../../src/shared/contracts/agentProviderSelection'
import { identityFixture, node, who } from './cliIdentity.helpers'
import { defineCommand } from '../../../src/app/cli/core/command'
import { help } from '../../../src/app/cli/core/help'
import { topicHelp } from '../../../src/app/cli/core/helpTopics'

it.each(['create', 'update'])(
  'uses the correct article in node %s help for every kind',
  async action => {
    for (const [kind, article] of [
      ['agent', 'an'],
      ['note', 'a'],
      ['task', 'a'],
      ['website', 'a'],
      ['terminal', 'a'],
    ]) {
      const f = identityFixture(false)
      expect(await run(['node', action, kind, '--help'], f.io)).toBe(0)
      expect(f.out()).toContain(
        `${action === 'create' ? 'Create' : 'Update'} ${article} ${kind} node`,
      )
      expect(f.fetch).not.toHaveBeenCalled()
    }
  },
)

it('lists exactly the providers that start as named in node create agent help', async () => {
  const parsed = nodeCreateInput.safeParse({
    kind: 'agent',
    data: { provider: 'invalid-provider' },
  })
  if (parsed.success) {
    throw Error('Invalid provider was accepted')
  }
  const issue = parsed.error.issues.find(item => item.code === 'invalid_value')
  if (issue?.code !== 'invalid_value') {
    throw Error('Provider choices were not reported')
  }
  // The Worker still accepts a retired provider for a window made before it was retired, and
  // starts the default one there. The help offers only the providers that start as named.
  const providers = issue.values.filter(isSelectableAgentProvider)
  expect(providers).toEqual([...SELECTABLE_AGENT_PROVIDERS])
  const f = identityFixture(false)
  expect(await run(['node', 'create', 'agent', '--help'], f.io)).toBe(0)
  const option = f
    .out()
    .split('\n')
    .find(line => line.trimStart().startsWith('--provider'))!
  expect(option).toContain(`${providers.join('|')} (default: Settings)`)
  expect(f.fetch).not.toHaveBeenCalled()
})

it.each([
  ['node', 'get'],
  ['node', 'list'],
  ...['note', 'task', 'website', 'agent', 'terminal'].map(kind => ['node', 'create', kind]),
  ['agent', 'get'],
  ['agent', 'list'],
  ['context'],
])('defines lineage fields in %j help', async (...path) => {
  const f = identityFixture(false)
  expect(await run([...path, '--help'], f.io)).toBe(0)
  // The field glossary moved to "opencove help output"; the leaf names its fields and points there.
  expect(f.out()).toContain('lineageDepth')
  expect(f.out()).toMatch(/\nMore: opencove help .*output/)
  const topic = identityFixture(false)
  expect(await run(['help', 'output'], topic.io)).toBe(0)
  expect(topic.out()).toContain('Field notes:')
  expect(topic.out()).toContain(
    'A node started by the user has lineageDepth 1; each agent-created generation adds one',
  )
  expect(topic.out()).toContain('ID of the node that created this node')
  expect(f.fetch).not.toHaveBeenCalled()
})

it.each(['canvas'])('defines depth in the offline %s skill', async topic => {
  const f = identityFixture(false)
  expect(await run(['skill', ...(topic ? [topic] : [])], f.io)).toBe(0)
  expect(f.out().replace(/\s+/g, ' ')).toContain(
    'A node started by the user has `lineageDepth` 1; each agent-created generation adds one',
  )
  expect(f.fetch).not.toHaveBeenCalled()
})

it('omits descriptions for fields outside a command’s output contract', () => {
  const command = defineCommand({
    path: ['sample'],
    summary: 'Read a sample',
    connect: false,
    render: {
      fields: ['title'],
      fieldDescriptions: { title: 'Sample title', lineageDepth: 'Hidden lineage description' },
    },
  })
  expect(help([command], ['sample'])).not.toContain('Hidden lineage description')
  const text = topicHelp('output', [command])!
  expect(text).toContain('Sample title')
  expect(text).not.toContain('Hidden lineage description')
  expect(text).not.toContain('lineageDepth')
})

it.each([
  ['node', 'update', 'note'],
  ['node', 'update', 'agent'],
  ['space', 'get'],
  ['space', 'list'],
  ['session', 'run-agent'],
  ['session', 'get'],
])('keeps lineage descriptions off %j help', async (...path) => {
  const f = identityFixture(false)
  expect(await run([...path, '--help'], f.io)).toBe(0)
  expect(f.out()).not.toContain('lineageDepth')
  expect(f.fetch).not.toHaveBeenCalled()
})

it('uses the correct article for an image in target errors', async () => {
  const f = identityFixture()
  f.values['node.get'] = { node: { ...node, kind: 'image', title: 'Diagram' } }
  f.values['agent.get'] = null
  expect(await run(['agent', 'get', '--node', who.nodeId], f.io)).toBe(1)
  expect(f.error().message).toBe('"Diagram" is an image, not an agent window.')
})

it('documents Full Access as a create-only choice with a Settings default', async () => {
  const f = identityFixture(false)
  expect(await run(['node', 'create', 'agent', '--help'], f.io)).toBe(0)
  // A boolean: --full-access turns it on, --no-full-access off, omitted follows Settings.
  expect(f.out()).toMatch(/--full-access {2,}Turn Full Access on \(--no-full-access: off\)/)
  expect(f.out()).toContain('omit to follow Settings')
  expect(f.out()).toMatchSnapshot()
  const update = identityFixture(false)
  expect(await run(['node', 'update', 'agent', '--help'], update.io)).toBe(0)
  expect(update.out()).not.toContain('--full-access')
})

it.each(['create', 'update'])('explains the size range for every node %s kind', async action => {
  const { NODE_MAX_SIZE_BY_KIND, NODE_MIN_SIZE_BY_KIND } =
    await import('../../../src/shared/types/nodeSizeLimits')
  const { resolveCanonicalNodeMaxSize, resolveCanonicalNodeMinSize } =
    await import('../../../src/contexts/workspace/domain/workspaceNodeSizing')
  for (const kind of ['note', 'terminal', 'agent', 'task', 'website'] as const) {
    const f = identityFixture(false)
    // eslint-disable-next-line no-await-in-loop
    expect(await run(['node', action, kind, '--help'], f.io)).toBe(0)
    expect(f.out()).toContain('More: opencove help selectors | placement |')
    const min = resolveCanonicalNodeMinSize(kind)
    const max = resolveCanonicalNodeMaxSize(kind)
    expect(min).toBe(NODE_MIN_SIZE_BY_KIND[kind])
    expect(max).toBe(NODE_MAX_SIZE_BY_KIND[kind])
    expect(f.out().replace(/\s+/g, ' ')).toContain(
      `${kind}: width ${min.width}–${max.width}, height ${min.height}–${max.height}`,
    )
    expect(f.fetch).not.toHaveBeenCalled()
  }
})
it('explains in the placement topic that out-of-range sizes are adjusted', async () => {
  const f = identityFixture(false)
  expect(await run(['help', 'placement'], f.io)).toBe(0)
  const text = f.out().replace(/\s+/g, ' ')
  expect(text).toContain("Sizes outside a kind's range are adjusted to fit")
  expect(text).toContain('inspect appliedFrame and frameAdjusted for the actual applied size')
  expect(f.fetch).not.toHaveBeenCalled()
})
it('explains node frame growth and unchanged membership in the canvas guide', async () => {
  const f = identityFixture(false)
  expect(await run(['skill', 'canvas'], f.io)).toBe(0)
  expect(f.out().replace(/\s+/g, ' ')).toContain(
    "`node update` geometry grows the node's Space and its ancestors in the same write; Spaces never shrink, other nodes stay where they are and membership stays unchanged.",
  )
})

it.each(['note', 'task'])(
  'help %s names the node verbs that move, copy and delete one',
  async noun => {
    const f = identityFixture(false)
    expect(await run(['help', noun], f.io)).toBe(0)
    expect(f.out()).toContain('Move, copy, delete: opencove node move|copy|delete')
  },
)

it('canvas focus --help shows the <name> form and the node and space forms', async () => {
  const f = identityFixture(false)
  expect(await run(['canvas', 'focus', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain('Usage: opencove canvas focus <name>')
  expect(f.out()).toMatch(/Commands:\n {2}node {3}.+\n {2}space {2}/)
})
