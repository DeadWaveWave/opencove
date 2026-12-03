// @vitest-environment node

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { describe, expect, it, vi } from 'vitest'
import { readCellGrid, mirrorAfter } from '../../support/terminalParserHarness'
import { waitForCondition } from './controlSurfaceHttpServer.sessionStreaming.testUtils'
import { createMultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import { createPtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'
import type { ControlSurfacePtyRuntime } from '../../../src/app/main/controlSurface/handlers/sessionPtyRuntime'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'

// The front machine runs a modern ConPTY, so "no answer" (front value), "explicit null" and an old
// ConPTY host are three different outcomes on any test machine.
const FRONT = { backend: 'conpty', buildNumber: 22631 }
vi.mock('../../../src/platform/terminal/presentation/runtimeWindowsPty', () => ({
  resolveRuntimeWindowsPty: () => ({ backend: 'conpty', buildNumber: 22631 }),
}))

/**
 * A renderer behind a chained hub asks the FRONT Worker for its presentation snapshot, and that
 * snapshot is the front hub's own mirror. The mirror must therefore describe the PTY host (the
 * upstream Worker), not the machine the front Worker runs on.
 */
async function withChainedHub(
  upstream: {
    /** The `server` member of hello_ack, per connection (the last one repeats). */
    servers: unknown[]
    /** Sent as one data frame after the first attach. */
    data?: string
  },
  run: (context: {
    /** Resolves once the front hub has completed its handshake with the upstream Worker. */
    connected: () => Promise<void>
    /** Closes the upstream socket; the front proxy reconnects and handshakes again. */
    dropConnection: () => void
    recoverySnapshot: () => Promise<{ appliedSeq: number }>
    mirror: () => import('@xterm/xterm').Terminal
    homeSessionId: () => string
    snapshot: () => Promise<{ windowsPty?: unknown }>
    upstreamSnapshotRequests: () => number
  }) => Promise<void>,
): Promise<void> {
  let snapshotRequests = 0
  let connections = 0
  let activeSocket: import('ws').WebSocket | null = null
  let attachRequested: () => void = () => undefined
  const attachSeen = new Promise<void>(resolvePromise => {
    attachRequested = resolvePromise
  })
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/invoke') {
      response.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk))
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: string }
    if (body.id !== 'session.presentationSnapshot') {
      response.writeHead(404).end()
      return
    }
    snapshotRequests += 1
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({
        __opencoveControlEnvelope: true,
        ok: true,
        value: {
          sessionId: 'remote-session',
          epoch: 1,
          appliedSeq: 1,
          presentationRevision: 1,
          cols: 80,
          rows: 24,
          geometryRevision: 1,
          bufferKind: 'normal',
          cursor: { x: 0, y: 0 },
          title: null,
          serializedScreen: '',
        },
      }),
    )
  })
  const wss = new WebSocketServer({ noServer: true, handleProtocols: () => 'opencove-pty.v1' })
  server.on('upgrade', (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request))
  })
  wss.on('connection', ws => {
    connections += 1
    activeSocket = ws
    const serverForConnection = upstream.servers[Math.min(connections, upstream.servers.length) - 1]
    ws.on('message', raw => {
      const message = JSON.parse(raw.toString()) as { type?: string }
      if (message.type === 'hello') {
        ws.send(
          JSON.stringify({
            type: 'hello_ack',
            protocolVersion: 1,
            server: serverForConnection,
            capabilities: { geometryCommitAck: 1 },
          }),
        )
      } else if (message.type === 'attach') {
        // The proxy attaches only after it has processed hello_ack.
        attachRequested()
        ws.send(
          JSON.stringify({
            type: 'attached',
            sessionId: 'remote-session',
            seq: 1,
            earliestSeq: 1,
            role: 'controller',
            authorityEpoch: 1,
          }),
        )
        if (connections === 1 && upstream.data !== undefined) {
          ws.send(
            JSON.stringify({
              type: 'data',
              sessionId: 'remote-session',
              seq: 1,
              data: upstream.data,
            }),
          )
        }
      }
    })
  })
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', resolvePromise)
  })
  const port = (server.address() as AddressInfo).port
  const localRuntime: ControlSurfacePtyRuntime = {
    spawnSession: vi.fn(async () => ({ sessionId: 'local-session' })),
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    onData: vi.fn(() => () => undefined),
    onExit: vi.fn(() => () => undefined),
  }
  const runtime = createMultiEndpointPtyRuntime({
    localRuntime,
    topology: {
      resolveRemoteEndpointConnection: vi.fn(async () => ({
        hostname: '127.0.0.1',
        port,
        token: 'loopback-token',
      })),
    } as unknown as WorkerTopologyStore,
    disposeLocalRuntime: false,
  })
  const service = createPtyStreamService({
    token: 'home-token',
    webSessions: new WebSessionManager(),
    now: () => new Date('2026-07-10T00:00:00.000Z'),
    ptyRuntime: runtime,
    replayWindowMaxBytes: 64_000,
  })

  try {
    const homeSessionId = runtime.registerRemoteSession({
      endpointId: 'endpoint-1',
      remoteSessionId: 'remote-session',
    })
    service.hub.registerSessionMetadata({
      sessionId: homeSessionId,
      kind: 'terminal',
      startedAt: '2026-07-10T00:00:00.000Z',
      cwd: '/remote',
      command: 'shell',
      args: [],
      cols: 80,
      rows: 24,
    })
    await run({
      connected: () => attachSeen,
      dropConnection: () => activeSocket?.close(),
      homeSessionId: () => homeSessionId,
      recoverySnapshot: () => service.hub.recoveryPresentationSnapshotSession(homeSessionId),
      mirror: () => {
        const hub = service.hub as unknown as {
          sessions: Map<
            string,
            { presentationSession: { terminal: import('@xterm/xterm').Terminal } }
          >
        }
        const mirror = hub.sessions.get(homeSessionId)
        if (!mirror) {
          throw new Error('The hub has no mirror for the session')
        }
        return mirror.presentationSession.terminal
      },
      snapshot: () => service.hub.presentationSnapshotSession(homeSessionId),
      upstreamSnapshotRequests: () => snapshotRequests,
    })
  } finally {
    service.dispose()
    await runtime.dispose()
    wss.close()
    await new Promise<void>(resolvePromise => server.close(() => resolvePromise()))
  }
}

