// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { identityFixture, project, space } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const at = (id: string, kind: string, title: string, data: object) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind,
  title,
  frame,
  spawnedBy: null,
  lineageDepth: 0,
  lineageStatus: 'root',
  data: { kind, ...data },
})
const defaultNodes = [
  at('node-task01', 'task', 'Review', {
    requirement: 'Check the release notes',
    status: 'doing',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  }),
  at('node-note01', 'note', 'Progress', { text: 'Build green' }),
  at('node-web001', 'website', 'Preview', { url: 'http://localhost:5173/', pinned: false }),
]

/** A Worker double: node.get answers per node, node.update echoes the request onto the node. */
function fixture(nodes = defaultNodes) {
  const f = identityFixture(true)
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 4, nodes }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const byId = nodes.find(item => item.id === request.payload?.nodeId)
    if ((request.id === 'node.get' || request.id === 'node.update') && byId) {
      f.requests.push(request)
      const node =
        request.id === 'node.update'
          ? {
              ...byId,
              title: request.payload.title ?? byId.title,
              data: { ...byId.data, ...request.payload.data },
            }
          : byId
      const value = request.id === 'node.update' ? { changed: true, revision: 5, node } : { node }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    return original(url, init)
  }
  let err = ''
  const write = f.io.stderr.write
  f.io.stderr.write = s => {
    err += s
    write(s)
  }
  return { ...f, err: () => err }
}

async function outcome(argv: string[]) {
  const f = fixture()
  const code = await run(argv, f.io)
  return {
    code,
    out: f.out(),
    err: f.err(),
    requests: f.requests.filter(r => r.id === 'node.update' || r.id === 'node.get'),
  }
}

const find = (path: string) => commands.find(c => c.path.join(' ') === path)!

