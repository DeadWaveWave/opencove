import { describe, expect, it } from 'vitest'
import { rankCommandSections, type CommandCenterSection } from './commandCenterModel'

function section(id: string, titles: string[], pinned = false): CommandCenterSection {
  return {
    id,
    label: id,
    pinned,
    items: titles.map(title => ({
      id: `${id}:${title}`,
      title,
      icon: <span />,
      onSelect: () => {},
    })),
  }
}

const sections = [
  section('needs-you', ['Review login flow'], true),
  section('windows', ['auth.ts', 'run tests later']),
  section('spaces', ['auth-refactor', 'release']),
  section('commands', ['Settings', 'Add Project']),
]

describe('rankCommandSections', () => {
  it('keeps the authored section order without a query', () => {
    expect(rankCommandSections(sections, '').map(item => item.id)).toEqual([
      'needs-you',
      'windows',
      'spaces',
      'commands',
    ])
  })

  it('leads with the section holding the best match', () => {
    // "release" matches the Space as a prefix, the others only as scattered letters.
    const ranked = rankCommandSections(sections, 'rel')
    expect(ranked.map(item => item.id)).toEqual(['spaces', 'needs-you', 'windows'])
    expect(rankCommandSections(sections, 'log').map(item => item.id)[0]).toBe('needs-you')
  })

  it('puts a pinned section before the others that match no better', () => {
    // Both a waiting agent and a Space start with "re".
    const ranked = rankCommandSections(sections, 're')
    expect(ranked[0]?.id).toBe('needs-you')
  })

  it('opens the window whose name you typed, not one that only works beside it', () => {
    const waiting = section('needs-you', ['Release checks'], true)
    waiting.items[0]!.subtitle = 'Lumen · Release 0.8'
    const windows = section('windows', ['Lumen notes', 'Lumen 0.8'])
    const first = (query: string) => rankCommandSections([waiting, windows], query)[0]?.items[0]
    expect(first('lumen 0.8')?.title).toBe('Lumen 0.8')
    expect(first('lumen')?.title).toBe('Lumen notes')
    // Words said about the agent still find it.
    expect(first('lumen checks')?.title).toBe('Release checks')
  })

  it('knows a name however it is typed: without its spaces, full-width, or word by word', () => {
    const waiting = section('needs-you', ['发布前检查', 'Release checks'], true)
    waiting.items[0]!.subtitle = 'Lumen · 发布 0.8'
    waiting.items[1]!.subtitle = 'Lumen · Release 0.8'
    const spaces = section('spaces', ['发布 0.8', 'Lumen 0.8 release plan'])
    const first = (query: string) => rankCommandSections([waiting, spaces], query)[0]?.items[0]
    for (const query of ['发布 0.8', '发布0.8', '发布  0.8', '发布\u30000.8', '发布 ０.８']) {
      expect(first(query)?.title, query).toBe('发布 0.8')
    }
    expect(first('lumen release')?.title).toBe('Lumen 0.8 release plan')
    expect(first('发布前')?.title).toBe('发布前检查')
    expect(first('lumen checks')?.title).toBe('Release checks')
  })

  it('does not find a name in the end of one word and the start of the next', () => {
    const waiting = section('needs-you', ['Release checks', 'Trackpad inertia'], true)
    const windows = section('windows', ['Fix security hole', 'Clean up din rail'])
    const first = (query: string) => rankCommandSections([waiting, windows], query)[0]?.items[0]
    expect(first('sec')?.title).toBe('Fix security hole')
    expect(first('din')?.title).toBe('Clean up din rail')
  })

  it('finds a Chinese name from any of its characters, over a space too', () => {
    const waiting = section('needs-you', ['手绘势能优先化简'], true)
    const windows = section('windows', ['画布手势 优化', '发布 0.8'])
    const first = (query: string) => rankCommandSections([waiting, windows], query)[0]?.items[0]
    expect(first('手势优化')?.title).toBe('画布手势 优化')
    expect(first('布0.8')?.title).toBe('发布 0.8')
  })
})
