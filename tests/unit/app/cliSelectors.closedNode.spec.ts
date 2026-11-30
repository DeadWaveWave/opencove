// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const closedId = '3f2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5b'
const reply = {
  nodeId: closedId,
  sessionId: 'session-gone',
  turnId: 'turn-1',
  outcome: 'completed',
  message: 'Initial stub reply',
  truncated: false,
  source: 'hook',
  persisted: true,
  nodeClosed: true,
}

/** A Worker that no longer knows the node: node.get is not_found and node.list omits it. */
function closedWorld() {
  const f = identityFixture()
  f.values['agent.finalMessage'] = reply
  f.values['agent.history.clear'] = {
    nodeId: closedId,
    memoryRemoved: 0,
    archive: { status: 'cleared', removed: 1 },
  }
  f.values['node.list'] = { nodes: [node] }
  const original = f.io.fetch
  let stderr = ''
  f.io.stderr.write = text => {
    stderr += text
  }
  f.io.fetch = vi.fn(async (url, init) => {
    const request = JSON.parse(String(init?.body))
    if (request.id === 'node.get') {
      f.requests.push(request)
      return new Response(JSON.stringify({ ok: false, error: { code: 'node.not_found' } }))
    }
    return original(url, init)
  })
  return {
    ...f,
    stderr: () => stderr,
    error: () => JSON.parse(stderr.trim().split('\n').at(-1)!).error,
  }
}
const calls = (f: ReturnType<typeof closedWorld>, id: string) =>
  f.requests.filter(request => request.id === id)

it('passes a full UUID that no longer exists straight through for agent read', async () => {
  const f = closedWorld()
  expect(await run(['agent', 'read', '--node', closedId, '-o', 'json'], f.io)).toBe(0)
  expect(calls(f, 'agent.finalMessage')[0].payload).toEqual({ nodeId: closedId })
  expect(JSON.parse(f.out())).toMatchObject({ nodeClosed: true, message: 'Initial stub reply' })
})

it('passes it through for an exact turn too, and for agent history clear', async () => {
  const f = closedWorld()
  expect(
    await run(['agent', 'read', '--node', closedId, '--turn', 'turn-1', '-o', 'json'], f.io),
  ).toBe(0)
  expect(calls(f, 'agent.finalMessage')[0].payload).toEqual({ nodeId: closedId, turnId: 'turn-1' })
  expect(await run(['agent', 'history', 'clear', '--node', closedId], f.io)).toBe(0)
  expect(calls(f, 'agent.history.clear')[0].payload).toEqual({ nodeId: closedId })
})

it.each(['3f2b8c1e', 'Reviewer'])(
  'still resolves a prefix or name of a closed node as not found: %s',
  async selector => {
    const f = closedWorld()
    expect(await run(['agent', 'read', '--node', selector], f.io)).toBe(1)
    expect(f.error().code).toBe('node.not_found')
    expect(calls(f, 'agent.finalMessage')).toEqual([])
  },
)

it.each([
  ['agent', 'get'],
  ['node', 'get'],
])('keeps %s %s strict about a full UUID that no longer exists', async (...path) => {
  const f = closedWorld()
  expect(await run([...path, '--node', closedId], f.io)).toBe(1)
  expect(f.error().code).toBe('node.not_found')
})

it('tells the reader that the window was closed and for how long its replies are kept', async () => {
  const f = closedWorld()
  expect(await run(['agent', 'read', '--node', closedId], f.io)).toBe(0)
  expect(f.out()).toBe('Initial stub reply\n')
  expect(f.stderr()).toContain('this window was closed')
  expect(f.stderr()).toContain('30 days')
})