const server = (windowsPty?: unknown) => ({
  instanceId: 'remote-worker-instance',
  ...(windowsPty !== undefined ? { windowsPty } : {}),
})
const OLD_HOST = { backend: 'conpty', buildNumber: 19045 }

describe('a renderer behind a chained hub gets the PTY host windowsPty', () => {
  it('describes an upstream ConPTY host, whatever the front machine is', async () => {
    await withChainedHub({ servers: [server(OLD_HOST)] }, async ({ connected, snapshot }) => {
      await connected()
      expect((await snapshot()).windowsPty).toEqual(OLD_HOST)
    })
  })

  it('describes an upstream host without ConPTY as an explicit null', async () => {
    await withChainedHub({ servers: [server(null)] }, async ({ connected, snapshot }) => {
      await connected()
      expect((await snapshot()).windowsPty).toBeNull()
    })
  })

  it('learns the value from the handshake, without asking the upstream for a snapshot', async () => {
    await withChainedHub(
      { servers: [server(OLD_HOST)] },
      async ({ connected, snapshot, upstreamSnapshotRequests }) => {
        await connected()
        await snapshot()
        await snapshot()

        expect(upstreamSnapshotRequests()).toBe(0)
      },
    )
  })

  it.each([
    ['a handshake without the field (an old Worker)', server()],
    ['a malformed value', server({ backend: 'conpty', buildNumber: 'x' })],
    ['a handshake whose server member is not an object', 'worker'],
    ['a handshake without a server member', undefined],
  ])('keeps the front mirror as it is today for %s', async (_name, hello) => {
    await withChainedHub({ servers: [hello] }, async ({ connected, snapshot }) => {
      await connected()
      expect((await snapshot()).windowsPty).toEqual(FRONT)
    })
  })

  it('follows a changed value when the upstream reconnects', async () => {
    await withChainedHub(
      { servers: [server(OLD_HOST), server(null)] },
      async ({ connected, snapshot, dropConnection }) => {
        await connected()
        expect((await snapshot()).windowsPty).toEqual(OLD_HOST)

        dropConnection()

        await waitForCondition(async () => (await snapshot()).windowsPty === null, {
          timeoutMs: 8_000,
        })
      },
    )
  })

  it('parses the first live bytes of the first session with the host value, before any snapshot', async () => {
    const data = `${'a'.repeat(80)}\r\nb`
    await withChainedHub(
      { servers: [server(OLD_HOST)], data },
      async ({ recoverySnapshot, mirror }) => {
        // No presentation snapshot is requested: that call would apply the value itself.
        await waitForCondition(async () => (await recoverySnapshot()).appliedSeq >= 1)
        const reference = await mirrorAfter(data, { cols: 80, rows: 24 }, OLD_HOST)

        expect(readCellGrid(mirror()).wrapped.slice(0, 2)).toEqual([false, true])
        expect(readCellGrid(mirror())).toEqual(readCellGrid(reference.terminal))
        reference.session.dispose()
      },
    )
  })
})
