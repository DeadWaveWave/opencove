// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'

const converted = {
  changed: true,
  revision: 3,
  from: 'note',
  node: { id: 'node-123456', kind: 'task', title: 'Review', data: { kind: 'task' } },
  warnings: [],
}

it('sends one node.convert with the selected note, kind and task fields', async () => {
  const f = identityFixture()
  f.values['node.convert'] = converted
  expect(
    await run(
      [
        'node',
        'convert',
        '--node',
        'node-123456',
        '--kind',
        'task',
        '--priority',
        'high',
        '--status',
        'doing',
        '--title',
        'Login review',
        '--dry-run',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.filter(request => request.id === 'node.convert')).toEqual([
    {
      kind: 'command',
      id: 'node.convert',
      payload: {
        nodeId: 'node-123456',
        to: 'task',
        priority: 'high',
        status: 'doing',
        title: 'Login review',
        dryRun: true,
      },
    },
  ])
  // A dry run prints dryRun first; the values are the Worker's.
  expect(JSON.parse(f.out())).toEqual({ dryRun: true, ...converted })
})

it('refuses an unsupported kind before connecting and names what is supported', async () => {
  const f = identityFixture()
  expect(await run(['node', 'convert', '--node', 'node-123456', '--kind', 'website'], f.io)).toBe(2)
  expect(f.requests).toEqual([])
  expect(f.error()).toMatchObject({
    code: 'cli.usage',
    message: 'Invalid --kind "website": expected one of task',
  })
})

it('refuses an invalid priority before connecting', async () => {
  const f = identityFixture()
  expect(
    await run(
      ['node', 'convert', '--node', 'node-123456', '--kind', 'task', '--priority', 'max'],
      f.io,
    ),
  ).toBe(2)
  expect(f.requests).toEqual([])
})

it('names what the node is before the conversion in the dry-run sentence', async () => {
  const f = identityFixture()
  f.values['node.convert'] = converted
  expect(await run(['node', 'convert', 'node-123456', '--dry-run'], f.io)).toBe(0)
  expect(f.err()).toContain('Dry run: would convert note into task "Review". Nothing was changed.')
})
