// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { help } from '../../../src/app/cli/core/help'
import { commands } from '../../../src/app/cli/commands'
import { identityFixture, project, space } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const note = {
  id: 'node-note01',
  projectId: project.id,
  spaceId: space.id,
  kind: 'note',
  title: 'Progress',
  frame,
  data: { kind: 'note', text: 'Review started' },
}
const website = {
  ...note,
  id: 'node-web001',
  kind: 'website',
  title: 'Preview',
  data: { kind: 'website', url: 'https://example.com/', pinned: false },
}
const nodes = [note, website]

/**
 * A Worker double: node.update answers with the replaced values in "previous" unless `older`,
 * node.delete with the removed note's data.
 */
function fixture(older = false) {
  const f = identityFixture(true)
  f.values['node.list'] = { projectId: project.id, spaceId: space.id, revision: 4, nodes }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const byId = nodes.find(item => item.id === request.payload?.nodeId)
    if ((request.id === 'node.get' || request.id === 'node.update') && byId) {
      f.requests.push(request)
      if (request.id === 'node.get') {
        return new Response(JSON.stringify({ ok: true, value: { node: byId } }))
      }
      const data = request.payload.data ?? {}
      const previous = Object.fromEntries(
        Object.keys(data).map(key => [key, (byId.data as Record<string, unknown>)[key]]),
      )
      const value = {
        changed: true,
        revision: 5,
        node: { ...byId, data: { ...byId.data, ...data } },
        ...(older ? {} : { previous: { data: previous } }),
      }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    if (request.id === 'node.delete') {
      f.requests.push(request)
      const row = {
        target: note.id,
        ok: true,
        changed: true,
        node: {
          id: note.id,
          kind: 'note',
          title: note.title,
          projectId: project.id,
          spaceId: space.id,
          runningSession: false,
          linkedTaskId: null,
          linkedAgentNodeId: null,
          ...(older ? {} : { data: note.data }),
        },
      }
      const value = {
        changed: 1,
        failed: 0,
        dryRun: false,
        requiresIncludingSelf: false,
        revision: 6,
        results: [row],
        warnings: [],
        nodeId: note.id,
      }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    return original(url, init)
  }
  return f
}

async function outcome(argv: string[], older = false) {
  const f = fixture(older)
  let err = ''
  f.io.stderr.write = s => void (err += s)
  const code = await run(argv, f.io)
  return { code, out: f.out(), err }
}

describe('a write returns what it replaced', () => {
  it('note update prints previous, and --fields previous selects it', async () => {
    const all = await outcome(['note', 'update', 'Progress', '--text', 'Review done'])
    expect(all.err).toBe('')
    expect(all.code).toBe(0)
    expect(JSON.parse(all.out)).toMatchObject({
      node: { data: { text: 'Review done' } },
      previous: { data: { text: 'Review started' } },
    })
    const only = await outcome([
      'note',
      'update',
      'Progress',
      '--text',
      'Review done',
      '--fields',
      'previous',
    ])
    expect(only.code).toBe(0)
    const parsed = JSON.parse(only.out)
    expect(parsed.previous).toEqual({ data: { text: 'Review started' } })
    expect(parsed.node).toEqual({})
  })

  it('--fields previous.data.text reaches the replaced text', async () => {
    const result = await outcome([
      'node',
      'update',
      'Progress',
      '--text',
      'Review done',
      '--fields',
      'previous.data.text',
    ])
    expect(result.code).toBe(0)
    expect(JSON.parse(result.out).previous).toEqual({ data: { text: 'Review started' } })
  })

  it('each row of a bulk node update carries previous', async () => {
    const result = await outcome([
      'node',
      'update',
      '--node',
      'Preview',
      '--node',
      'Preview',
      '--pinned',
      '--fields',
      'results.previous',
    ])
    expect(result.code).toBe(0)
    const rows = JSON.parse(result.out).results
    expect(rows[0]).toEqual({ previous: { data: { pinned: false } } })
  })

  it('node delete rows carry the removed data; --fields results.node.data selects it', async () => {
    const result = await outcome(['node', 'delete', 'Progress', '--fields', 'results.node.data'])
    expect(result.code).toBe(0)
    expect(JSON.parse(result.out).results).toEqual([
      { node: { data: { kind: 'note', text: 'Review started' } } },
    ])
  })

  it('an older Worker without previous or data is not a failure', async () => {
    const update = await outcome(
      ['note', 'update', 'Progress', '--text', 'Review done', '--fields', 'previous'],
      true,
    )
    expect(update.code).toBe(0)
    expect(JSON.parse(update.out)).not.toHaveProperty('previous')
    const removed = await outcome(
      ['node', 'delete', 'Progress', '--fields', 'results.node.data'],
      true,
    )
    expect(removed.code).toBe(0)
  })

  it('the Result line of every update verb names previous', () => {
    for (const path of [
      'node update',
      'note update',
      'task update',
      'task done',
      'website update',
    ]) {
      expect(help(commands, path.split(' ')), path).toMatch(/^Result: \{previous, node\{/m)
    }
  })

  it('"opencove undo" says where the replaced values are', async () => {
    const f = fixture()
    let err = ''
    f.io.stderr.write = s => void (err += s)
    expect(await run(['undo'], f.io)).toBe(2)
    const error = JSON.parse(err.trim().split('\n').at(-1)!).error
    expect(error.message).toContain('A write returns "previous" (what it replaced)')
    expect(error.message).toContain('"node delete" returns the removed note, task or website')
    expect(error.message).not.toContain('previous values')
    expect(error.next).toEqual(['opencove activity list'])
  })
})
