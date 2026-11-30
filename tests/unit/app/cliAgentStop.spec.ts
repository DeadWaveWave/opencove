// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const cleanup = { attempted: true, ok: true }

function fixture(kind = 'agent', sessionId: string | null = 'session') {
  const f = identityFixture()
  let stderr = ''
  f.io.stderr.write = text => {
    stderr += text
  }
  f.values['node.get'] = { node: { ...node, kind, sessionId } }
  f.values['node.delete'] = {
    revision: 2,
    projectId: node.projectId,
    spaceId: node.spaceId,
    nodeId: node.id,
    runtimeCleanup: cleanup,
  }
  return {
    ...f,
    stderr: () => stderr,
    error: () => JSON.parse(stderr.trim().split('\n').at(-1)!).error,
  }
}
const stop = ['agent', 'stop', '--node', 'Shell']

it('closes an agent window with node.delete, never with session.stopNode', async () => {
  const f = fixture()
  expect(await run(stop, f.io)).toBe(0)
  const ids = f.requests.map(r => r.id).filter(id => ['node.get', 'node.delete'].includes(id))
  expect(ids).toContain('node.get')
  expect(ids.filter(id => id === 'node.delete')).toHaveLength(1)
  expect(ids.at(-1)).toBe('node.delete') // The window is read first and only then closed.
  expect(f.requests.find(r => r.id === 'node.delete')?.payload).toEqual({ nodeId: node.id })
  expect(
    f.requests.some(r =>
      [
        'session.stopNode',
        'session.kill',
        'session.writeNode',
        'system.operation.describe',
      ].includes(r.id),
    ),
  ).toBe(false)
})

it('returns the node, its session, closed: true and the runtime cleanup', async () => {
  const f = fixture()
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    nodeId: node.id,
    sessionId: 'session',
    closed: true,
    runtimeCleanup: cleanup,
  })
  expect(f.stderr()).toBe('')
})

it('closes an agent window that has no session, such as one that already exited', async () => {
  const f = fixture('agent', null)
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ sessionId: null, closed: true })
})

it('prints a notice and still exits 0 when the runtime cleanup could not be confirmed', async () => {
  const f = fixture()
  f.values['node.delete'] = {
    nodeId: node.id,
    runtimeCleanup: { attempted: true, ok: false },
  }
  expect(await run(stop, f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    closed: true,
    runtimeCleanup: { attempted: true, ok: false },
  })
  expect(f.stderr()).toBe(
    'Notice: the window was closed, but OpenCove could not confirm that its agent process stopped.\n',
  )
})

it('refuses a terminal with the node delete hint and deletes nothing', async () => {
  const f = fixture('terminal')
  expect(await run(stop, f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error()).toMatchObject({
    code: 'node.unsupported_operation',
    message: expect.stringContaining('terminal'),
    hint: `To close it anyway, run "opencove node delete --node ${node.id}".`,
  })
  expect(f.requests.some(r => ['node.delete', 'session.stopNode'].includes(r.id))).toBe(false)
})

it('answers agent.not_found for a window that is neither an agent nor a terminal', async () => {
  const f = fixture('note')
  expect(await run(stop, f.io)).toBe(1)
  expect(f.error().code).toBe('agent.not_found')
  expect(f.requests.some(r => r.id === 'node.delete')).toBe(false)
})

it('resolves the full literal name that the canvas displays', async () => {
  const f = fixture()
  const named = { ...node, kind: 'agent', sessionId: 'session', title: 'codex · Reviewer' }
  f.values['node.list'] = { nodes: [named] }
  f.values['node.get'] = { node: named }
  expect(await run(['agent', 'stop', '--node', 'codex · Reviewer'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'node.delete')?.payload).toEqual({ nodeId: node.id })
})

it('reads the node fresh and does not close it after the Worker refuses the delete', async () => {
  const f = fixture()
  const fetch = f.io.fetch
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'node.delete'
      ? new Response(JSON.stringify({ ok: false, error: { code: 'node.not_found' } }))
      : fetch(url, init)
  expect(await run(stop, f.io)).toBe(1)
  expect(f.out()).toBe('')
  expect(f.error().code).toBe('node.not_found')
})

it('requires --node, and its offline help says it closes the window and keeps replies', async () => {
  const f = fixture()
  expect(await run(['agent', 'stop'], f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  expect(await run(['agent', 'stop', '--help'], f.io)).toBe(0)
  const help = f.out()
  expect(help).toContain('the same as Close in the app')
  expect(help).toContain('30 days')
  expect(help).toContain('Terminals are refused')
  expect(help).not.toContain('not_running')
  expect(help).not.toContain('keeping the canvas node')
  expect(f.fetch).not.toHaveBeenCalled()
})
