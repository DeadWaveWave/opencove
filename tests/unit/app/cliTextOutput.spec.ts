// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { identityFixture, node, who } from './cliIdentity.helpers'

/** CJK, quotes and a backslash: JSON would escape them; -o text must not. */
const TEXT = '進捗 "done" C:\\repo\nsecond line'
const TERMINAL_ID = '11111111-2222-4333-8444-555555555555'

const terminalNode = {
  id: TERMINAL_ID,
  kind: 'terminal',
  title: 'Tests',
  projectId: who.projectId,
  spaceId: who.spaceId,
  frame: { x: 0, y: 0, width: 520, height: 360 },
  data: { kind: 'terminal' },
  sessionId: 'session-1',
  terminal: { state: 'running', sessionId: 'session-1', exitCode: null, command: 'npm test' },
}

function fixtureWith(values: Record<string, unknown>) {
  const f = identityFixture()
  Object.assign(f.values, values)
  return f
}
/** A canvas node the fixture both lists (for the name) and returns from node.get. */
function nodeFixture(kind: string, title: string, data: Record<string, unknown>) {
  const target = { ...node, kind, title, data }
  return fixtureWith({ 'node.get': { node: target }, 'node.list': { nodes: [target] } })
}

describe('-o text prints the declared text alone', () => {
  it.each([
    ['note', { text: TEXT }],
    ['task', { requirement: TEXT, status: 'todo' }],
  ])('node get on a %s prints its text unescaped', async (kind, data) => {
    const f = nodeFixture(kind, 'Progress', data)
    expect(await run(['node', 'get', 'Progress', '-o', 'text'], f.io)).toBe(0)
    expect(f.out()).toBe(TEXT + '\n')
  })

  it('note get prints the same text as node get', async () => {
    const f = nodeFixture('note', 'Progress', { text: TEXT })
    expect(await run(['note', 'get', 'Progress', '-o', 'text'], f.io)).toBe(0)
    expect(f.out()).toBe(TEXT + '\n')
  })

  it('refuses node get -o text on a kind without a text, after naming it', async () => {
    const f = nodeFixture('website', 'Docs', { url: 'x' })
    expect(await run(['node', 'get', 'Docs', '-o', 'text'], f.io)).toBe(2)
    expect(f.out()).toBe('')
    expect(f.error().message).toBe(
      '"Docs" is a website; -o text reads a note\'s text or a task\'s requirement.',
    )
  })

  it('fs read prints the content as read, without adding a second newline', async () => {
    const f = fixtureWith({ 'filesystem.readFileText': { content: TEXT + '\n' } })
    expect(await run(['fs', 'read', 'README.md', '-o', 'text'], f.io)).toBe(0)
    expect(f.out()).toBe(TEXT + '\n')
  })

  it('session final prints the final message', async () => {
    const f = fixtureWith({
      'session.finalMessage': { sessionId: 's', provider: 'codex', message: TEXT },
    })
    expect(await run(['session', 'final', '--session', 's', '-o', 'text'], f.io)).toBe(0)
    expect(f.out()).toBe(TEXT + '\n')
  })

  it('terminal read prints the lines, one per line', async () => {
    const f = fixtureWith({
      'node.get': { node: terminalNode },
      'session.presentationSnapshot': {
        sessionId: 'session-1',
        cols: 80,
        rows: 5,
        bufferKind: 'normal',
        serializedScreen: '進捗 "ok"\r\nC:\\repo',
      },
    })
    expect(await run(['terminal', 'read', TERMINAL_ID, '-o', 'json'], f.io)).toBe(0)
    const { lines } = JSON.parse(f.out()) as { lines: string[] }
    expect(lines).toEqual(['進捗 "ok"', 'C:\\repo'])
    const text = fixtureWith({ 'node.get': f.values['node.get'] })
    text.values['session.presentationSnapshot'] = f.values['session.presentationSnapshot']
    expect(await run(['terminal', 'read', TERMINAL_ID, '-o', 'text'], text.io)).toBe(0)
    expect(text.out()).toBe(lines.join('\n') + '\n')
  })

  it('an empty text prints nothing and exits 0', async () => {
    const f = nodeFixture('note', 'Progress', { text: '' })
    expect(await run(['node', 'get', 'Progress', '-o', 'text'], f.io)).toBe(0)
    expect(f.out()).toBe('')
  })

  it('skill already prints text: -o text changes nothing', async () => {
    const plain = identityFixture()
    const text = identityFixture()
    expect(await run(['skill', 'read'], plain.io)).toBe(0)
    expect(await run(['skill', 'read', '-o', 'text'], text.io)).toBe(0)
    expect(text.out()).toBe(plain.out())
  })

  it('help already prints text: -o text changes nothing', async () => {
    const plain = identityFixture()
    const text = identityFixture()
    expect(await run(['help', 'output'], plain.io)).toBe(0)
    expect(await run(['help', 'output', '-o', 'text'], text.io)).toBe(0)
    expect(text.out()).toBe(plain.out())
  })
})

