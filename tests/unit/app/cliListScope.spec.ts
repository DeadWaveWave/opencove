// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { sendBatchesForTests } from '../../../src/app/cli/commands/nodeDelete'
import { countElsewhere, scopeFooter } from '../../../src/app/cli/commands/listScope'
import { CliError } from '../../../src/app/cli/core/errors'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const otherSpace = { id: 'space-999999', name: 'Review' }
const run0 = { sessionId: null, exitCode: 0, startedAt: null, endedAt: null, command: null }
const item = (id: string, kind: string, spaceId: string | null, extra: object = {}) => ({
  ...node,
  id,
  kind,
  title: `Item ${id}`,
  spaceId,
  ...(kind === 'terminal' ? { terminal: { state: 'exited', ...run0 } } : {}),
  ...extra,
})
const caller = { ...node, terminal: { ...run0, state: 'running', exitCode: null } }
const all = [
  caller,
  item('note-a', 'note', space.id, { title: 'Progress' }),
  item('note-b', 'note', otherSpace.id, { title: 'progress' }),
  item('note-r', 'note', null),
  item('term-a', 'terminal', space.id, { spawnedBy: node.id }),
  item('term-b', 'terminal', otherSpace.id),
  item('task-a', 'task', space.id, { data: { kind: 'task', status: 'done' } }),
  item('task-b', 'task', otherSpace.id, { data: { kind: 'task', status: 'todo' } }),
]

/** A fixture whose node.list answers like the Worker: by Space, or by project. */
function scopedFixture(nodes: object[] = all) {
  const f = identityFixture()
  const original = f.io.fetch
  f.values['space.get'] = { projectId: project.id, space }
  f.io.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (body?.id !== 'node.list') {
      return original(url, init)
    }
    f.requests.push(body)
    const p = body.payload as { kind?: string; space?: { spaceId: string }; projectId?: string }
    const spaceId = p.space?.spaceId ?? null
    const listed = (nodes as Array<{ kind: string; spaceId: string | null }>)
      .filter(entry => !p.kind || entry.kind === p.kind)
      .filter(entry => spaceId === null || entry.spaceId === spaceId)
    return new Response(
      JSON.stringify({
        ok: true,
        value: { projectId: project.id, spaceId, revision: 7, nodes: listed },
      }),
    )
  }) as typeof fetch
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent, json: () => JSON.parse(f.out()) }
}

