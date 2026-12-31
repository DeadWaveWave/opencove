import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { CONTROL_SURFACE_PROTOCOL_VERSION } from '../../src/shared/contracts/controlSurface'

interface Asked {
  /** The operation of an `/invoke`, else the path with its query. */
  what: string
  headers: IncomingHttpHeaders
}

/**
 * A server that answers as the Worker of one release does when it is asked for its version, and `{}`
 * to everything else. It keeps what it was asked and the first message of each terminal stream. `beforeCapabilities`: a release that has
 * no `system.capabilities` at all (0.2.0 and before).
 */
export async function startWorkerOfVersion(
  appVersion: string | null,
  options: { beforeCapabilities?: boolean } = {},
) {
  const worker = { appVersion, answers: true }
  const asked: Asked[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(chunk as Buffer)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    const { id, kind } = (body ? JSON.parse(body) : {}) as { id?: string; kind?: string }
    asked.push({ what: id ?? request.url ?? '', headers: request.headers })
    if (!worker.answers) {
      return
    }
    const answer =
      id === 'system.capabilities'
        ? options.beforeCapabilities
          ? {
              ok: false,
              error: {
                code: 'common.invalid_input',
                debugMessage: `Error: Unknown control surface ${kind}: ${id}`,
              },
            }
          : {
              ok: true,
              value: {
                protocolVersion: CONTROL_SURFACE_PROTOCOL_VERSION,
                appVersion: worker.appVersion,
                features: { eventStreamV1: true, nodeLineageV1: true },
              },
            }
        : { ok: true, value: {} }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ __opencoveControlEnvelope: true, ...answer }))
  })
  const hellos: unknown[] = []
  const streams = new WebSocketServer({ server, handleProtocols: () => 'opencove-pty.v1' })
  streams.on('connection', socket =>
    socket.once('message', raw => {
      hellos.push(JSON.parse(String(raw)))
      socket.close()
    }),
  )
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    worker,
    asked,
    hellos,
    operations: () => asked.map(({ what }) => what),
    connection: { hostname: '127.0.0.1', port, token: 'worker-token' },
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}

export type WorkerOfVersion = Awaited<ReturnType<typeof startWorkerOfVersion>>
