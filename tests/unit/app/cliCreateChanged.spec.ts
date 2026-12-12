// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

/** A create or append is a write: its result says it changed something, or would (dryRun). */
it.each([
  [['space', 'create', '--name', 'Review'], {}],
  [['space', 'create', '--name', 'Review', '--move', 'Shell'], {}],
  [['space', 'create', '--name', 'Review', '--dry-run'], { dryRun: true }],
  [['space', 'create', '--name', 'Review', '--in', '@self'], {}],
  [['space', 'create', '--name', 'Review', '--in', '@self', '--dry-run'], { dryRun: true }],
  [['node', 'create', 'note', '--text', 'Progress'], {}],
  [['task', 'run', '--task', node.id], {}],
  [['note', 'append', '--node', node.id, '--text', 'Done'], {}],
])('%j reports changed', async (argv, extra) => {
  const f = identityFixture()
  f.values['space.create'] = {
    ...(f.values['space.create'] as object),
    ...('dryRun' in extra ? { dryRun: true } : {}),
  }
  f.values['space.createChild'] = {
    projectId: 'project-123456',
    childSpace: { id: 'space-child', name: 'Review', rect: { x: 0, y: 0, width: 100, height: 80 } },
    movedNodeIds: [],
  }
  f.values['node.get'] = {
    node: { ...node, kind: 'task', data: { kind: 'task', requirement: 'Review' } },
  }
  f.values['node.list'] = { nodes: [{ ...node, kind: 'task' }] }
  f.values['note.append'] = { revision: 2, nodeId: node.id, appendedBytes: 4, totalBytes: 9 }
  expect(await run(argv, f.io), f.out()).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ changed: true, ...extra })
})

/** What automatic placement did sits beside the node: both lists can be selected. */
it('selects pushed and warnings of a create result', async () => {
  const pushed = [
    { id: 'space-2', kind: 'space', title: 'Side', from: { x: 0, y: 0 }, to: { x: 400, y: 0 } },
  ]
  const f = identityFixture()
  f.values['node.create'] = {
    ...(f.values['node.create'] as object),
    pushed,
    warnings: ['space_overlap'],
  }
  const argv = ['node', 'create', 'note', '--text', 'Progress', '--fields', 'id,pushed,warnings']
  expect(await run(argv, f.io), f.out()).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ pushed, warnings: ['space_overlap'] })
  // A create that pushed nothing and has no warnings simply lacks the key.
  const plain = identityFixture()
  expect(await run(argv, plain.io), plain.out()).toBe(0)
  expect(JSON.parse(plain.out())).not.toHaveProperty('warnings')
})