describe('list scope', () => {
  it('node list names its Space and counts matches elsewhere in the project', async () => {
    const f = scopedFixture()
    expect(await run(['node', 'list', '--kind', 'note'], f.io)).toBe(0)
    const out = f.json()
    expect(out.nodes.map((n: { id: string }) => n.id)).toEqual(['note-a'])
    expect(out.scope).toEqual({
      project: { id: project.id, name: project.name },
      space: { id: space.id, name: space.name },
    })
    expect(out.elsewhere).toBe(2)
  })

  it('--project @self covers the whole project with nothing elsewhere', async () => {
    const f = scopedFixture()
    expect(await run(['node', 'list', '--kind', 'note', '--project', '@self'], f.io)).toBe(0)
    const out = f.json()
    expect(out.nodes).toHaveLength(3)
    expect(out.scope).toEqual({ project: { id: project.id, name: project.name }, space: null })
    expect(out.elsewhere).toBe(0)
    expect(f.sent('node.list')).toHaveLength(1)
  })

  it('--root-canvas names the root canvas and counts the Spaces as elsewhere', async () => {
    const f = scopedFixture()
    expect(await run(['node', 'list', '--kind', 'note', '--root-canvas'], f.io)).toBe(0)
    const out = f.json()
    expect(out.nodes.map((n: { id: string }) => n.id)).toEqual(['note-r'])
    expect(out.scope).toMatchObject({ space: null, rootCanvas: true })
    expect(out.elsewhere).toBe(2)
  })

  it('--title matches exactly, in any case, in and out of scope', async () => {
    const f = scopedFixture()
    expect(await run(['node', 'list', '--title', 'PROGRESS'], f.io)).toBe(0)
    const out = f.json()
    expect(out.nodes.map((n: { id: string }) => n.id)).toEqual(['note-a'])
    expect(out.elsewhere).toBe(1)
  })

  it('scope and elsewhere survive --fields projection as envelope fields', async () => {
    const f = scopedFixture()
    expect(await run(['note', 'list', '--fields', 'id'], f.io)).toBe(0)
    expect(f.json()).toMatchObject({
      nodes: [{ id: 'note-a' }],
      scope: { space: { name: 'Main' } },
      elsewhere: 2,
    })
  })

  it('-o table prints one footer line with the scope and what it left out', async () => {
    const f = scopedFixture()
    expect(await run(['note', 'list', '-o', 'table'], f.io)).toBe(0)
    expect(f.out().trimEnd().split('\n').at(-1)).toBe(
      '1 note in Main · 2 more elsewhere in this project (--project @self)',
    )
  })

  it('task list --status counts only matching tasks elsewhere', async () => {
    const f = scopedFixture()
    expect(await run(['task', 'list', '--status', 'todo'], f.io)).toBe(0)
    expect(f.json()).toMatchObject({ nodes: [], elsewhere: 1 })
  })

  it('terminal list defaults to the caller Space like node list', async () => {
    const f = scopedFixture()
    expect(await run(['terminal', 'list'], f.io)).toBe(0)
    expect(f.sent('node.list')[0]).toMatchObject({ space: { spaceId: space.id } })
    const out = f.json()
    expect(out.terminals.map((t: { id: string }) => t.id)).toEqual([node.id, 'term-a'])
    expect(out.scope.space).toEqual({ id: space.id, name: space.name })
    expect(out.elsewhere).toBe(1)
  })

  it('a caller outside every Space gets the project', async () => {
    const f = scopedFixture()
    f.values['node.get'] = { node: { ...node, spaceId: null } }
    expect(await run(['terminal', 'list'], f.io)).toBe(0)
    expect(f.sent('node.list')[0]).toEqual({ kind: 'terminal', projectId: project.id })
    expect(f.json()).toMatchObject({ scope: { space: null }, elsewhere: 0 })
  })

  it('agent list keeps its Space default and counts live agents elsewhere', async () => {
    const f = scopedFixture()
    const viaFixture = f.io.fetch
    f.io.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id !== 'agent.list') {
        return viaFixture(url, init)
      }
      f.requests.push(body)
      const agents = [
        { nodeId: 'agent-a', sessionId: 's-a', state: 'idle' },
        ...(body.payload.spaceId ? [] : [{ nodeId: 'agent-b', sessionId: 's-b', state: 'idle' }]),
      ]
      return new Response(JSON.stringify({ ok: true, value: { epoch: 'e', seq: 1, agents } }))
    }) as typeof fetch
    expect(await run(['agent', 'list'], f.io)).toBe(0)
    expect(f.sent('agent.list')[0]).toMatchObject({ spaceId: space.id })
    expect(f.json()).toMatchObject({
      agents: [{ nodeId: 'agent-a' }],
      scope: { space: { id: space.id, name: space.name } },
      elsewhere: 1,
    })
  })

  it('footer and elsewhere helpers', () => {
    expect(countElsewhere([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }])).toBe(1)
    expect(
      scopeFooter(
        { scope: { project: { id: 'p', name: 'Lab' }, space: null }, elsewhere: 0 },
        2,
        'terminal',
      ),
    ).toBe('2 terminals in project Lab')
    expect(scopeFooter({}, 1, 'node')).toBeUndefined()
  })
})