describe('kind verbs are the node verbs with the kind fixed', () => {
  it.each([
    ['task get', 'node get'],
    ['note get', 'node get'],
    ['website get', 'node get'],
    ['task update', 'node update'],
    ['task done', 'node update'],
    ['note update', 'node update'],
    ['website update', 'node update'],
  ])('%s takes a subset of the options of %s, declared the same way', (typed, generic) => {
    const source = find(generic).options!
    for (const [key, spec] of Object.entries(find(typed).options!)) {
      expect(source[key], `${typed} --${key}`).toBeDefined()
      for (const attribute of [
        'type',
        'selector',
        'fileVariant',
        'choices',
        'normalize',
      ] as const) {
        expect(spec[attribute], `${typed} --${key} ${attribute}`).toEqual(source[key][attribute])
      }
    }
    expect(find(typed).operation).toBe(find(generic).operation)
  })

  it.each([
    [
      ['task', 'get', 'Review'],
      ['node', 'get', '--node', 'Review'],
    ],
    [
      ['note', 'get', 'Progress', '--fields', 'node.data.text'],
      ['node', 'get', '--node', 'Progress', '--fields', 'node.data.text'],
    ],
    [
      ['website', 'get', '--node', 'Preview'],
      ['node', 'get', '--node', 'Preview'],
    ],
    [
      ['task', 'update', 'Review', '--priority', 'high', '--tag', 'ui', '--tag', 'api'],
      ['node', 'update', '--node', 'Review', '--priority', 'high', '--tag', 'ui', '--tag', 'api'],
    ],
    [
      // A value with no correction: a corrected one repeats each caller's own words in next.
      ['task', 'update', 'Review', '--status', 'blocked'],
      ['node', 'update', '--node', 'Review', '--status', 'blocked'],
    ],
    [
      ['task', 'done', 'Review'],
      ['node', 'update', '--node', 'Review', '--status', 'done'],
    ],
    [
      ['task', 'done', 'Review', '--dry-run'],
      ['node', 'update', '--node', 'Review', '--status', 'done', '--dry-run'],
    ],
    [
      ['note', 'update', 'Progress', '--text', 'Tests pass', '--title', 'Status'],
      ['node', 'update', '--node', 'Progress', '--text', 'Tests pass', '--title', 'Status'],
    ],
    [
      ['website', 'update', 'Preview', '--url', 'example.com', '--pinned'],
      ['node', 'update', '--node', 'Preview', '--url', 'example.com', '--pinned'],
    ],
    [
      ['website', 'update', 'Preview', '--no-pinned', '--dry-run'],
      ['node', 'update', '--node', 'Preview', '--no-pinned', '--dry-run'],
    ],
  ])('%j answers exactly like %j', async (typed, generic) => {
    const [mine, theirs] = await Promise.all([outcome(typed), outcome(generic)])
    expect(mine.requests).toEqual(theirs.requests)
    expect({ ...mine, err: mine.err.replaceAll(typed.slice(0, 2).join(' '), '') }).toEqual({
      ...theirs,
      err: theirs.err.replaceAll(generic.slice(0, 2).join(' '), ''),
    })
  })

  it('note get reads the full text with node get fields', async () => {
    const result = await outcome(['note', 'get', 'Progress', '--fields', 'node.data.text'])
    expect(result.code).toBe(0)
    expect(JSON.parse(result.out)).toEqual({ node: { data: { text: 'Build green' } } })
  })

  it('task done writes status done through node.update and nothing else', async () => {
    const result = await outcome(['task', 'done', 'Review'])
    expect(result.code).toBe(0)
    expect(result.requests.filter(r => r.id === 'node.update').map(r => r.payload)).toEqual([
      { kind: 'task', nodeId: 'node-task01', data: { status: 'done' } },
    ])
    expect(JSON.parse(result.out).node.data.status).toBe('done')
  })

  it('says so when the status changed and an agent still holds the task', async () => {
    const held = defaultNodes.map(item =>
      item.id === 'node-task01'
        ? { ...item, data: { ...item.data, status: 'doing', linkedAgentNodeId: 'node-agent1' } }
        : item,
    )
    const notice = async (argv: string[]) => {
      const f = fixture(held)
      expect(await run(argv, f.io)).toBe(0)
      return f.err()
    }
    const line =
      '"Review" is done and agent node-agent1 still holds it: the status changed, the link did not. To end the link: opencove task release --task node-task01 --status done\n'
    expect(await notice(['task', 'done', 'Review'])).toBe(line)
    expect(await notice(['node', 'update', '--node', 'Review', '--status', 'done'])).toBe(line)
    expect(await notice(['task', 'update', 'Review', '--status', 'ai_done'])).toContain(
      'is ai_done and agent node-agent1 still holds it',
    )
    // Nothing to say: the task is still doing, the write was only planned, or it changed no status.
    expect(await notice(['task', 'update', 'Review', '--status', 'doing'])).toBe('')
    expect(await notice(['task', 'done', 'Review', '--dry-run'])).not.toContain('still holds')
    expect(await notice(['task', 'update', 'Review', '--priority', 'high'])).toBe('')
    expect(await notice(['task', 'done', 'Review', '-q'])).toBe('')
  })

  it('refuses options of another kind before connecting', async () => {
    const result = await outcome(['note', 'update', 'Progress', '--priority', 'high'])
    expect(result.code).toBe(2)
    expect(result.requests).toEqual([])
  })
})

describe('a target of another kind', () => {
  it.each([
    [
      ['task', 'get', 'Progress'],
      '"Progress" is a note, not a task.',
      `opencove task list --project ${project.id}`,
    ],
    [
      ['note', 'get', 'Review'],
      '"Review" is a task, not a note.',
      `opencove note list --project ${project.id}`,
    ],
    [
      ['website', 'get', 'Progress'],
      '"Progress" is a note, not a website.',
      `opencove website list --project ${project.id}`,
    ],
    [
      ['task', 'update', 'Progress', '--title', 'X'],
      '"Progress" is a note, not a task. Nothing was changed.',
      `opencove task list --project ${project.id}`,
    ],
    [
      ['task', 'done', 'Progress'],
      '"Progress" is a note, not a task. Nothing was changed.',
      `opencove task list --project ${project.id}`,
    ],
    [
      ['note', 'update', 'Preview', '--title', 'X'],
      '"Preview" is a website, not a note. Nothing was changed.',
      `opencove note list --project ${project.id}`,
    ],
  ])('%j is answered with that kind and its list', async (argv, message, list) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(1)
    expect(f.error()).toMatchObject({ code: 'node.unsupported_operation', message })
    expect(f.error().next[0]).toBe(list)
    expect(f.requests.some(r => r.id === 'node.update')).toBe(false)
  })
})