describe('a command without a declared text', () => {
  const declared = commands
    .filter(command => command.render?.text)
    .map(command => command.path.join(' '))

  it('is refused before connecting, listing the declared commands', async () => {
    const f = identityFixture()
    expect(await run(['node', 'list', '-o', 'text'], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.out()).toBe('')
    expect(f.error()).toMatchObject({
      code: 'cli.usage',
      message: `"node list" has no text output; -o text works on: ${declared.join(', ')}.`,
      next: ['opencove node list'],
    })
    expect(declared).toEqual(
      expect.arrayContaining(['terminal read', 'agent read', 'note get', 'fs read']),
    )
    expect(declared).not.toContain('website get')
  })

  it('reads like the -o table refusal and comes from the same rule', async () => {
    const f = identityFixture()
    expect(await run(['node', 'get', 'Progress', '--output=table'], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toMatch(/^"node get" has no table output; -o table works on: /)
    expect(f.error().next).toEqual(['opencove node get Progress'])
  })
})

describe('-o text beside other output options', () => {
  it.each([
    [['--fields', 'node.title'], '--fields shapes'],
    [['--limit', '3', '--pretty'], '--limit and --pretty shape'],
  ])('refuses %j before connecting', async (extra, named) => {
    const f = identityFixture()
    expect(await run(['note', 'get', 'Progress', '-o', 'text', ...extra], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toBe(`-o text prints the text whole; ${named} JSON only.`)
    expect(f.error().next).toEqual(['opencove note get Progress -o text'])
  })

  it('-q never combines with -o text: the existing -q/--output conflict applies', async () => {
    const f = identityFixture()
    expect(await run(['node', 'create', 'note', '--text', 'x', '-q', '-o', 'text'], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toBe('Cannot use --quiet and --output together')
  })

  it('--json and -o text name the form the caller gave', async () => {
    const f = identityFixture()
    expect(await run(['note', 'get', 'Progress', '--json', '-o', 'text'], f.io)).toBe(2)
    expect(f.error().message).toBe('Use --json or -o text, not both.')
  })

  it('agent read -o text reads one agent', async () => {
    const f = identityFixture()
    expect(await run(['agent', 'read', '--node', 'a', '--node', 'b', '-o', 'text'], f.io)).toBe(2)
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toBe('-o text reads one agent; give one --node.')
  })
})

it.each([
  [['node', 'list', '-otext', '--pretty'], 'opencove node list --pretty'],
  [['node', 'get', 'Progress', '-otable'], 'opencove node get Progress'],
])('drops an attached -o value from the next of %j', async (argv, next) => {
  const f = identityFixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().next).toEqual([next])
})

describe('agent read -o text without the whole reply', () => {
  const agentRead = commands.find(c => c.path.join(' ') === 'agent read')!
  const textOf = (result: Record<string, unknown>) => {
    let stderr = ''
    const io = { ...identityFixture().io, stderr: { write: (s: string) => void (stderr += s) } }
    const out = agentRead.textOutput!(result, { io, options: { output: 'text' }, render: () => '' })
    return { out, stderr }
  }

  it('says on stderr that there is no reply text, instead of printing nothing', () => {
    const { out, stderr } = textOf({ nodeId: 'n1', message: null, outcome: 'running' })
    expect(out).toBe('')
    expect(stderr).toMatch(/^Notice: no reply text/)
  })

  it('a cut reply prints what there is: the read itself already said it was cut', () => {
    expect(textOf({ nodeId: 'n1', message: 'partial', truncated: true }).out).toBe('partial\n')
  })

  it('a whole reply prints alone', () => {
    expect(textOf({ nodeId: 'n1', message: 'done' })).toEqual({ out: 'done\n', stderr: '' })
  })
})
