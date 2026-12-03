// @vitest-environment node

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { describe, expect, it, vi } from 'vitest'
import { createMultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import { createPtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'
import type { ControlSurfacePtyRuntime } from '../../../src/app/main/controlSurface/handlers/sessionPtyRuntime'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { resolveRuntimeWindowsPty } from '../../../src/platform/terminal/presentation/runtimeWindowsPty'

/**
 * A renderer behind a chained hub asks the FRONT Worker for its presentation snapshot, and that
 * snapshot is the front hub's own mirror. The mirror must therefore describe the PTY host (the
 * upstream Worker), not the machine the front Worker runs on.
 */
async function withChainedHub(
  upstream: { windowsPty?: unknown; include: boolean },
  run: (context: {
    /** Resolves once the front hub has completed its handshake with the upstream Worker. */
    connected: () => Promise<void>
    snapshot: () => Promise<{ windowsPty?: unknown }>
    upstreamSnapshotRequests: () => number
  }) => Promise<void>,
): Promise<void> {
  let snapshotRequests = 0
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
          ...(upstream.include ? { windowsPty: upstream.windowsPty } : {}),
        },
      }),
    )
  })
  const wss = new WebSocketServer({ noServer: true, handleProtocols: () => 'opencove-pty.v1' })
  server.on('upgrade', (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request))
  })
  wss.on('connection', ws => {
    ws.on('message', raw => {
      const message = JSON.parse(raw.toString()) as { type?: string }
      if (message.type === 'hello') {
        ws.send(
          JSON.stringify({
            type: 'hello_ack',
            protocolVersion: 1,
            server: {
              instanceId: 'remote-worker-instance',
              ...(upstream.include ? { windowsPty: upstream.windowsPty } : {}),
            },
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

describe('a renderer behind a chained hub gets the PTY host windowsPty', () => {
  it('describes an upstream ConPTY host, whatever the front machine is', async () => {
    const upstream = { backend: 'conpty', buildNumber: 19045 }
    await withChainedHub(
      { windowsPty: upstream, include: true },
      async ({ connected, snapshot }) => {
        await connected()
        expect((await snapshot()).windowsPty).toEqual(upstream)
      },
    )
  })

  it('describes an upstream host without ConPTY as an explicit null', async () => {
    await withChainedHub({ windowsPty: null, include: true }, async ({ connected, snapshot }) => {
      await connected()
      expect((await snapshot()).windowsPty).toBeNull()
    })
  })

  it('learns the value from the handshake, without asking the upstream for a snapshot', async () => {
    await withChainedHub(
      { windowsPty: { backend: 'conpty', buildNumber: 19045 }, include: true },
      async ({ connected, snapshot, upstreamSnapshotRequests }) => {
        await connected()
        await snapshot()
        await snapshot()

        expect(upstreamSnapshotRequests()).toBe(0)
      },
    )
  })

  it('an old upstream Worker (handshake without the field) leaves the front mirror as it is today', async () => {
    await withChainedHub({ include: false }, async ({ connected, snapshot }) => {
      await connected()
      expect((await snapshot()).windowsPty).toEqual(resolveRuntimeWindowsPty())
    })
  })

  it('ignores a malformed value in the handshake', async () => {
    await withChainedHub(
      { windowsPty: { backend: 'conpty', buildNumber: 'x' }, include: true },
      async ({ connected, snapshot }) => {
        await connected()
        expect((await snapshot()).windowsPty).toEqual(resolveRuntimeWindowsPty())
      },
    )
  })
})
