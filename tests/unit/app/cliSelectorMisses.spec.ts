// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { retargetedCommand } from '../../../src/app/cli/core/selectorMisses'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const side = { ...space, id: 'space-side01', name: 'Side' }
const nodes = [
  { ...node, id: 'node-progress1', title: 'Progress', data: { kind: 'terminal' }, frame: {} },
  { ...node, id: 'node-review01', title: 'Review', spaceId: side.id },
  { ...node, id: 'node-notes001', kind: 'note', title: 'Notes', data: { kind: 'note', text: 'A' } },
  {
    ...node,
    id: 'node-notes002',
    kind: 'note',
    title: 'Notes',
    spaceId: side.id,
    data: { kind: 'note', text: 'B' },
  },
]

function fixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, side] }
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body))
    if (request.id === 'node.list' || request.id === 'node.get') {
      f.requests.push(request)
      const spaceId = request.payload.space?.spaceId
      const found = nodes.find(n => n.id === request.payload.nodeId)
      const body =
        request.id === 'node.list'
          ? {
              ok: true,
              value: {
                projectId: project.id,
                nodes: nodes.filter(n => !spaceId || n.spaceId === spaceId),
              },
            }
          : found
            ? { ok: true, value: { node: found } }
            : { ok: false, error: { code: 'node.not_found' } }
      return new Response(JSON.stringify(body))
    }
    return fetch(url, init)
  }
  return f
}

describe('a selector that matches nothing names the scope and leads to the right command', () => {
  it.each([
    {
      argv: ['node', 'get', 'Progres'],
      message: 'No node titled "Progres" in project "Project".',
      candidate: { id: 'node-progress1', kind: 'terminal', title: 'Progress', space: 'Main' },
      next: ['opencove node get node-progress1', 'opencove tree'],
    },
    {
      argv: ['node', 'delete', '--node', 'Progres'],
      message: 'No node titled "Progres" in project "Project". Nothing was changed.',
      candidate: { id: 'node-progress1', kind: 'terminal', title: 'Progress', space: 'Main' },
      // A fuzzy guess on a write: read it first, then preview the write; never the write itself.
      next: [
        'opencove node get --node node-progress1',
        'opencove node delete --node node-progress1 --dry-run',
        'opencove tree',
      ],
    },
    {
      argv: ['space', 'get', '--space=Mian'],
      message: 'No Space named "Mian" in project "Project".',
      candidate: { id: space.id, name: 'Main' },
      next: [`opencove space get --space=${space.id}`, 'opencove tree'],
    },
    {
      argv: ['project', 'get', '--project', 'Projet'],
      message: 'No project named "Projet".',
      candidate: { id: project.id, name: 'Project' },
      next: [`opencove project get --project ${project.id}`, 'opencove project list'],
    },
  ])('$argv', async ({ argv, message, candidate, next }) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(1)
    const error = f.error()
    expect(error.message).toBe(message)
    expect(error.candidates).toEqual([candidate])
    expect(error.next).toEqual(next)
    expect(error.details).toBeUndefined()
    expect(f.requests.some(r => r.id === 'node.delete')).toBe(false)
  })

  it('offers no rebuilt command when several names are near', async () => {
    const f = fixture()
    expect(await run(['node', 'get', '--node', 'Note'], f.io)).toBe(1)
    expect(f.error().candidates.map((c: { id: string }) => c.id)).toEqual([
      'node-notes001',
      'node-notes002',
    ])
    expect(f.error().next).toEqual(['opencove tree'])
  })

  it('says where a match outside the Space is and offers the command with that Space', async () => {
    const f = fixture()
    expect(await run(['node', 'get', '--node', 'Review', '--space', 'Main'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'node.not_found',
      message: 'No node titled "Review" in Space "Main". It is in Space "Side".',
      candidates: [{ id: 'node-review01', kind: 'terminal', title: 'Review', space: 'Side' }],
      next: [
        `opencove node get --node node-review01 --space ${side.id}`,
        `opencove node list --space ${space.id}`,
      ],
    })
  })
})

describe('an ambiguous selector prints its candidates once', () => {
  it('names each candidate compactly and offers the command per ID', async () => {
    const f = fixture()
    expect(await run(['node', 'update', 'note', '--node', 'Notes', '--text', 'x'], f.io)).toBe(6)
    const error = f.error()
    expect(error.details).toBeUndefined()
    expect(error.message).toBe('2 nodes match "Notes". Nothing was changed.')
    expect(error.candidates).toEqual([
      { id: 'node-notes001', kind: 'note', title: 'Notes', space: 'Main', preview: 'A' },
      { id: 'node-notes002', kind: 'note', title: 'Notes', space: 'Side', preview: 'B' },
    ])
    expect(error.next).toEqual([
      'opencove node update note --node node-notes001 --text x',
      'opencove node update note --node node-notes002 --text x',
    ])
    expect(f.requests.some(r => r.id === 'node.update')).toBe(false)
  })
})

describe('retargetedCommand', () => {
  const target = { option: 'node', selector: 'Notes' }
  it.each([
    [['node', 'get', '--node', 'Notes'], 'opencove node get --node n1'],
    [['node', 'get', '--node=Notes'], 'opencove node get --node=n1'],
    [['node', 'get', 'Notes'], 'opencove node get n1'],
    [
      ['note', 'create', '--title', 'Notes', '--node', 'Notes'],
      'opencove note create --title Notes --node n1',
    ],
    [['x', 'Notes', 'Notes'], undefined],
  ])('%j', (argv, expected) => {
    expect(retargetedCommand(argv, target, 'n1')).toBe(expected)
  })
  it('drops the words after the selector that complete the matched title', () => {
    const guess = { ...target, selector: 'Write', label: 'Write docs' }
    // "node delete Write docs": the title was written without quotes.
    expect(retargetedCommand(['node', 'delete', 'Write', 'docs', '--dry-run'], guess, 'n1')).toBe(
      'opencove node delete n1 --dry-run',
    )
    expect(
      retargetedCommand(
        ['node', 'get', '--node', 'write', 'DOCS'],
        { ...guess, selector: 'write' },
        'n1',
      ),
    ).toBe('opencove node get --node n1')
    // Words that do not complete the title are the caller's: they stay.
    expect(retargetedCommand(['node', 'delete', 'Write', 'now'], guess, 'n1')).toBe(
      'opencove node delete n1 now',
    )
    expect(retargetedCommand(['node', 'delete', 'Write', '--', 'docs'], guess, 'n1')).toBe(
      'opencove node delete n1 -- docs',
    )
  })
  it('sets, replaces and drops scope options', () => {
    expect(
      retargetedCommand(
        ['node', 'get', '--node', 'Notes', '--space', 'Main'],
        { ...target, scope: { space: 's2' } },
        'n1',
      ),
    ).toBe('opencove node get --node n1 --space s2')
    expect(
      retargetedCommand(
        ['node', 'get', '--node', 'Notes', '--space=Main'],
        { ...target, scope: { space: null } },
        'n1',
      ),
    ).toBe('opencove node get --node n1')
    expect(
      retargetedCommand(
        ['node', 'get', '--node', 'Notes'],
        { ...target, scope: { project: 'p 2' } },
        'n1',
      ),
    ).toBe("opencove node get --node n1 --project 'p 2'")
  })
})
