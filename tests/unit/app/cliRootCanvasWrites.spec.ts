// @vitest-environment node
/**
 * Where the filter form of a set write looks: the caller's own container. A caller inside a
 * Space selects in that Space; a caller outside every Space selects on the root canvas only,
 * never the whole project, which takes an explicit --project. Lists keep their own default. A
 * wider match is offered as a preview, never as a ready-to-run write.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { withIncludingSelfNext } from '../../../src/app/cli/core/includingSelf'
import { CliError } from '../../../src/app/cli/core/errors'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'
import { identityFixture, node, project, space, who } from './cliIdentity.helpers'

const review = { ...space, id: 'space-review1', name: 'Review' }
const frame = { x: 0, y: 0, width: 200, height: 160 }
const item = (id: string, title: string, kind: string, spaceId: string | null) => ({
  ...node,
  id,
  title,
  kind,
  spaceId,
  data: { kind },
  frame,
})

function world({ root = false, nodes = [] as ReturnType<typeof item>[] } = {}) {
  const f = identityFixture()
  const caller = item(node.id, node.title, 'agent', root ? null : space.id)
  const all = [caller, ...nodes]
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  f.values['node.move'] = { changed: true, revision: 4, nodes: [], spaces: [], warnings: [] }
  if (root) {
    f.values['system.whoami'] = { ...who, spaceId: null }
    delete f.io.env.OPENCOVE_SPACE_ID
  }
  const fallback = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify(value))
    }
    const p = request?.payload ?? {}
    if (request?.id === 'node.list') {
      const spaceId = p.space?.spaceId
      return answer({
        ok: true,
        value: {
          projectId: project.id,
          spaceId: spaceId ?? null,
          revision: 3,
          nodes: all.filter(
            n => (!spaceId || n.spaceId === spaceId) && (!p.kind || n.kind === p.kind),
          ),
        },
      })
    }
    if (request?.id === 'node.get') {
      const found = all.find(n => n.id === p.nodeId)
      return answer(
        found
          ? { ok: true, value: { node: found } }
          : { ok: false, error: { code: 'node.not_found' } },
      )
    }
    if (request?.id === 'node.update') {
      return answer({
        ok: true,
        value: { changed: true, revision: 4, node: all.find(n => n.id === p.nodeId) },
      })
    }
    return fallback(url, init)
  }
  return f
}
const notes = [
  item('note-main01', 'A', 'note', space.id),
  item('note-revw01', 'B', 'note', review.id),
  item('note-root01', 'C', 'note', null),
  item('note-dash01', '--dry-run', 'note', review.id),
]

const sent = (f: ReturnType<typeof world>, id: string) =>
  f.requests.filter(r => r.id === id).map(r => r.payload)
const selected = (f: ReturnType<typeof world>) => {
  const out = JSON.parse(f.out())
  return [
    ...(out.results ?? []).map((row: { target: string }) => row.target),
    ...sent(f, 'node.move').flatMap(p => p.nodeIds as string[]),
  ]
}
const projectScope = { id: project.id, name: project.name }

const setWrites = [
  ['node', 'delete', '--kind', 'note', '--all', '--dry-run'],
  ['node', 'move', '--kind', 'note', '--all', '--to', 'Review', '--dry-run'],
  ['node', 'update', '--kind', 'note', '--all', '--color', 'green', '--dry-run'],
]

describe("the filter form of a set write selects in the caller's own container", () => {
  it.each(setWrites)('inside Space Main: %s %s', async (...argv) => {
    const f = world({ nodes: notes })
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, 'node.list')[0]).toMatchObject({
      kind: 'note',
      space: { kind: 'spaceId', spaceId: space.id },
    })
    expect(selected(f)).toEqual(['note-main01'])
    expect(JSON.parse(f.out()).scope).toEqual({
      project: projectScope,
      space: { id: space.id, name: space.name },
    })
  })

  it.each(setWrites)('on the root canvas: %s %s', async (...argv) => {
    const f = world({ root: true, nodes: notes })
    expect(await run(argv, f.io)).toBe(0)
    // The project is read; only the nodes outside every Space are selected from it.
    expect(sent(f, 'node.list')[0]).toEqual({ kind: 'note', projectId: project.id })
    expect(selected(f)).toEqual(['note-root01'])
    expect(JSON.parse(f.out())).toMatchObject({
      scope: { project: projectScope, space: null, rootCanvas: true },
      elsewhere: 3,
    })
  })

  it('on the root canvas, --project selects the whole project', async () => {
    const f = world({ root: true, nodes: notes })
    const argv = ['node', 'delete', '--kind', 'note', '--all', '--dry-run', '--project', '@self']
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, 'node.delete')[0].nodeIds).toEqual([
      'note-main01',
      'note-revw01',
      'note-root01',
      'note-dash01',
    ])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ scope: { project: projectScope, space: null }, elsewhere: 0 })
    expect(out.scope.rootCanvas).toBeFalsy()
  })

  it('on the root canvas, --space Main selects that Space', async () => {
    const f = world({ root: true, nodes: notes })
    const argv = ['node', 'delete', '--kind', 'note', '--all', '--dry-run', '--space', 'Main']
    expect(await run(argv, f.io)).toBe(0)
    expect(sent(f, 'node.list')[0]).toMatchObject({ space: { spaceId: space.id } })
    expect(selected(f)).toEqual(['note-main01'])
    expect(JSON.parse(f.out()).scope.space).toEqual({ id: space.id, name: space.name })
  })

  it('node list on the root canvas still lists the whole project', async () => {
    const f = world({ root: true, nodes: notes })
    expect(await run(['node', 'list', '--kind', 'note'], f.io)).toBe(0)
    const out = JSON.parse(f.out())
    expect(out.nodes.map((n: { id: string }) => n.id)).toEqual([
      'note-main01',
      'note-revw01',
      'note-root01',
      'note-dash01',
    ])
    expect(out).toMatchObject({ scope: { project: projectScope, space: null }, elsewhere: 0 })
    expect(out.scope.rootCanvas).toBeFalsy()
  })
})

describe('a wider match is offered as a preview', () => {
  it('nothing on the root canvas, a match in the project: the project-wide dry run', async () => {
    const f = world({ root: true, nodes: notes })
    expect(await run(['node', 'delete', '--kind', 'note', '--title', 'B', '--all'], f.io)).toBe(0)
    expect(sent(f, 'node.delete')).toEqual([])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 0, scope: { rootCanvas: true }, elsewhere: 1 })
    expect(out.next).toEqual([
      'opencove node delete --kind note --title B --all --project "@self" --dry-run',
    ])
    const words = decodeShellWords(out.next[0])!
    expect(words.at(-1)).toBe('--dry-run')
    expect(words).toContain('--project')
    expect(f.err()).toContain(
      'Nothing matched on the root canvas; 1 match elsewhere in this project.',
    )
  })

  it('a title that reads as an option stays the --title value', async () => {
    const f = world({ nodes: notes })
    expect(
      await run(['node', 'delete', '--kind', 'note', '--title', '--dry-run', '--all'], f.io),
    ).toBe(0)
    expect(sent(f, 'node.delete')).toEqual([])
    const out = JSON.parse(f.out())
    expect(out).toMatchObject({ changed: 0, dryRun: false, elsewhere: 1 })
    expect(out.next).toEqual([
      'opencove node delete --kind note --title=--dry-run --all --project "@self" --dry-run',
    ])
    const words = decodeShellWords(out.next[0])!
    expect(words).toContain('--title=--dry-run')
    expect(words.at(-1)).toBe('--dry-run')
  })

  it('node move --root-canvas without --all is answered with one --root-canvas', async () => {
    const f = world({ nodes: notes })
    expect(await run(['node', 'move', '--kind', 'note', '--root-canvas'], f.io)).toBe(2)
    expect(f.error().next).toEqual(['opencove node move --kind note --root-canvas --all --dry-run'])
    expect(decodeShellWords(f.error().next[0])!.filter(w => w === '--root-canvas')).toHaveLength(1)
    expect(f.requests).toEqual([])
  })
})

describe('--including-self goes before a -- separator', () => {
  const refusal = {
    ok: false,
    error: {
      code: 'common.invalid_input',
      debugMessage: 'The selection contains your own node. Nothing was changed.',
      details: { reason: 'including_self_required', nodeId: node.id },
    },
  }

  it.each([
    [['node', 'delete', '--', node.id], `opencove node delete --including-self -- ${node.id}`],
    [['node', 'delete', '--', '@self'], 'opencove node delete --including-self -- "@self"'],
    [
      ['node', 'delete', '--node', '@self', '--'],
      'opencove node delete --node "@self" --including-self --',
    ],
  ])('%j', async (argv, line) => {
    const f = identityFixture()
    const original = f.io.fetch
    f.io.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null
      return body?.id === 'node.delete'
        ? new Response(JSON.stringify(refusal))
        : original(url, init)
    }
    expect(await run(argv, f.io)).toBe(2)
    expect(f.error()).toMatchObject({ code: 'common.invalid_input' })
    expect(f.error().next[0]).toBe(line)
  })

  it('the exported helper puts the flag before -- and leaves the rest as written', () => {
    const error = new CliError('common.invalid_input', 2, 'refused', undefined, {
      reason: 'including_self_required',
    })
    expect(withIncludingSelfNext(error, ['agent', 'stop', '--', '--all']).next).toEqual([
      'opencove agent stop --including-self -- --all',
    ])
    expect(withIncludingSelfNext(error, ['agent', 'stop', '--node', 'x']).next).toEqual([
      'opencove agent stop --node x --including-self',
    ])
  })
})
