// @vitest-environment node
/**
 * Selector answers that lead somewhere safe: a fuzzy guess is never a ready-to-run write, an
 * exact ID found in another Space is answered like a title found there, and a selector that names
 * one node kind (--task, agent --node, terminal --node, …) resolves among that kind only.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const side = { ...space, id: 'space-side01', name: 'Side' }
const review = { ...space, id: 'space-review1', name: 'Review' }
const app = { ...project, id: 'project-app001', name: 'App' }
const terminal = (id: string, title: string, extra: object = {}) => ({
  ...node,
  id,
  title,
  data: { kind: 'terminal' },
  frame: {},
  ...extra,
})
const nodes = [
  terminal('node-tests001', 'Tests'),
  terminal('node-docs0001', 'Docs'),
  terminal('node-review01', 'Reviewer', { kind: 'agent', data: { kind: 'agent' } }),
  terminal('node-agentfix', 'Fix login', { kind: 'agent', data: { kind: 'agent' } }),
  terminal('node-taskfix1', 'Fix login', {
    kind: 'task',
    data: { kind: 'task', requirement: 'Fix the login form' },
  }),
  terminal('node-notes001', 'Notes', { kind: 'note', data: { kind: 'note', text: 'A' } }),
  terminal('node-site0001', 'Docs site', { kind: 'website', data: { kind: 'website' } }),
  terminal('e15e0000-0000-4000-8000-000000000001', 'Elsewhere', { spaceId: side.id }),
  terminal('700c0000-0000-4000-8000-000000000001', 'Loose', { spaceId: null }),
  terminal('node-appnode', 'Far away', { projectId: app.id, spaceId: null }),
  terminal(node.id, node.title),
]

function fixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, side, review] }
  f.values['project.list'] = { projects: [project, app] }
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    if (request?.id === 'node.list' || request?.id === 'node.get') {
      f.requests.push(request)
      const spaceId = request.payload.space?.spaceId
      const found = nodes.find(n => n.id === request.payload.nodeId)
      const body =
        request.id === 'node.list'
          ? {
              ok: true,
              value: {
                projectId: project.id,
                nodes: nodes.filter(
                  n =>
                    n.projectId === (request.payload.projectId ?? project.id) &&
                    (!spaceId || n.spaceId === spaceId),
                ),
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

describe('a fuzzy near miss on a command that writes is read first, never written', () => {
  it.each([
    {
      argv: ['node', 'delete', '--node', 'Test'],
      next: [
        'opencove node get --node node-tests001',
        'opencove node delete --node node-tests001 --dry-run',
        'opencove tree',
      ],
    },
    {
      argv: ['node', 'update', '--node', 'Test', '--title', 'Specs'],
      next: [
        'opencove node get --node node-tests001',
        'opencove node update --node node-tests001 --title Specs --dry-run',
        'opencove tree',
      ],
    },
    {
      argv: ['node', 'move', '--node', 'Test', '--to', 'Side'],
      next: [
        'opencove node get --node node-tests001',
        'opencove node move --node node-tests001 --to Side --dry-run',
        'opencove tree',
      ],
    },
    {
      argv: ['terminal', 'stop', '--node', 'Test'],
      next: [
        'opencove node get --node node-tests001',
        'opencove terminal stop --node node-tests001 --dry-run',
        `opencove terminal list --project ${project.id}`,
      ],
    },
    {
      argv: ['agent', 'stop', '--node', 'Reviewr'],
      next: [
        'opencove node get --node node-review01',
        'opencove agent stop --node node-review01 --dry-run',
        'opencove agent list',
      ],
    },
    {
      argv: ['space', 'archive', '--space', 'Reviw'],
      next: [
        `opencove space get --space ${review.id}`,
        `opencove space archive --space ${review.id} --dry-run`,
        'opencove tree',
      ],
    },
    {
      argv: ['project', 'remove', '--project', 'Ap'],
      next: [
        `opencove project get --project ${app.id}`,
        `opencove project remove --project ${app.id} --dry-run`,
        'opencove project list',
      ],
    },
    {
      // No --dry-run declared: only the read command and the list.
      argv: ['node', 'update', 'note', '--node', 'Note', '--text', 'x'],
      next: ['opencove node get --node node-notes001', 'opencove tree'],
    },
    {
      // The caller already asked for a dry run: it is not added twice.
      argv: ['node', 'delete', '--node', 'Test', '--dry-run'],
      next: [
        'opencove node get --node node-tests001',
        'opencove node delete --node node-tests001 --dry-run',
        'opencove tree',
      ],
    },
  ])('$argv', async ({ argv, next }) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error().message).toMatch(/Nothing was changed\.$/)
    expect(f.error().hint).toBe('The match shown is a guess: the first next command reads it.')
    expect(f.error().candidates).toHaveLength(1)
    expect(f.error().next).toEqual(next)
  })

  it('keeps the rebuilt command first for a read', async () => {
    const f = fixture()
    expect(await run(['terminal', 'get', '--node', 'Test'], f.io)).toBe(1)
    expect(f.error().next).toEqual([
      'opencove terminal get --node node-tests001',
      `opencove terminal list --project ${project.id}`,
    ])
  })

  it('never offers a guessed write without --dry-run, for every command that writes', async () => {
    let reached = 0
    for (const command of commands) {
      const operation = command.operation && getControlSurfaceOperation(command.operation)
      if (!(command.mutation || operation?.kind === 'command')) {
        continue
      }
      for (const key of ['node', 'space', 'project'] as const) {
        const spec = command.options?.[key]
        if (!spec?.selector) {
          continue
        }
        const kinds = spec.nodeKinds ?? ['terminal']
        const guess =
          key === 'node'
            ? nodes.find(n => kinds.includes(n.kind))!.title.slice(0, -1)
            : key === 'space'
              ? 'Reviw'
              : 'Ap'
        const required = Object.entries(command.options ?? {}).flatMap(([name, option]) =>
          name !== key && option.required
            ? [`--${name}`, Array.isArray(option.choices) ? option.choices[0] : 'sample']
            : [],
        )
        const argv = [
          ...command.path,
          ...(command.positionals ?? []).filter(p => p.required).map(() => 'sample'),
          `--${key}`,
          guess,
          ...required,
        ]
        const f = fixture()
        await run(argv, f.io)
        const error: { code?: string; next?: string[] } = (() => {
          try {
            return f.error()
          } catch {
            return {}
          }
        })()
        const next = error.next ?? []
        const own = `opencove ${command.path.join(' ')} `
        const unsafe = next.filter(
          line => line.startsWith(own) && !/ --(?:dry-run|help)(?: |$)/.test(line),
        )
        expect(unsafe, argv.join(' ')).toEqual([])
        if (/not_found$/.test(String(error.code))) {
          reached += 1
        }
      }
    }
    // The scan must exercise the lookup, not stop at argument validation.
    expect(reached).toBeGreaterThan(25)
  })
})

describe('an exact ID in another Space gets the same answer as a title found there', () => {
  it.each([
    {
      argv: ['node', 'get', '--node', 'e15e0000-0000-4000-8000-000000000001', '--space', 'Main'],
      message:
        'No node with ID "e15e0000-0000-4000-8000-000000000001" in Space "Main". It is in Space "Side".',
      next: [
        `opencove node get --node e15e0000-0000-4000-8000-000000000001 --space ${side.id}`,
        `opencove node list --space ${space.id}`,
      ],
    },
    {
      argv: ['node', 'get', '700c0000-0000-4000-8000-000000000001', '--space=Main'],
      message:
        'No node with ID "700c0000-0000-4000-8000-000000000001" in Space "Main". It is on the root canvas.',
      next: [
        'opencove node get 700c0000-0000-4000-8000-000000000001',
        `opencove node list --space ${space.id}`,
      ],
    },
    {
      argv: [
        'node',
        'delete',
        '--node',
        'e15e0000-0000-4000-8000-000000000001',
        '--space',
        'Main',
        '--dry-run',
      ],
      message:
        'No node with ID "e15e0000-0000-4000-8000-000000000001" in Space "Main". It is in Space "Side". Nothing was changed.',
      next: [
        'opencove node get --node e15e0000-0000-4000-8000-000000000001',
        `opencove node delete --node e15e0000-0000-4000-8000-000000000001 --space ${side.id} --dry-run`,
        `opencove node list --space ${space.id}`,
      ],
      hint: 'The match shown is outside where you looked: the first next command reads it; a preview of your command on it follows when the command has one.',
    },
  ])('$argv', async ({ argv, message, next, hint }) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error()).toMatchObject({ code: 'node.not_found', message, next })
    expect(f.error().candidates).toHaveLength(1)
    expect(f.error().hint).toBe(hint ?? 'The first next command uses the match shown.')
  })
})

describe('a selector that names one node kind resolves among that kind', () => {
  it('selects the one task whose title an agent window shares', async () => {
    const f = fixture()
    expect(await run(['task', 'run', '--task', 'Fix login'], f.io)).toBe(0)
    expect(f.requests.some(r => r.id === 'node.get' && r.payload.nodeId === 'node-taskfix1')).toBe(
      true,
    )
    expect(f.requests.some(r => r.id === 'node.create')).toBe(true)
  })

  it.each([
    {
      argv: ['task', 'run', '--task', 'Notes'],
      message: '"Notes" is a note, not a task. Nothing was changed.',
      next: [
        `opencove task list --project ${project.id}`,
        'opencove node get --node node-notes001',
      ],
    },
    {
      argv: ['task', 'claim', '--task', 'Fix login', '--agent', 'Docs site'],
      message: '"Docs site" is a website, not an agent. Nothing was changed.',
      next: [
        `opencove agent list --project ${project.id}`,
        'opencove node get --node node-site0001',
      ],
    },
    {
      argv: ['website', 'get', '--node', 'Notes'],
      message: '"Notes" is a note, not a website.',
      next: [
        `opencove website list --project ${project.id}`,
        'opencove node get --node node-notes001',
      ],
    },
    {
      argv: ['terminal', 'get', 'Fix login'],
      message: '"Fix login" is an agent or a task, not a terminal.',
      next: [
        `opencove terminal list --project ${project.id}`,
        'opencove node get --node node-agentfix',
        'opencove node get --node node-taskfix1',
      ],
    },
  ])('$argv says which kind the name is', async ({ argv, message, next }) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error()).toMatchObject({ code: 'node.unsupported_operation', message, next })
  })

  it('lists near matches of the kind only', async () => {
    const f = fixture()
    expect(await run(['task', 'run', '--task', 'Fix logn'], f.io)).toBe(1)
    expect(f.error().message).toBe(
      'No task titled "Fix logn" in project "Project". Nothing was changed.',
    )
    expect(f.error().candidates).toEqual([
      { id: 'node-taskfix1', kind: 'task', title: 'Fix login', space: 'Main' },
    ])
    expect(f.error().next).toEqual([
      'opencove node get --node node-taskfix1',
      `opencove task list --project ${project.id}`,
    ])
  })

  it('is ambiguous only among the kind', async () => {
    const f = fixture()
    nodes.push(terminal('node-taskfix2', 'Fix login', { kind: 'task', data: { kind: 'task' } }))
    try {
      expect(await run(['task', 'release', '--task', 'Fix login'], f.io)).toBe(6)
      expect(f.error().message).toBe('2 tasks match "Fix login". Nothing was changed.')
      expect(f.error().candidates.map((c: { id: string }) => c.id)).toEqual([
        'node-taskfix1',
        'node-taskfix2',
      ])
    } finally {
      nodes.pop()
    }
  })

  it('answers an exact ID of another kind the same way', async () => {
    const f = fixture()
    expect(await run(['website', 'get', '--node', 'node-notes001'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: '"Notes" is a note, not a website.',
      next: [
        `opencove website list --project ${project.id}`,
        'opencove node get --node node-notes001',
      ],
    })
  })
})

describe('space create --move resolves members in the project the Space is created in', () => {
  it('looks names up in the caller project and creates the Space there', async () => {
    const f = fixture()
    expect(await run(['space', 'create', '--name', 'Group', '--move', 'Tests'], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'node.list')?.payload.projectId).toBe(project.id)
    expect(f.requests.find(r => r.id === 'space.create')?.payload).toMatchObject({
      projectId: project.id,
      nodeIds: ['node-tests001'],
    })
  })

  it.each([['Far away'], ['node-appnode']])(
    'answers %s from another project as not found before any write',
    async selector => {
      const f = fixture()
      expect(await run(['space', 'create', '--name', 'Group', '--move', selector], f.io)).toBe(1)
      expect(f.error().code).toBe('node.not_found')
      expect(f.requests.some(r => r.id === 'space.create')).toBe(false)
    },
  )
})
