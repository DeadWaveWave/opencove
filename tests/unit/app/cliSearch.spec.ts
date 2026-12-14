// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { searchCanvas, snippetAround } from '../../../src/app/cli/commands/searchModel'
import { identityFixture, who } from './cliIdentity.helpers'

const frame = (x: number, y: number) => ({ x, y, width: 200, height: 100 })
const sp = (id: string, name: string, parentSpaceId: string | null = null) => ({
  id,
  name,
  directoryPath: '/repo',
  parentSpaceId,
  rect: { x: 0, y: 0, width: 800, height: 600 },
})
const nd = (id: string, spaceId: string | null, kind: string, title: string, extra = {}) => ({
  id,
  projectId: who.projectId,
  spaceId,
  kind,
  title,
  frame: frame(0, 0),
  ...extra,
})

const spaces = [sp('space-a', 'Review'), sp('space-b', 'Build'), sp('space-c', 'Deep', 'space-a')]
const nodes = [
  nd('note-1', 'space-a', 'note', 'Progress'),
  nd('task-1', 'space-b', 'task', 'Fix login', {
    data: { kind: 'task', requirement: 'Check the token refresh', tags: ['auth'], status: 'todo' },
  }),
  nd('web-1', null, 'website', 'Docs', {
    data: { kind: 'website', url: 'https://example.com/token-guide' },
  }),
  nd('term-1', 'space-c', 'terminal', 'Shell', {
    terminal: { state: 'running', command: 'pnpm test token' },
  }),
  nd('note-2', 'space-b', 'note', 'Token notes'),
]
const noteTexts = new Map([
  ['note-1', 'Line one\nThe review found a TOKEN leak in the logs'],
  ['note-2', 'nothing here'],
])

it('matches titles, note text, requirements, tags, urls, commands and Space names, titles first', () => {
  const result = searchCanvas({ query: 'token', spaces, nodes, noteTexts })
  // Content matches with the same score are ordered by title.
  expect(result.matches.map(m => [m.id, m.field])).toEqual([
    ['note-2', 'title'],
    ['web-1', 'url'],
    ['task-1', 'requirement'],
    ['note-1', 'text'],
    ['term-1', 'command'],
  ])
  expect(result.matches[3]).toMatchObject({
    type: 'node',
    kind: 'note',
    title: 'Progress',
    spaceId: 'space-a',
    spaceName: 'Review',
    snippet: 'Line one The review found a TOKEN leak in the logs',
  })
  expect(result.matches[1]).toMatchObject({ spaceId: null, spaceName: null })
  expect(searchCanvas({ query: 'AUTH', spaces, nodes, noteTexts }).matches).toEqual([
    expect.objectContaining({ id: 'task-1', field: 'tags', snippet: 'auth' }),
  ])
})

it('finds Spaces by name and filters by kind and Space subtree', () => {
  expect(searchCanvas({ query: 'rev', spaces, nodes, noteTexts }).matches).toEqual([
    {
      type: 'space',
      id: 'space-a',
      title: 'Review',
      spaceId: null,
      spaceName: null,
      field: 'name',
      snippet: 'Review',
    },
    expect.objectContaining({ id: 'note-1', field: 'text' }),
  ])
  expect(
    searchCanvas({
      query: 'token',
      spaces,
      nodes,
      noteTexts,
      kinds: ['terminal', 'website'],
    }).matches.map(m => m.id),
  ).toEqual(['web-1', 'term-1'])
  expect(
    searchCanvas({ query: 'token', spaces, nodes, noteTexts, spaceId: 'space-a' }).matches.map(
      m => m.id,
    ),
  ).toEqual(['note-1', 'term-1'])
})

it('keeps snippets short and centered on the first match', () => {
  const long = `${'a'.repeat(200)} needle ${'b'.repeat(200)}`
  const snippet = snippetAround(long, 'needle')
  expect(Array.from(snippet).length).toBeLessThanOrEqual(80)
  expect(snippet).toContain('needle')
  expect(snippet.startsWith('…')).toBe(true)
  expect(snippet.endsWith('…')).toBe(true)
  expect(snippetAround('short needle', 'needle')).toBe('short needle')
})

function searchFixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: who.projectId, spaces }
  f.values['node.list'] = { projectId: who.projectId, spaceId: null, nodes }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'node.get') {
      const id = request.payload.nodeId as string
      await base(url, init)
      return new Response(
        JSON.stringify({
          ok: true,
          value: {
            node: {
              ...nodes.find(n => n.id === id),
              data: { kind: 'note', text: noteTexts.get(id) },
            },
          },
        }),
      )
    }
    return base(url, init)
  }
  return f
}