describe('guesses for the kind verbs', () => {
  it.each([
    [['task', 'complete', 'Review'], ['opencove task done --node Review']],
    [['task', 'finish', '--task', 'Review'], ['opencove task done --node Review']],
    [
      ['task', 'edit', 'Review', '--status', 'doing'],
      ['opencove task update --node Review --status doing'],
    ],
    [
      ['note', 'edit', 'Progress', 'Build green'],
      [
        "opencove note update --node Progress --text 'Build green'",
        "opencove note append --node Progress --text 'Build green'",
      ],
    ],
  ])('%j points at the real command', async (argv, next) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(2)
    expect(f.error().next).toEqual(next)
  })

  it('runs the guessed read ["note","show","Progress"] as note get', async () => {
    const f = fixture()
    expect(await run(['note', 'show', 'Progress'], f.io)).toBe(0)
    expect(JSON.parse(f.out()).node).toMatchObject({ title: 'Progress' })
  })
})

describe('the task noun resolves names among tasks', () => {
  const twins = [
    ...defaultNodes,
    at('node-note02', 'note', 'Review', { text: 'A note with the task title' }),
  ]

  it('task done <title> completes the task when a note has the same title', async () => {
    const f = fixture(twins)
    expect(await run(['task', 'done', 'Review'], f.io)).toBe(0)
    expect(f.requests.filter(r => r.id === 'node.update').map(r => r.payload)).toEqual([
      expect.objectContaining({ nodeId: 'node-task01', data: { status: 'done' } }),
    ])
  })

  /** The parts of a wrong-kind answer a caller reads: everything but the names in it. */
  const shape = (error: Record<string, unknown>) => ({
    code: error.code,
    keys: Object.keys(error).sort(),
    details: Object.keys((error.details as object) ?? {}).sort(),
    hint: String(error.hint).replace(/\b(task|note)s\b/, '<kind>s'),
    list: String((error.next as string[])[0]).replace(/ (task|note) list /, ' <kind> list '),
    next: (error.next as string[]).length,
  })

  it('a wrong kind has one shape by name and by ID, from either noun', async () => {
    const answers = []
    for (const argv of [
      ['task', 'get', 'Progress'],
      ['task', 'get', 'node-note01'],
      ['note', 'get', 'Review'],
      ['note', 'get', 'node-task01'],
      ['note', 'get', 'Review', '--space', space.id],
    ]) {
      const f = fixture()
      expect(await run(argv, f.io)).toBe(1)
      answers.push(f.error())
    }
    expect(answers[0]).toEqual(answers[1])
    expect(answers[2]).toEqual(answers[3])
    expect(answers[4]).toEqual(answers[3])
    expect(shape(answers[0])).toEqual(shape(answers[2]))
    expect(answers[0].next[0]).toBe(`opencove task list --project ${project.id}`)
    expect(answers[0].details).toMatchObject({ nodeId: 'node-note01', kind: 'note' })
  })
})

it.each([
  ['task', 'Review', 'node-task01'],
  ['note', 'Progress', 'node-note01'],
])('%s update --color sets the label color as node update does', async (kind, title, id) => {
  const f = fixture()
  expect(await run([kind, 'update', title, '--color', 'red'], f.io)).toBe(0)
  expect(f.requests.filter(r => r.id === 'node.update').map(r => r.payload)).toEqual([
    expect.objectContaining({ nodeId: id, labelColorOverride: 'red' }),
  ])
})
