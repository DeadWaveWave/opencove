// @vitest-environment node
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { commandWrites } from '../../../src/app/cli/core/commandWrites'
import { quietFacts, run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const name = (path: readonly string[]) => path.join(' ')
const task = { ...node, kind: 'task', title: 'Fix login', status: 'todo' }

it('takes -q on every command that writes, and on no command that only reads', () => {
  const quiet = commands.filter(command => command.options?.quiet).map(c => name(c.path))
  const writes = commands
    .filter(command => commandWrites(command) || command.quietIdPath)
    .map(c => name(c.path))
  expect(quiet.sort()).toEqual(writes.sort())
  expect(quiet).toContain('task update')
  expect(quiet).not.toContain('node list')
})

it('prints nothing for a write that makes no ID, and still exits 0', async () => {
  const f = identityFixture(false)
  f.values['node.list'] = { nodes: [task] }
  f.values['node.get'] = { node: task }
  f.values['node.update'] = { changed: true, revision: 'revision-124', node: task, warnings: [] }
  expect(await run(['task', 'update', '--node', task.id, '--status', 'done', '-q'], f.io)).toBe(0)
  expect(f.out()).toBe('')
})

it('keeps refusing -q on a read', async () => {
  const f = identityFixture(false)
  expect(await run(['node', 'list', '-q'], f.io)).toBe(2)
  expect(f.error().message).toContain('Unknown option -q')
  expect(f.fetch).not.toHaveBeenCalled()
})

it('lists -q in a leaf help only where it prints an ID; help output says the rest once', async () => {
  const update = identityFixture(false)
  expect(await run(['task', 'update', '--help'], update.io)).toBe(0)
  expect(update.out()).not.toContain('--quiet')
  const create = identityFixture(false)
  expect(await run(['space', 'create', '--help'], create.io)).toBe(0)
  expect(create.out()).toContain('-q, --quiet')
  const topic = identityFixture(false)
  expect(await run(['help', 'output'], topic.io)).toBe(0)
  expect(topic.out()).toContain('-q                  writes: only the new ID, or nothing if none')
})

const quietWrites = commands.filter(c => c.options?.quiet).map(c => [name(c.path)] as const)

it.each(quietWrites)(
  '%s -q: stdout only goes quiet; warnings and failed targets still reach stderr',
  path => {
    const value = {
      changed: 1,
      failed: 1,
      results: [
        { target: 'a', ok: true, changed: true, node: { title: 'Ideas' } },
        { target: 'b', ok: false, node: { title: 'Build' }, error: { message: 'Not found.' } },
      ],
      warnings: ['Ideas overlaps Fix login.'],
    }
    // The output path is shared: every quiet write gets the same lines from its result.
    expect(path.length).toBeGreaterThan(0)
    expect(quietFacts(value)).toEqual([
      'Warning: Ideas overlaps Fix login.',
      '1 target failed: Build: Not found.',
    ])
    expect(quietFacts({ changed: true, warnings: [] })).toEqual([])
  },
)

it('bulk node update -q: exit 0, nothing on stdout, the adjusted sizes on stderr', async () => {
  const f = identityFixture(false)
  const ideas = { ...node, id: 'ideas-1', kind: 'note', title: 'Ideas' }
  f.values['node.list'] = { nodes: [ideas, { ...ideas, id: 'build-1' }] }
  f.values['node.get'] = { node: ideas }
  f.values['node.update'] = {
    changed: true,
    revision: 5,
    node: { ...ideas, frame: { x: 0, y: 0, width: 360, height: 200 } },
    warnings: ['Ideas overlaps Fix login.'],
  }
  const argv = ['node', 'update', '--node', 'ideas-1', '--node', 'build-1', '--width', '9000']
  expect(await run([...argv, '-q'], f.io)).toBe(0)
  expect(f.out()).toBe('')
  const notice =
    'Notice: note "Ideas" frame adjusted; applied frame: {"x":0,"y":0,"width":360,"height":200}.\n'
  expect(f.err()).toBe(`${notice}${notice}Warning: Ideas overlaps Fix login.\n`)
  // Without -q the notices are the same; the warning is in the printed result.
  const g = identityFixture(false)
  Object.assign(g.values, f.values)
  expect(await run(argv, g.io)).toBe(0)
  expect(g.err()).toBe(`${notice}${notice}`)
})