it('searches the caller project by default and states the scope', async () => {
  const f = searchFixture()
  expect(await run(['search', 'token'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(result).toMatchObject({
    query: 'token',
    scope: { project: { id: who.projectId, name: 'Project' }, space: null },
    fullMatches: 5,
    total: 5,
    truncated: false,
  })
  expect(result.matches).toHaveLength(5)
  const reads = f.requests.map(request => request.id)
  expect(reads).toContain('space.list')
  expect(reads).toContain('node.list')
  expect(f.requests.find(r => r.id === 'node.list')?.payload).toEqual({ projectId: who.projectId })
  // Only notes need their text read.
  expect(
    f.requests
      .filter(r => r.id === 'node.get')
      .map(r => r.payload.nodeId)
      .sort(),
  ).toEqual(['note-1', 'note-2'])
  expect(
    reads.some(
      id =>
        ![
          'system.whoami',
          'project.list',
          'space.list',
          'node.list',
          'node.get',
          'system.operations',
          'system.capabilities',
          'space.get',
        ].includes(id),
    ),
  ).toBe(false)
})

it('returns an empty match list as success and skips note reads when notes are excluded', async () => {
  const f = searchFixture()
  expect(await run(['search', 'zzz-nothing', '--kind', 'task'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    query: 'zzz-nothing',
    scope: { project: { id: who.projectId, name: 'Project' }, space: null },
    fullMatches: 0,
    matches: [],
    total: 0,
    truncated: false,
    searched: {
      fields: ['title', 'text', 'requirement', 'tags', 'url', 'command', 'path', 'name'],
      terms: ['zzz-nothing'],
    },
    // A search that already covered the project offers the wider reads: every kind, then tree.
    next: ['opencove search zzz-nothing', 'opencove tree'],
  })
  expect(f.requests.some(r => r.id === 'node.get')).toBe(false)
})

it('a project-wide search without --kind that found nothing offers tree', async () => {
  const f = searchFixture()
  expect(await run(['search', 'zzz-nothing'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).next).toEqual(['opencove tree'])
})

it('the table form says what was searched when nothing matched', async () => {
  const f = searchFixture()
  expect(await run(['search', 'zzz-nothing', '-o', 'table'], f.io)).toBe(0)
  expect(f.out()).toBe(
    'KIND  TITLE  SPACE  FIELD  SNIPPET\n' +
      'No match in project "Project" (title, text, requirement, tags, url, command, path, name).\n',
  )
  const s = searchFixture()
  expect(await run(['search', 'zzz', '--space', 'space-c', '-o', 'table'], s.io)).toBe(0)
  expect(s.out().trimEnd().split('\n').at(-1)).toBe(
    'No match in Space "Deep" and its child Spaces (title, text, requirement, tags, url, command, path, name).',
  )
})

it('matches CJK text as a substring; a two-word English query keeps its meaning', () => {
  const cjk = [nd('note-cjk', 'space-a', 'note', 'Progress')]
  const texts = new Map([['note-cjk', '支持深色模式切换']])
  for (const query of ['深色模式', '深色', '模式切换']) {
    expect(
      searchCanvas({ query, spaces, nodes: cjk, noteTexts: texts }).matches.map(m => m.id),
    ).toEqual(['note-cjk'])
  }
  expect(searchCanvas({ query: '浅色模式', spaces, nodes: cjk, noteTexts: texts }).matches).toEqual(
    [],
  )
  const english = searchCanvas({ query: 'token leak', spaces, nodes, noteTexts })
  expect(english.fullMatches).toBe(1)
  expect(english.matches[0]).toMatchObject({ id: 'note-1' })
})

it('offers the same search over the whole project when a Space scope found nothing', async () => {
  const f = searchFixture()
  expect(await run(['search', 'login flow', '--kind', 'note', '--space', 'space-c'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    scope: { project: { id: who.projectId }, space: { id: 'space-c', name: 'Deep' } },
    matches: [],
    searched: { terms: ['login', 'flow'] },
    next: ["opencove search 'login flow' --kind note"],
  })
})

it('reads the query as words and names the terms a partial match has', async () => {
  const f = searchFixture()
  expect(await run(['search', 'where is the token leak?'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.fullMatches).toBe(1)
  expect(result.matches[0]).toMatchObject({ id: 'note-1', field: 'text' })
  expect(result.matches[0]).not.toHaveProperty('terms')
  expect(result.matches[1]).toMatchObject({ id: 'note-2', field: 'title', terms: ['token'] })
  expect(result).not.toHaveProperty('searched')
})

it('limits matches with --limit and renders a compact table', async () => {
  const f = searchFixture()
  expect(await run(['search', 'token', '--limit', '2'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ total: 5, truncated: true })
  expect(JSON.parse(f.out()).matches).toHaveLength(2)
  const t = searchFixture()
  expect(await run(['search', 'token', '-o', 'table'], t.io)).toBe(0)
  expect(t.out()).toMatch(/^KIND\s+TITLE\s+SPACE\s+FIELD\s+SNIPPET$/m)
  expect(t.out()).toContain('Progress')
  expect(t.out().trimEnd().split('\n').at(-1)).toBe('5 matches (5 contain every word)')
  const p = searchFixture()
  expect(await run(['search', 'token leak', '-o', 'table'], p.io)).toBe(0)
  expect(p.out()).toMatch(/^KIND\s+TITLE\s+SPACE\s+FIELD\s+SNIPPET\s+TERMS$/m)
  expect(p.out()).toMatch(/^task\s+Fix login\s+Build\s+requirement\s+.*\["token"\]$/m)
  expect(p.out().trimEnd().split('\n').at(-1)).toBe('5 matches (1 contain every word)')
  const s = searchFixture()
  expect(await run(['search', 'review', '-o', 'table'], s.io)).toBe(0)
  expect(s.out()).toMatch(/^space\s+Review\s+name/m)
})

it('projects match fields with --fields', async () => {
  const f = searchFixture()
  expect(await run(['search', 'token', '--fields', 'matches.id,title', '--limit', '1'], f.io)).toBe(
    0,
  )
  expect(JSON.parse(f.out())).toMatchObject({ matches: [{ id: 'note-2', title: 'Token notes' }] })
})

it('refuses a blank query and an unknown kind before connecting', async () => {
  const f = searchFixture()
  expect(await run(['search', '  '], f.io)).toBe(2)
  expect(await run(['search', 'x', '--kind', 'robot'], f.io)).toBe(2)
  expect(f.requests).toEqual([])
})

it.each([['""'], ['" "'], ['“ ”']])(
  'refuses a query %j with no searchable word before connecting',
  async query => {
    const f = searchFixture()
    expect(await run(['search', query], f.io)).toBe(2)
    expect(f.error().message).toContain('a word or a "quoted phrase"')
    expect(f.requests).toEqual([])
  },
)

/** Outside OpenCove, with two projects; space-b belongs to the second. */
function outsideFixture() {
  const f = searchFixture()
  const base = f.io.fetch!
  f.io.env = { OPENCOVE_CONTROL_URL: 'http://fixture', OPENCOVE_CONTROL_TOKEN: 'secret' }
  f.values['system.whoami'] = { kind: 'bearer', scopeTier: 'admin' }
  f.values['project.list'] = {
    projects: [
      { id: who.projectId, name: 'Project', path: '/repo' },
      { id: 'project-other', name: 'Other', path: '/other' },
    ],
  }
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'space.get') {
      f.requests.push(request)
      const space = spaces.find(s => s.id === request.payload.spaceId)
      return new Response(
        JSON.stringify({ ok: true, value: { projectId: 'project-other', space } }),
      )
    }
    return base(url, init)
  }
  return f
}

it('outside OpenCove with several projects names search and offers the caller search per project', async () => {
  const f = outsideFixture()
  expect(await run(['search', 'token', '--kind', 'note'], f.io)).toBe(6)
  const error = f.error()
  expect(error.message).toMatch(/^search needs --project/)
  expect(error.next).toEqual([
    `opencove search token --kind note --project ${who.projectId}`,
    'opencove search token --kind note --project project-other',
    'opencove project list',
  ])
})

it('the whole-project search keeps the project a --space implied, outside OpenCove', async () => {
  const f = outsideFixture()
  expect(await run(['search', 'login flow', '--space', 'space-b', '--kind', 'note'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).next).toEqual([
    "opencove search 'login flow' --kind note --project project-other",
  ])
})

it('--space reads note text only for notes in that Space and its children', async () => {
  const f = searchFixture()
  expect(await run(['search', 'token', '--space', 'space-a'], f.io)).toBe(0)
  expect(f.requests.filter(r => r.id === 'node.get').map(r => r.payload.nodeId)).toEqual(['note-1'])
})