describe('node delete filter form', () => {
  it('defaults to the caller Space, reports scope, elsewhere and createdByYou', async () => {
    const f = scopedFixture()
    f.values['node.delete'] = {
      changed: 1,
      failed: 0,
      dryRun: true,
      requiresIncludingSelf: false,
      revision: 7,
      results: [
        { target: 'term-a', ok: true, changed: true, node: { id: 'term-a', kind: 'terminal' } },
      ],
      warnings: [],
    }
    expect(
      await run(
        ['node', 'delete', '--kind', 'terminal', '--state', 'exited', '--all', '--dry-run'],
        f.io,
      ),
    ).toBe(0)
    expect(f.sent('node.list')[0]).toEqual({
      kind: 'terminal',
      space: { kind: 'spaceId', spaceId: space.id },
    })
    // One match takes the one-node form (released Workers accept it); the result stays bulk.
    expect(f.sent('node.delete')).toEqual([
      {
        nodeId: 'term-a',
        dryRun: true,
        expectedKinds: ['terminal'],
        expectedState: 'exited',
        expectedSpaceIds: [space.id],
      },
    ])
    expect(f.json()).toMatchObject({
      dryRun: true,
      changed: 1,
      revision: 7,
      scope: { space: { id: space.id } },
      elsewhere: 1,
      results: [{ target: 'term-a', createdByYou: true }],
    })
  })

  it('--title and --spawned-by select like node list; an empty match keeps the revision', async () => {
    const f = scopedFixture()
    expect(
      await run(['node', 'delete', '--title', 'nothing here', '--project', '@self', '--all'], f.io),
    ).toBe(0)
    expect(f.sent('node.delete')).toEqual([])
    expect(f.json()).toMatchObject({ changed: 0, failed: 0, revision: 7, results: [] })
  })

  it('refuses --state when the Worker reports no terminal run records', async () => {
    const f = scopedFixture([item('old', 'terminal', space.id, { terminal: undefined })])
    expect(
      await run(['node', 'delete', '--kind', 'terminal', '--state', 'unknown', '--all'], f.io),
    ).toBe(5)
    expect(f.sent('node.delete')).toEqual([])
    const g = scopedFixture([item('old', 'terminal', space.id, { terminal: undefined })])
    expect(await run(['node', 'list', '--kind', 'terminal', '--state', 'unknown'], g.io)).toBe(5)
  })
})

describe('node delete batches', () => {
  const ok = (ids: string[]) => ({
    changed: ids.length,
    failed: 0,
    dryRun: false,
    requiresIncludingSelf: false,
    revision: 3,
    results: ids.map(target => ({ target, ok: true, changed: true })),
    warnings: [],
  })

  it('keeps the committed batch and reports the failing and unsent ones as failed rows', async () => {
    let call = 0
    const parts = await sendBatchesForTests([['a'], ['b'], ['c']], async ids => {
      call += 1
      if (call === 2) {
        throw new CliError('persistence.revision_conflict', 1, 'The canvas changed.')
      }
      return ok(ids)
    })
    expect(call).toBe(2)
    const rows = parts.flatMap(part => part.results)
    expect(rows).toEqual([
      { target: 'a', ok: true, changed: true },
      {
        target: 'b',
        ok: false,
        changed: false,
        error: { code: 'persistence.revision_conflict', message: 'The canvas changed.' },
      },
      expect.objectContaining({
        target: 'c',
        ok: false,
        changed: false,
        error: expect.objectContaining({ code: 'node.delete_not_sent' }),
      }),
    ])
  })

  it('rethrows when the first batch fails: nothing was deleted', async () => {
    await expect(
      sendBatchesForTests([['a'], ['b']], async () => {
        throw new CliError('persistence.revision_conflict', 1, 'The canvas changed.')
      }),
    ).rejects.toMatchObject({ code: 'persistence.revision_conflict' })
  })

  it('exits 1 with the merged result when a later batch fails', async () => {
    const f = scopedFixture(
      Array.from({ length: 51 }, (_, i) => item(`t-${i}`, 'terminal', space.id)),
    )
    let deletes = 0
    const viaFixture = f.io.fetch
    f.io.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (body?.id === 'node.delete') {
        deletes += 1
        f.requests.push(body)
        return new Response(
          JSON.stringify(
            deletes === 1
              ? { ok: true, value: ok(body.payload.nodeIds) }
              : {
                  ok: false,
                  error: { code: 'persistence.revision_conflict', debugMessage: 'changed' },
                },
          ),
        )
      }
      return viaFixture(url, init)
    }) as typeof fetch
    expect(
      await run(['node', 'delete', '--kind', 'terminal', '--all', '--including-self'], f.io),
    ).toBe(1)
    expect(f.json()).toMatchObject({ changed: 50, failed: 1, revision: 3 })
  })
})
