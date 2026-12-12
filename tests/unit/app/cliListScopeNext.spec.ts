// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { projectWideCommand } from '../../../src/app/cli/commands/listScope'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { id: 'space-999999', name: 'Review', directoryPath: '/repo', nodes: [] }
const run0 = { sessionId: null, exitCode: null, startedAt: null, endedAt: null, command: null }
const item = (id: string, kind: string, spaceId: string | null) => ({
  ...node,
  id,
  kind,
  title: `Item ${id}`,
  spaceId,
  data: { kind },
  ...(kind === 'terminal' ? { terminal: { ...run0, state: 'running' } } : {}),
})
const caller = { ...node, terminal: { ...run0, state: 'running' } }
const all = [
  caller,
  ...['note', 'task', 'website', 'terminal', 'agent'].flatMap(kind => [
    item(`${kind}-main`, kind, space.id),
    item(`${kind}-review`, kind, review.id),
    item(`${kind}-root`, kind, null),
  ]),
]

/** A Worker that answers node.list and agent.list by Space, or for the whole project. */
function fixture(inside = true) {
  const f = identityFixture(inside)
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  const original = f.io.fetch
  f.io.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (body?.id === 'node.list') {
      f.requests.push(body)
      const p = body.payload as { kind?: string; space?: { spaceId: string } }
      const spaceId = p.space?.spaceId ?? null
      const nodes = all
        .filter(entry => !p.kind || entry.kind === p.kind)
        .filter(entry => spaceId === null || entry.spaceId === spaceId)
      const value = { projectId: project.id, spaceId, revision: 7, nodes }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    if (body?.id === 'agent.list') {
      f.requests.push(body)
      const spaceId = (body.payload as { spaceId?: string }).spaceId
      const agents = all
        .filter(entry => entry.kind === 'agent')
        .filter(entry => !spaceId || entry.spaceId === spaceId)
        .map(entry => ({ nodeId: entry.id, sessionId: `s-${entry.id}`, state: 'idle' }))
      return new Response(JSON.stringify({ ok: true, value: { epoch: 'e', seq: 1, agents } }))
    }
    return original(url, init)
  }) as typeof fetch
  let err = ''
  f.io.stderr.write = text => {
    err += text
  }
  return { ...f, json: () => JSON.parse(f.out()), err: () => err }
}

/** POSIX words of a printed command (quotes only: next never needs more). */
function words(command: string): string[] {
  return [...command.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3])
}

const scopedLists = commands.filter(command => command.scopedList)
const paths = scopedLists.map(command => command.path)

