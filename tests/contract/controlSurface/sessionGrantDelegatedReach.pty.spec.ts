// @vitest-environment node
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { createPtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'

const identity = { projectId: 'home-project', spaceId: 'home-space', nodeId: 'home-node' }

async function fixture() {
  let emitData: (event: { sessionId: string; data: string }) => void = () => undefined
  const ptyRuntime = {
    spawnSession: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    onData: (listener: typeof emitData) => {
      emitData = listener
      return () => undefined
    },
    onExit: () => () => undefined,
  }
  const grants = new SessionGrantRegistry(() => true)
  const service = createPtyStreamService({
    token: 'owner',
    sessionGrants: grants,
    webSessions: new WebSessionManager(),
    now: () => new Date(),
    ptyRuntime: ptyRuntime as never,
    replayWindowMaxBytes: 1000,
  })
  service.hub.registerSessionMetadata({
    sessionId: 'home-secret-session',
    kind: 'terminal',
    startedAt: new Date().toISOString(),
    cwd: '/',
    command: 'sh',
    args: [],
  } as never)
  emitData({ sessionId: 'home-secret-session', data: 'SECRET-HOME-OUTPUT' })
  const server = createServer()
  server.on('upgrade', (req, socket, head) =>
    service.handleUpgrade(req, socket, head, { listenerRole: 'private' }),
  )
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const connect = (token: string) =>
    new Promise<
      { ws: WebSocket; frames: { type: string }[] } | { refused: IncomingMessage; body: string }
    >((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/pty`, 'opencove-pty.v1', {
        headers: { authorization: `Bearer ${token}` },
      })
      const frames: { type: string }[] = []
      ws.on('message', message => frames.push(JSON.parse(String(message))))
      ws.on('open', () => resolve({ ws, frames }))
      ws.on('unexpected-response', (_req, res) => {
        let body = ''
        res.on('data', chunk => {
          body += String(chunk)
        })
        res.on('end', () => resolve({ refused: res, body }))
      })
      ws.on('error', error => reject(error))
    })
  const dispose = () => {
    service.dispose()
    server.closeAllConnections()
    server.close()
  }
  return { grants, connect, dispose }
}

it('refuses a delegated grant at the /pty upgrade, so no agent state or terminal output is served', async () => {
  const f = await fixture()
  try {
    const remote = f.grants.issue({ ...identity, sessionId: 'remote', delegated: true })
    const result = await f.connect(remote.token)
    if (!('refused' in result)) {
      result.ws.send(
        JSON.stringify({
          type: 'hello',
          protocolVersion: 1,
          client: { kind: 'cli' },
          agentRunEvents: 1,
        }),
      )
      result.ws.send(
        JSON.stringify({ type: 'attach', sessionId: 'home-secret-session', afterSeq: 0 }),
      )
      await new Promise(resolve => setTimeout(resolve, 300))
      result.ws.close()
      throw new Error(
        `A delegated grant was admitted; frames: ${result.frames.map(frame => frame.type).join(',')}`,
      )
    }
    expect(result.refused.statusCode).toBe(403)
    expect(JSON.parse(result.body)).toMatchObject({
      ok: false,
      error: {
        code: 'common.forbidden',
        details: { reason: 'canvas_unreachable', operationId: 'pty' },
      },
    })
    expect(result.body).not.toContain('SECRET-HOME-OUTPUT')
  } finally {
    f.dispose()
  }
})

it('still serves a grant that is not delegated over /pty exactly as before', async () => {
  const f = await fixture()
  try {
    const local = f.grants.issue({ ...identity, sessionId: 'local' })
    const result = await f.connect(local.token)
    if ('refused' in result) {
      throw new Error(`Refused with ${result.refused.statusCode}`)
    }
    result.ws.send(
      JSON.stringify({
        type: 'hello',
        protocolVersion: 1,
        client: { kind: 'cli' },
        agentRunEvents: 1,
      }),
    )
    await vi.waitFor(() =>
      expect(result.frames.map(frame => frame.type)).toEqual(
        expect.arrayContaining(['hello_ack', 'agent.baseline']),
      ),
    )
    result.ws.send(
      JSON.stringify({ type: 'attach', sessionId: 'home-secret-session', afterSeq: 0 }),
    )
    await vi.waitFor(() =>
      expect(result.frames.map(frame => frame.type)).toEqual(
        expect.arrayContaining(['attached', 'data']),
      ),
    )
    result.ws.close()
  } finally {
    f.dispose()
  }
})
