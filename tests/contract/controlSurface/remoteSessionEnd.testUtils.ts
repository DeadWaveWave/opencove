import { vi } from 'vitest'
import type { WebSocket } from 'ws'
import { InMemoryWebSocket } from '../../support/inMemoryWebSocket'
import type { ControlSurfacePtyRuntime } from '../../../src/app/main/controlSurface/handlers/sessionPtyRuntime'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { createMultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import { createPtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'

/** The smallest window a Hub accepts. */
export const REPLAY_WINDOW_MAX_BYTES = 64_000
const HUB_FLUSH_MS = 32
const RECONNECT_MS = 500

function idleRuntime(): ControlSurfacePtyRuntime {
  return {
    spawnSession: async () => ({ sessionId: 'unused' }),
    write: () => undefined,
    resize: async () => {
      throw new Error('unused')
    },
    kill: () => undefined,
    onData: () => () => undefined,
    onExit: () => () => undefined,
  }
}

function registerSession(hub: PtyStreamHub, sessionId: string): void {
  hub.registerSessionMetadata({
    sessionId,
    kind: 'terminal',
    startedAt: '2026-01-01T00:00:00.000Z',
    cwd: '/work',
    command: '/bin/sh',
    args: [],
    cols: 80,
    rows: 24,
  })
}

/** Lets every promise that is ready run on. No step of the world below waits for real time. */
async function settlePromises(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    // eslint-disable-next-line no-await-in-loop -- each turn runs what the previous one released
    await Promise.resolve()
  }
}

export type EndedAtHome = { homeSessionId: string; exitCode: number; output: string }

/**
 * A home Worker and a remote Worker with the real PTY stream hubs and the real endpoint proxy
 * between them, and a link whose every message is moved by a step of the test. Fake timers must
 * be installed. The remote side is what every release from 0.5 on does: output goes to the
 * subscribers of a session, its exit to every client, and an attach replays both.
 */
export async function createRemoteSessionWorld() {
  let linkIsUp = true
  let remoteHasAddress = true
  let repliesAreLost = false
  let connectionCount = 0
  let requests: Array<{ sessionId: string; arrive: () => void }> = []
  let snapshotRequests: Array<{ take: () => Promise<object>; arrive: () => void }> = []
  const answeredSpawns = new Map<string, string>()
  let connection: { clientId: string; socket: InMemoryWebSocket } | null = null
  const closing = new Set<InMemoryWebSocket>()

  const remoteHub = new PtyStreamHub({
    ptyRuntime: idleRuntime(),
    replayWindowMaxBytes: REPLAY_WINDOW_MAX_BYTES,
  })

  const disconnect = (): void => {
    if (connection) {
      remoteHub.unregisterClient(connection.clientId)
    }
    connection = null
    requests = []
    repliesAreLost = false
  }

  InMemoryWebSocket.accept = socket => {
    if (!linkIsUp) {
      queueMicrotask(() => {
        socket.emit('error', new Error('connect ECONNREFUSED'))
        socket.drop()
      })
      return
    }
    const clientId = `home-${++connectionCount}`
    const reply = (raw: string): void => {
      if (connection?.socket === socket && !repliesAreLost) {
        const message = JSON.parse(raw) as { type: string; sessionId: string }
        if (message.type === 'exit' && answeredSpawns.has(message.sessionId)) {
          announcedExits.add(message.sessionId)
        }
        socket.receive(raw)
      }
    }
    socket.onLocalClose = () => {
      if (connection?.socket === socket) {
        disconnect()
      }
    }
    socket.onSend = raw => {
      const message = JSON.parse(raw) as { type: string; sessionId: string; afterSeq?: number }
      if (message.type === 'hello') {
        const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: reply, close: () => {} }
        remoteHub.registerClient({ clientId, kind: 'unknown', ws: ws as unknown as WebSocket })
        reply(
          JSON.stringify({
            type: 'hello_ack',
            protocolVersion: 1,
            server: { instanceId: 'remote' },
            capabilities: { geometryCommitAck: 1 },
          }),
        )
      } else if (message.type === 'attach') {
        requests.push({
          sessionId: message.sessionId,
          arrive: () =>
            remoteHub.attach({
              clientId,
              sessionId: message.sessionId,
              afterSeq: message.afterSeq ?? null,
              role: 'controller',
            }),
        })
      }
    }
    connection = { clientId, socket }
    queueMicrotask(() => socket.open())
  }

  // The home Worker fetches a presentation snapshot over HTTP, not over the stream.
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const { payload } = JSON.parse(init.body) as { payload: { sessionId: string } }
    let answer: Promise<object> | null = null
    const take = (): Promise<object> =>
      (answer ??= remoteHub
        .presentationSnapshotSession(payload.sessionId)
        .then(value => ({ ok: true, value }))
        .catch(() => ({ ok: false, error: { code: 'session.not_found' } })))
    await new Promise<void>(resolve => {
      snapshotRequests.push({ take, arrive: resolve })
    })
    const body = JSON.stringify({ __opencoveControlEnvelope: true, ...(await take()) })
    return { status: 200, text: async () => body }
  })

  const runtime = createMultiEndpointPtyRuntime({
    localRuntime: idleRuntime(),
    topology: {
      resolveRemoteEndpointConnection: async () =>
        remoteHasAddress ? { hostname: '127.0.0.1', port: 1, token: 'token' } : null,
    } as unknown as WorkerTopologyStore,
    disposeLocalRuntime: false,
  })
  const home = createPtyStreamService({
    token: 'home',
    webSessions: new WebSessionManager(),
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    ptyRuntime: runtime,
    replayWindowMaxBytes: REPLAY_WINDOW_MAX_BYTES,
  })
  const ended: EndedAtHome[] = []
  const announcedExits = new Set<string>()
  runtime.onExit(({ sessionId, exitCode }) => {
    ended.push({
      homeSessionId: sessionId,
      exitCode,
      output: home.hub.snapshotSession(sessionId).scrollback,
    })
  })

  const world = {
    /** Every session end the home Worker announced, with the output it held at that moment. */
    ended,
    /** Remote sessions the home Worker knew when it received their exit. */
    announcedExits,
    homeHub: home.hub,
    homeSessionId: (remoteSessionId: string) => answeredSpawns.get(remoteSessionId)!,
    /** The rendered screens of one session at home and on the remote Worker. */
    screens: async (homeSessionId: string, remoteSessionId: string): Promise<[string, string]> => {
      const reads = Promise.all([
        home.hub.presentationSnapshotSession(homeSessionId),
        remoteHub.presentationSnapshotSession(remoteSessionId),
      ])
      await world.settle()
      const [atHome, atRemote] = await reads
      return [atHome.serializedScreen, atRemote.serializedScreen]
    },
    start: (remoteSessionId: string) => registerSession(remoteHub, remoteSessionId),
    print: (remoteSessionId: string, data: string) => {
      if (remoteHub.hasSession(remoteSessionId)) {
        remoteHub.handlePtyData(remoteSessionId, data)
        vi.advanceTimersByTime(HUB_FLUSH_MS)
      }
    },
    exit: (remoteSessionId: string, exitCode: number) => {
      if (remoteHub.hasSession(remoteSessionId)) {
        remoteHub.handlePtyExit(remoteSessionId, exitCode)
      }
    },
    /** The spawn answer reaches the home Worker, which registers and attaches the session. */
    spawnAnswered: (remoteSessionId: string): string => {
      const homeSessionId = runtime.registerRemoteSession({
        endpointId: 'remote',
        remoteSessionId,
      })
      registerSession(home.hub, homeSessionId)
      answeredSpawns.set(remoteSessionId, homeSessionId)
      return homeSessionId
    },
    requestsArrive: () => {
      const arriving = requests
      requests = []
      arriving.forEach(request => request.arrive())
    },
    /** From here on, what the remote Worker sends on this connection never arrives. */
    repliesGetLost: () => {
      repliesAreLost = true
    },
    linkDrops: () => {
      linkIsUp = false
      const dropped = connection?.socket
      disconnect()
      dropped?.drop()
    },
    linkIsBack: () => {
      linkIsUp = true
      remoteHasAddress = true
      vi.advanceTimersByTime(RECONNECT_MS)
    },
    /** The SSH tunnel to the remote Worker is gone, and with it the address to connect to. */
    tunnelDrops: () => {
      remoteHasAddress = false
      world.linkDrops()
    },
    /** The home Worker tries to connect again, whatever comes of it. */
    reconnectIsDue: () => {
      vi.advanceTimersByTime(RECONNECT_MS)
    },
    /** The remote Worker closes the stream: for a round trip it is closing, and not yet closed. */
    streamIsClosing: () => {
      const socket = connection?.socket
      disconnect()
      if (socket) {
        socket.startClosing()
        closing.add(socket)
      }
    },
    streamIsClosed: () => {
      closing.forEach(socket => socket.drop())
      closing.clear()
    },
    /** The home Worker needs the connection, for something else than an attach. */
    write: (remoteSessionId: string) => {
      runtime.write(answeredSpawns.get(remoteSessionId)!, 'x')
    },
    /** The remote Worker no longer knows the session, as after its restart. */
    remoteForgets: (remoteSessionId: string) => {
      remoteHub.forgetSession(remoteSessionId)
    },
    snapshotIsTaken: () => {
      snapshotRequests.forEach(request => request.take())
    },
    snapshotArrives: () => {
      const arriving = snapshotRequests
      snapshotRequests = []
      arriving.forEach(request => request.arrive())
    },
    /** Time for a terminal to draw what it was given. */
    timePasses: () => {
      vi.advanceTimersByTime(HUB_FLUSH_MS)
    },
    settlePromises,
    /** Everything still under way arrives, until nothing moves any more. */
    settle: async () => {
      linkIsUp = true
      remoteHasAddress = true
      for (let round = 0; round < 6; round += 1) {
        world.requestsArrive()
        world.snapshotArrives()
        vi.advanceTimersByTime(RECONNECT_MS)
        // eslint-disable-next-line no-await-in-loop -- one round releases the next
        await settlePromises()
      }
    },
    /** Whether a new connection attaches a session that has already ended at home. */
    reconnectAttachesEndedSession: async (): Promise<boolean> => {
      world.linkDrops()
      world.linkIsBack()
      await settlePromises()
      return requests.some(({ sessionId }) =>
        ended.some(({ homeSessionId }) => homeSessionId === answeredSpawns.get(sessionId)),
      )
    },
    dispose: () => {
      home.dispose()
      runtime.dispose()
      InMemoryWebSocket.accept = () => undefined
      vi.unstubAllGlobals()
    },
  }
  return world
}

export type RemoteSessionWorld = Awaited<ReturnType<typeof createRemoteSessionWorld>>

/** Every way to merge sequences of these lengths, as the sequence each step is taken from. */
export function interleavings(lengths: readonly number[]): number[][] {
  if (lengths.every(length => length === 0)) {
    return [[]]
  }
  return lengths.flatMap((length, taken) =>
    length === 0
      ? []
      : interleavings(lengths.map((rest, index) => (index === taken ? rest - 1 : rest))).map(
          order => [taken, ...order],
        ),
  )
}