describe('scoped lists say how to get what they left out', () => {
  it('every scoped list is declared, and every list with a scope footer is one', () => {
    expect(paths.map(path => path.join(' ')).sort()).toEqual(
      expect.arrayContaining([
        'agent list',
        'node list',
        'note list',
        'task list',
        'terminal list',
        'website list',
      ]),
    )
    // A table footer that is not about scope, with the reason. Everything else must be scoped.
    const otherFooters: Record<string, string> = {
      search: 'covers the whole project unless --space is given; its footer counts full matches',
      'settings list': 'settings are not on the canvas; a long list names the narrower reads',
      'worktree list':
        'worktrees belong to the project folder, not to a Space; its footer counts them',
    }
    const footed = commands.filter(command => command.render?.tableFooter)
    expect(
      footed
        .filter(command => !command.scopedList)
        .map(command => command.path.join(' '))
        .filter(path => !otherFooters[path]),
    ).toEqual([])
  })

  it.each(paths)('%s %s: next is the caller command for the whole project', async (...path) => {
    const f = fixture()
    expect(await run(path, f.io)).toBe(0)
    const out = f.json()
    expect(out.elsewhere).toBeGreaterThan(0)
    expect(out.next).toEqual([`opencove ${path.join(' ')} --project "@self"`])
    const keys = Object.keys(out)
    expect(keys.indexOf('elsewhere')).toBe(keys.indexOf('scope') + 1)
    expect(keys.indexOf('next')).toBe(keys.indexOf('elsewhere') + 1)

    const argv = words(out.next[0])
    expect(argv[0]).toBe('opencove')
    const g = fixture()
    expect(await run(argv.slice(1), g.io)).toBe(0)
    const wide = g.json()
    expect(wide.scope).toMatchObject({ project: { id: project.id }, space: null })
    expect(wide.elsewhere).toBe(0)
    expect(wide).not.toHaveProperty('next')
  })

  it.each(paths)('%s %s: next keeps other options and drops the Space', async (...path) => {
    const f = fixture()
    expect(await run([...path, '--space', 'Main', '--limit', '5', '--fields', 'title'], f.io)).toBe(
      0,
    )
    const out = f.json()
    expect(out.next).toEqual([
      `opencove ${path.join(' ')} --limit 5 --fields title --project "@self"`,
    ])
    expect(out).toMatchObject({ scope: { space: { name: 'Main' } } })
  })

  // Outside OpenCove there is no @self: the next command names the project by ID.
  it.each(paths)('%s %s: a caller outside OpenCove gets the project ID', async (...path) => {
    const f = fixture(false)
    expect(await run([...path, '--space', space.id], f.io)).toBe(0)
    const out = f.json()
    expect(out.next).toEqual([`opencove ${path.join(' ')} --project ${project.id}`])
    const g = fixture(false)
    expect(await run(words(out.next[0]).slice(1), g.io)).toBe(0)
    expect(g.json()).toMatchObject({ scope: { project: { id: project.id }, space: null } })
  })

  it.each(paths)('%s %s: no next when the scope already is the project', async (...path) => {
    const f = fixture()
    expect(await run([...path, '--project', '@self'], f.io)).toBe(0)
    expect(f.json()).not.toHaveProperty('next')
    expect(f.json().elsewhere).toBe(0)
  })

  it.each(paths)('%s %s: -o table prints the elsewhere footer', async (...path) => {
    const f = fixture()
    expect(await run([...path, '-o', 'table'], f.io)).toBe(0)
    expect(f.out().trimEnd().split('\n').at(-1)).toMatch(
      / in Main · \d+ more elsewhere in this project \(--project @self\)$/,
    )
  })

  it.each(paths)('%s %s: --all is refused with the project-wide command', async (...path) => {
    const f = fixture()
    expect(await run([...path, '--all', '--space', 'Main'], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    const error = JSON.parse(f.err().trim().split('\n').at(-1)!).error
    expect(error.message).toBe('Lists take no --all: they show every match in scope.')
    expect(error.next).toEqual([`opencove ${path.join(' ')} --project "@self"`])
  })

  it('--root-canvas is dropped with its true|false value; an explicit project is kept', () => {
    expect(projectWideCommand(['note', 'list', '--root-canvas', 'true', '--title', 'A B'])).toBe(
      `opencove note list --title 'A B' --project "@self"`,
    )
    expect(projectWideCommand(['note', 'list', '--root-canvas', '--state', 'done'])).toBe(
      'opencove note list --state done --project "@self"',
    )
    expect(projectWideCommand(['task', 'list', '--project', 'Lab', '--space=Main'])).toBe(
      'opencove task list --project Lab',
    )
  })
})

describe('--fields that no returned row has', () => {
  it('agent list --fields id says id is nodeId here', async () => {
    const f = fixture()
    expect(await run(['agent', 'list', '--fields', 'id'], f.io)).toBe(2)
    expect(JSON.parse(f.err().trim()).error.hint).toBe('"id" is "nodeId" here.')
    // text and url are content names (data.text, data.url): an explicit --fields text asks for
    // the note's text, which the list reads per note (cliListDetailFields.spec.ts).
    const g = fixture()
    expect(await run(['note', 'list', '--fields', 'text,url'], g.io)).toBe(0)
    const h = fixture()
    expect(await run(['note', 'list', '--fields', 'body'], h.io)).toBe(2)
    expect(JSON.parse(h.err().trim()).error.message).toMatch(/^Unknown fields: body\. /)
  })

  it('names the fields rows have, at most 12, for a declared field no row carries', async () => {
    const f = fixture()
    expect(await run(['agent', 'list', '--fields', 'nodeId,blockedReason'], f.io)).toBe(0)
    const notice = f.err().trim()
    expect(notice).toMatch(/^Notice: no returned row has blockedReason\. Rows have: nodeId, /)
    expect(notice).not.toContain('"blockedReason"')
    expect(f.json().agents).toEqual([{ nodeId: 'agent-main' }])
  })

  it('a node list notice also names the fields rows have and the alias', async () => {
    const f = fixture()
    expect(await run(['note', 'list', '--fields', 'id,data.status'], f.io)).toBe(0)
    const notice = f.err().trim()
    expect(notice).toContain('data.status (note)')
    expect(notice).toMatch(/Rows have: id, [^"]*\.$/)
    expect(notice.split('Rows have: ')[1].split(', ').length).toBeLessThanOrEqual(13)
  })
})

describe('outside OpenCove a list never suggests @self', () => {
  it.each(paths)('%s %s: -o table names the project by ID in the footer', async (...path) => {
    const f = fixture(false)
    expect(await run([...path, '--space', space.id, '-o', 'table'], f.io)).toBe(0)
    expect(f.out().trimEnd().split('\n').at(-1)).toMatch(
      new RegExp(` · \\d+ more elsewhere in this project \\(--project ${project.id}\\)$`),
    )
  })

  it.each(paths)('%s %s: the --all refusal leaves the project to the list', async (...path) => {
    const f = fixture(false)
    expect(await run([...path, '--all', '--space', space.id], f.io)).toBe(2)
    const error = JSON.parse(f.err().trim().split('\n').at(-1)!).error
    expect(error.next).toEqual([`opencove ${path.join(' ')}`])
  })
})
