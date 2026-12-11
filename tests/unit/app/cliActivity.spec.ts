// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const entry = {
  at: '2026-01-01T00:00:00.000Z',
  operationId: 'plugin.install',
  class: 'configure',
  decision: 'denied',
  reason: 'operation_denied',
  nodeId: node.id,
  sessionId: 'session-123456',
  projectId: 'project-123456',
  target: {},
}

it('lists activity with resolved node filter and decision', async () => {
  const f = identityFixture()
  f.values['activity.list'] = { entries: [entry] }
  expect(
    await run(['activity', 'list', '--node', 'Shell', '--decision', 'denied', '-o', 'json'], f.io),
  ).toBe(0)
  expect(JSON.parse(f.out())).toEqual({ entries: [entry] })
  expect(f.requests.at(-1)).toMatchObject({
    id: 'activity.list',
    payload: { limit: 500, nodeId: node.id, decision: 'denied' },
  })
})

it('passes --limit and --operation to the Worker', async () => {
  const f = identityFixture()
  f.values['activity.list'] = { entries: [] }
  expect(
    await run(
      ['activity', 'list', '--operation', 'node.create', '--limit', '5', '-o', 'json'],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.at(-1)).toMatchObject({
    id: 'activity.list',
    payload: { limit: 5, operationId: 'node.create' },
  })
})

it('exits 5 before calling a Worker that lacks activity.list', async () => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: [] }
  expect(await run(['activity', 'list', '-o', 'json'], f.io)).toBe(5)
  expect(f.requests.some(r => r.id === 'activity.list')).toBe(false)
})
