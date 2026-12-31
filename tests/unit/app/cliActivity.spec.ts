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

it('marks previews in the table and keeps dryRun in JSON', async () => {
  const f = identityFixture()
  f.values['activity.list'] = {
    entries: [
      { ...entry, operationId: 'space.archive', decision: 'allowed', dryRun: true },
      { ...entry, operationId: 'space.archive', decision: 'allowed', outcome: 'ok' },
    ],
  }
  expect(await run(['activity', 'list', '-o', 'table'], f.io)).toBe(0)
  const [header, preview, real] = f.out().trimEnd().split('\n')
  // A dry run is not an ordinary write: its OUTCOME reads "dry run".
  expect(header).toMatch(/DECISION\s+OUTCOME\s+REASON\s+NODEID/)
  expect(preview).toMatch(/allowed\s+dry run\s+/)
  expect(real).toMatch(/allowed\s+ok\s+/)
})

it('shows an outcome it does not know as the Worker wrote it', async () => {
  const f = identityFixture()
  f.values['activity.list'] = {
    entries: ['unknown', 'of_a_newer_worker'].map(outcome => ({
      ...entry,
      operationId: 'node.create',
      decision: 'allowed',
      outcome,
    })),
  }
  expect(await run(['activity', 'list', '-o', 'table'], f.io)).toBe(0)
  const [, unknown, newer] = f.out().trimEnd().split('\n')
  expect(unknown).toMatch(/allowed\s+unknown\s/)
  expect(newer).toMatch(/allowed\s+of_a_newer_worker\s/)
})

it('says in the table why a call was refused', async () => {
  const f = identityFixture()
  f.values['activity.list'] = {
    entries: [
      {
        ...entry,
        operationId: 'terminal.send',
        decision: 'denied',
        reason: 'not_created_by_caller',
      },
      {
        ...entry,
        operationId: 'node.update',
        decision: 'allowed',
        outcome: 'ok',
        reason: undefined,
      },
    ],
  }
  expect(await run(['activity', 'list', '-o', 'table'], f.io)).toBe(0)
  const [header, refused, done] = f.out().trimEnd().split('\n')
  const at = header.indexOf('REASON')
  expect(refused.slice(at)).toMatch(/^not_created_by_caller\s/)
  expect(refused).toMatch(/denied\s+not_created_by_caller/)
  // An allowed call has no reason: the cell is empty, the columns stay aligned.
  expect(done.slice(at, at + 'not_created_by_caller'.length).trim()).toBe('')
})

it('shows what each write changed: from→to for a status or title, field names otherwise', async () => {
  const f = identityFixture()
  const done = {
    ...entry,
    operationId: 'node.update',
    decision: 'allowed',
    outcome: 'ok',
    target: { nodeId: 'task-1', title: 'Fix login' },
    changes: [{ field: 'status', from: 'doing', to: 'done' }],
  }
  const old = { ...entry, operationId: 'node.update', decision: 'allowed', outcome: 'ok' }
  const edited = { ...done, changes: [{ field: 'text' }, { field: 'frame' }] }
  f.values['activity.list'] = { entries: [done, edited, old] }
  expect(await run(['activity', 'list', '-o', 'table'], f.io)).toBe(0)
  const [header, status, fields, older] = f.out().trimEnd().split('\n')
  expect(header).toMatch(/TARGET\s+CHANGES$/)
  expect(status).toMatch(/Fix login\s+status doing→done$/)
  expect(fields).toMatch(/text, frame$/)
  // An entry an older Worker wrote has no changes: the cell is empty.
  expect(older).not.toMatch(/→/)
  const g = identityFixture()
  g.values['activity.list'] = { entries: [done] }
  expect(await run(['activity', 'list', '--fields', 'operationId,changes'], g.io)).toBe(0)
  expect(JSON.parse(g.out()).entries).toEqual([
    { operationId: 'node.update', changes: [{ field: 'status', from: 'doing', to: 'done' }] },
  ])
})

it('activity list --mine names the node filter that means it', async () => {
  const f = identityFixture()
  expect(await run(['activity', 'list', '--mine'], f.io)).toBe(2)
  expect(f.error().message).toBe(
    'Unknown option --mine for "opencove activity list": use --node @self.',
  )
  // @self is quoted as every next quotes it (PowerShell reads a bare @ as a splat).
  expect(f.error().next).toEqual(['opencove activity list --node "@self"'])
  expect(f.requests).toEqual([])
})

it('turns --since 2h or an ISO time into an ISO since filter', async () => {
  const f = identityFixture()
  f.values['activity.list'] = { entries: [] }
  const before = Date.now()
  expect(await run(['activity', 'list', '--since', '2h', '-o', 'json'], f.io)).toBe(0)
  const since = Date.parse((f.requests.at(-1)!.payload as { since: string }).since)
  expect(since).toBeGreaterThanOrEqual(before - 2 * 3_600_000 - 1000)
  expect(since).toBeLessThanOrEqual(Date.now() - 2 * 3_600_000 + 1000)

  expect(
    await run(['activity', 'list', '--since', '2026-01-02T03:04:05Z', '-o', 'json'], f.io),
  ).toBe(0)
  expect(f.requests.at(-1)).toMatchObject({ payload: { since: '2026-01-02T03:04:05.000Z' } })
})

it('refuses an unreadable --since before connecting', async () => {
  const f = identityFixture()
  expect(await run(['activity', 'list', '--since', 'yesterday', '-o', 'json'], f.io)).toBe(2)
  expect(f.requests).toEqual([])
})

it('shows what each call touched in the TARGET column: a title or name, else a short id', async () => {
  const f = identityFixture()
  f.values['activity.list'] = {
    entries: [
      {
        ...entry,
        operationId: 'node.update',
        target: { nodeId: 'node-abcdef123', title: 'Progress' },
      },
      { ...entry, operationId: 'space.archive', target: { spaceId: 'space-1', name: 'Review' } },
      {
        ...entry,
        operationId: 'node.delete',
        target: { nodeIds: ['n1', 'n2'], names: ['A', 'B'] },
      },
      { ...entry, operationId: 'node.move', target: { nodeId: 'node-abcdef123' } },
    ],
  }
  expect(await run(['activity', 'list', '-o', 'table'], f.io)).toBe(0)
  const [header, ...rows] = f.out().trimEnd().split('\n')
  expect(header).toMatch(/NODEID\s+TARGET\s+CHANGES$/)
  expect(rows.map(row => row.split(/\s{2,}/).at(-1))).toEqual([
    'Progress',
    'Review',
    'A, B',
    'node-abc',
  ])
})

it('--mine is offered as --node @self only inside OpenCove and only when it means yes', async () => {
  const person = identityFixture(false)
  expect(await run(['activity', 'list', '--mine'], person.io)).toBe(2)
  expect(person.error().next).toEqual(['opencove activity list --help'])
  for (const no of [['--mine', 'false'], ['--mine=false']]) {
    const f = identityFixture()
    expect(await run(['activity', 'list', ...no], f.io)).toBe(2)
    expect(JSON.stringify(f.error())).not.toContain('@self')
  }
})
