// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  SEARCHED_FIELDS,
  parseSearchQuery,
  searchCanvas,
  snippetAround,
} from '../../../src/app/cli/commands/searchModel'

describe('parseSearchQuery', () => {
  it.each([
    ['one word', 'Ideas', ['ideas']],
    [
      'words, stop words and short words dropped',
      'ideas for the next release',
      ['ideas', 'next', 'release'],
    ],
    ['a question', 'Where did I write something about ideas?', ['write', 'something', 'ideas']],
    ['a quoted phrase stays one term', 'ideas "next  release"', ['ideas', 'next release']],
    ['curly quotes', 'ideas “next release”', ['ideas', 'next release']],
    ['an unbalanced quote is a word', '"next release', ['next', 'release']],
    ['stop words alone are kept', 'the of', ['the', 'of']],
    ['one short word alone is kept', 'a', ['a']],
    [
      'punctuation is trimmed, inner kept',
      '(token-guide), pnpm.test!',
      ['token-guide', 'pnpm.test'],
    ],
    ['duplicates once', 'Token token TOKEN', ['token']],
    ['CJK without spaces is one substring term', '下一个版本的想法', ['下一个版本的想法']],
    ['CJK and Latin mixed', '想法 release', ['想法', 'release']],
    ['only punctuation falls back to the raw text', '?!', ['?!']],
  ])('%s', (_name, query, terms) => {
    expect(parseSearchQuery(query).terms).toEqual(terms)
  })

  it('keeps the whole query as the phrase, quotes removed', () => {
    expect(parseSearchQuery('  Ideas for "the NEXT" release ').phrase).toBe(
      'ideas for the next release',
    )
  })
})

const node = (id: string, kind: string, title: string, data?: Record<string, unknown>) => ({
  id,
  projectId: 'project-1',
  spaceId: null,
  kind,
  title,
  frame: { x: 0, y: 0, width: 200, height: 100 },
  ...(data ? { data: { kind, ...data } } : {}),
})

describe('searchCanvas ranking', () => {
  const nodes = [
    node('n-ideas', 'note', 'Ideas'),
    node('n-plan', 'note', 'Plan'),
    node('n-exact', 'note', 'Scratch'),
    node('n-release', 'note', 'Release notes'),
    node('t-a', 'task', 'Alpha', { requirement: 'next steps' }),
  ]
  const noteTexts = new Map([
    ['n-ideas', '- dark mode\n- search across notes'],
    ['n-plan', 'ideas for the release, next week'],
    ['n-exact', 'Some ideas for the next release here'],
    ['n-release', 'nothing'],
  ])
  const search = (query: string, kinds?: string[]) =>
    searchCanvas({ query, spaces: [], nodes, noteTexts, ...(kinds ? { kinds } : {}) })

  it('ranks by distinct terms matched, then title before content, then the full phrase, then title', () => {
    const result = search('ideas for the next release')
    expect(result.matches.map(m => [m.id, m.field, m.terms])).toEqual([
      ['n-exact', 'text', undefined],
      ['n-plan', 'text', undefined],
      ['n-ideas', 'title', ['ideas']],
      ['n-release', 'title', ['release']],
      ['t-a', 'requirement', ['next']],
    ])
    expect(result.fullMatches).toBe(2)
    expect(result.total).toBe(5)
    expect(result.matches[0]!.snippet).toBe('Some ideas for the next release here')
  })

  it('puts a title hit first among matches with the same number of terms, ties by title', () => {
    expect(search('notes').matches.map(m => [m.id, m.field])).toEqual([
      ['n-release', 'title'],
      ['n-ideas', 'text'],
    ])
    expect(search('ideas').matches.map(m => m.id)).toEqual(['n-ideas', 'n-plan', 'n-exact'])
  })

  it('omits terms when every term matched and counts fullMatches', () => {
    const result = search('dark mode')
    expect(result.matches).toEqual([
      expect.objectContaining({
        id: 'n-ideas',
        field: 'text',
        snippet: '- dark mode - search across notes',
      }),
    ])
    expect(result.matches[0]).not.toHaveProperty('terms')
    expect(result.fullMatches).toBe(1)
  })

  it('reports the terms it searched and an empty list as success', () => {
    expect(search('zzz qqq')).toEqual({
      terms: ['zzz', 'qqq'],
      matches: [],
      fullMatches: 0,
      total: 0,
      truncated: false,
    })
  })

  it('reads a path field from data.path or data.uri', () => {
    const files = [
      node('d-1', 'document', 'README.md', { path: '/repo/docs/README.md' }),
      node('f-1', 'folder', 'src', { uri: 'file:///repo/src' }),
    ]
    const result = searchCanvas({ query: 'repo', spaces: [], nodes: files, noteTexts: new Map() })
    expect(result.matches.map(m => [m.id, m.field, m.snippet])).toEqual([
      ['d-1', 'path', '/repo/docs/README.md'],
      ['f-1', 'path', 'file:///repo/src'],
    ])
    expect(SEARCHED_FIELDS).toContain('path')
  })

  it('matches Space names by word too', () => {
    const result = searchCanvas({
      query: 'release review',
      spaces: [{ id: 's-1', name: 'Review' }],
      nodes: [],
      noteTexts: new Map(),
    })
    expect(result.matches).toEqual([
      {
        type: 'space',
        id: 's-1',
        title: 'Review',
        spaceId: null,
        spaceName: null,
        field: 'name',
        snippet: 'Review',
        terms: ['review'],
      },
    ])
  })
})

it('centers the snippet on the first matched term', () => {
  const long = `${'a'.repeat(200)} release ${'b'.repeat(100)} ideas ${'c'.repeat(200)}`
  const snippet = snippetAround(long, ['ideas', 'release'])
  expect(snippet).toContain('release')
  expect(Array.from(snippet).length).toBeLessThanOrEqual(80)
})
