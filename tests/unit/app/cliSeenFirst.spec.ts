// @vitest-environment node
/**
 * A write whose target is not what the caller named (a near-name guess, a title found only
 * outside where the caller looked, an exact ID outside the named --space) is shown first: the
 * read of the found node, then, when the command has --dry-run, the caller's command on that node
 * as a preview with one plain --dry-run, whatever the caller's own --dry-run said.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { ...space, id: 'space-review1', name: 'Review' }
const beta = { ...project, id: 'project-beta01', name: 'Beta' }
const archive = { ...space, id: 'space-archiv1', name: 'Archive' }
type World = { id: string; projectId: string; spaceId: string | null; kind: string; title: string }
const item = (id: string, title: string, spaceId: string | null, extra: Partial<World> = {}) => ({
  ...node,
  id,
  title,
  kind: 'note',
  spaceId,
  data: { kind: 'note', text: '' },
  frame: { x: 0, y: 0, width: 200, height: 160 },
  ...extra,
})
const nodes = [
  item(node.id, node.title, space.id, { kind: 'terminal' }),
  item('node-blocker', 'Blocker', space.id),
  item('node-brief01', 'Brief', space.id),
  item('b41ef000-0000-4000-8000-000000000002', 'Brief', review.id),
  item('node-anchor1', 'Anchor', review.id),
  item('4e907000-0000-4000-8000-000000000001', 'Report', review.id),
  item('node-betanot', 'Far', archive.id, { projectId: beta.id }),
]
const spacesOf: Record<string, object[]> = {
  [project.id]: [space, review],
  [beta.id]: [archive],
}

function world() {
  const f = identityFixture()
  f.values['project.list'] = { projects: [project, beta] }
  const fallback = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    const answer = (value: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify(value))
    }
    const p = request?.payload ?? {}
    if (request?.id === 'node.list') {
      const projectId = p.projectId ?? project.id
      const spaceId = p.space?.spaceId
      return answer({
        ok: true,
        value: {
          projectId,
          spaceId: spaceId ?? null,
          revision: 3,
          nodes: nodes.filter(
            n =>
              n.projectId === projectId &&
              (!spaceId || n.spaceId === spaceId) &&
              (!p.kind || n.kind === p.kind),
          ),
        },
      })
    }
    if (request?.id === 'node.get') {
      const found = nodes.find(n => n.id === p.nodeId)
      return answer(
        found
          ? { ok: true, value: { node: found } }
          : { ok: false, error: { code: 'node.not_found' } },
      )
    }
    if (request?.id === 'space.list') {
      const projectId = p.projectId ?? project.id
      return answer({ ok: true, value: { projectId, spaces: spacesOf[projectId] ?? [] } })
    }
    if (request?.id === 'space.get') {
      const entry = Object.entries(spacesOf).find(([, list]) =>
        list.some(s => (s as { id: string }).id === p.spaceId),
      )
      return answer(
        entry
          ? {
              ok: true,
              value: {
                projectId: entry[0],
                space: entry[1].find(s => (s as { id: string }).id === p.spaceId),
              },
            }
          : { ok: false, error: { code: 'space.not_found' } },
      )
    }
    return fallback(url, init)
  }
  return f
}

const words = (line: string) => decodeShellWords(line) ?? []
const writes = (f: ReturnType<typeof world>, id: string) => f.requests.filter(r => r.id === id)

describe('a near-name guess on a write is read first, then previewed', () => {
  it.each([[['--dry-run', 'false']], [['--dry-run=false']], [['--no-dry-run']], [[] as string[]]])(
    'node delete --node Blockr %j',
    async preview => {
      const f = world()
      expect(await run(['node', 'delete', '--node', 'Blockr', ...preview], f.io)).toBe(1)
      const error = f.error()
      expect(error.code).toBe('node.not_found')
      expect(error.hint).toBe('The match shown is a guess: the first next command reads it.')
      expect(error.next.slice(0, 2)).toEqual([
        'opencove node get --node node-blocker',
        'opencove node delete --node node-blocker --dry-run',
      ])
      expect(error.next.slice(2)).toEqual(['opencove tree'])
      for (const line of error.next as string[]) {
        expect(words(line)).not.toContain('false')
        expect(
          words(line).filter(word => word.startsWith('--') && word.includes('dry-run')),
        ).toEqual(line.startsWith('opencove node delete') ? ['--dry-run'] : [])
      }
      expect(writes(f, 'node.delete')).toEqual([])
    },
  )
})

describe('a match outside the --space the caller named is read first, then previewed', () => {
  it.each([
    {
      name: 'a title found only in another Space',
      argv: ['node', 'delete', '--node', 'Report', '--space', 'Main', '--dry-run', 'false'],
      id: '4e907000-0000-4000-8000-000000000001',
      own: 'opencove node delete',
      message:
        'No node titled "Report" in Space "Main". It is in Space "Review". Nothing was changed.',
    },
    {
      name: 'a title found only in another Space, on update',
      argv: ['node', 'update', '--node', 'Report', '--space', 'Main', '--title', 'Y'],
      id: '4e907000-0000-4000-8000-000000000001',
      own: 'opencove node update',
      message:
        'No node titled "Report" in Space "Main". It is in Space "Review". Nothing was changed.',
    },
    {
      name: 'an exact ID that lives in another Space',
      argv: ['node', 'delete', '--node', 'b41ef000-0000-4000-8000-000000000002', '--space', 'Main'],
      id: 'b41ef000-0000-4000-8000-000000000002',
      own: 'opencove node delete',
      message:
        'No node with ID "b41ef000-0000-4000-8000-000000000002" in Space "Main". It is in Space "Review". Nothing was changed.',
    },
    {
      name: 'an exact ID that lives in another Space, with --no-dry-run',
      argv: [
        'node',
        'delete',
        '--node',
        'b41ef000-0000-4000-8000-000000000002',
        '--space',
        'Main',
        '--no-dry-run',
      ],
      id: 'b41ef000-0000-4000-8000-000000000002',
      own: 'opencove node delete',
      message:
        'No node with ID "b41ef000-0000-4000-8000-000000000002" in Space "Main". It is in Space "Review". Nothing was changed.',
    },
  ])('$name', async ({ argv, id, own, message }) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(1)
    const error = f.error()
    expect(error).toMatchObject({ code: 'node.not_found', message })
    expect(error.next[0]).toBe(`opencove node get --node ${id}`)
    const repeats = (error.next as string[]).filter(line => line.startsWith(`${own} `))
    expect(repeats).toHaveLength(1)
    for (const line of repeats) {
      expect(words(line).at(-1)).toBe('--dry-run')
      expect(words(line).filter(word => word.includes('dry-run'))).toEqual(['--dry-run'])
      expect(words(line)).toContain(id)
      // The Space the caller excluded is not carried over: the match's own Space takes its place.
      expect(words(line)).not.toContain('Main')
      expect(words(line)).not.toContain(space.id)
      expect(words(line)).not.toContain('false')
    }
    expect(error.next).toContain(`opencove node list --space ${space.id}`)
    expect(writes(f, 'node.delete')).toEqual([])
    expect(writes(f, 'node.update')).toEqual([])
  })
})

describe('a write without --dry-run gets only reads', () => {
  it.each([
    {
      argv: ['note', 'append', '--node', 'Blockr', '--text', 'x'],
      next: ['opencove node get --node node-blocker', `opencove note list --project ${project.id}`],
    },
    {
      argv: ['note', 'append', '--node', 'Report', '--space', 'Main', '--text', 'x'],
      next: [
        'opencove node get --node 4e907000-0000-4000-8000-000000000001',
        `opencove note list --space ${space.id}`,
      ],
    },
    {
      argv: [
        'note',
        'append',
        '--node',
        '4e907000-0000-4000-8000-000000000001',
        '--space',
        'Main',
        '--text',
        'x',
      ],
      next: [
        'opencove node get --node 4e907000-0000-4000-8000-000000000001',
        `opencove node list --space ${space.id}`,
      ],
    },
  ])('$argv', async ({ argv, next }) => {
    const f = world()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error().code).toBe('node.not_found')
    expect(f.error().next).toEqual(next)
    expect(f.requests.some(r => r.id === 'node.update')).toBe(false)
  })
})

describe('node move --space without a destination answers with a preview of the move', () => {
  const hint = 'The next command previews that move: it looks the node up without --space.'

  it('offers --to with one --dry-run', async () => {
    const f = world()
    expect(await run(['node', 'move', '--node', 'Report', '--space', 'Review'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({ code: 'cli.usage', hint })
    expect(f.error().next).toHaveLength(1)
    expect(words(f.error().next[0])).toEqual([
      'opencove',
      'node',
      'move',
      '--node',
      'Report',
      '--to',
      'Review',
      '--dry-run',
    ])
    expect(f.requests).toEqual([])
  })

  it('keeps the --project the caller typed', async () => {
    const f = world()
    expect(
      await run(
        ['node', 'move', '--node', 'Report', '--space', 'Review', '--project', 'Beta'],
        f.io,
      ),
    ).toBe(2)
    expect(f.error().hint).toBe(hint)
    expect(f.error().next).toHaveLength(1)
    expect(words(f.error().next[0])).toEqual([
      'opencove',
      'node',
      'move',
      '--project',
      'Beta',
      '--node',
      'Report',
      '--to',
      'Review',
      '--dry-run',
    ])
  })
})

describe('node move --near is looked up in the destination, not in --space', () => {
  it.each([
    [['--node', 'Brief', '--space', 'Main']],
    [['--space', 'Main', '--title', 'Brief', '--all']],
  ])('node move %j --to Review --near Anchor', async selection => {
    const f = world()
    expect(
      await run(['node', 'move', ...selection, '--to', 'Review', '--near', 'Anchor'], f.io),
    ).toBe(0)
    expect(writes(f, 'node.move').map(r => r.payload)).toEqual([
      expect.objectContaining({
        nodeIds: ['node-brief01'],
        to: { kind: 'space', spaceId: review.id },
        placement: { kind: 'near', nodeId: 'node-anchor1' },
      }),
    ])
    // "Anchor" is in the destination only, and one list of the destination finds it.
    const destinationLists = writes(f, 'node.list').filter(({ payload }) => {
      const { space: listed } = payload as { space?: { spaceId?: string } }
      return listed?.spaceId === review.id
    })
    expect(destinationLists).toHaveLength(1)
  })
})

describe('a create whose --space exists only in another project', () => {
  it('is answered with reads only', async () => {
    const f = world()
    expect(await run(['node', 'create', 'note', '--title', 'X', '--space', 'Archive'], f.io)).toBe(
      1,
    )
    expect(f.error()).toMatchObject({
      code: 'space.not_found',
      message:
        'No Space named "Archive" in project "Project". It is in project "Beta". Nothing was changed.',
      next: [`opencove space get --space ${archive.id}`, 'opencove tree'],
    })
    expect(f.requests.some(r => r.id === 'node.create')).toBe(false)
  })
})
