import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'

vi.mock('electron', () => ({
  webContents: {
    fromId: () => ({ isDestroyed: () => false, getType: () => 'window', once: vi.fn() }),
    getAllWebContents: () => [],
  },
}))

import { createRemotePtyRuntime } from '../../../src/app/main/controlSurface/remote/remotePtyRuntime'

/** A Worker's PTY stream that answers hello and attach, and notes which connection asked. */
async function startStream() {
  const http: Server = createServer((_request, response) => response.end('{}'))
  const wss = new WebSocketServer({ server: http, handleProtocols: () => 'opencove-pty.v1' })
  const sockets: WebSocket[] = []
  const attached: Array<{ connection: number; sessionId: unknown }> = []
  wss.on('connection', ws => {
    const connection = sockets.push(ws)
    ws.on('message', raw => {
      const message = JSON.parse(raw.toString()) as Record<string, unknown>
      if (message.type === 'hello') {
        ws.send(JSON.stringify({ type: 'hello_ack', protocolVersion: 1, capabilities: {} }))
      } else if (message.type === 'attach') {
        attached.push({ connection, sessionId: message.sessionId })
        const answer = { type: 'attached', role: 'controller', authorityEpoch: connection }
        ws.send(JSON.stringify({ ...answer, sessionId: message.sessionId }))
      }
    })
  })
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP address')
  }
  return {
    endpoint: { hostname: '127.0.0.1', port: address.port, token: 'test-token' },
    sockets,
    attached,
    stop: async () => {
      sockets.forEach(socket => socket.terminate())
      await new Promise<void>(resolve => wss.close(() => resolve()))
      await new Promise<void>(resolve => http.close(() => resolve()))
    },
  }
}

describe('Desktop keeps its terminals attached to the Worker', () => {
  let stream: Awaited<ReturnType<typeof startStream>>
  let runtime: ReturnType<typeof createRemotePtyRuntime>
  /** null while the Worker has no address, as while it starts again. */
  let endpoint: typeof stream.endpoint | null

  beforeEach(async () => {
    stream = await startStream()
    endpoint = stream.endpoint
    runtime = createRemotePtyRuntime({ endpointResolver: async () => endpoint })
    await runtime.attach(1, 'first', 0)
    expect(stream.attached).toEqual([{ connection: 1, sessionId: 'first' }])
  })

  afterEach(async () => {
    runtime.dispose()
    await stream.stop()
  })

  it('attaches every session again when a new connection replaces a closing one', async () => {
    // The Worker closes the stream; its TCP side does not answer, so Desktop's socket stays closing.
    const worker = stream.sockets[0]!
    worker.pause()
    const wire = (worker as unknown as { _socket: { pause(): void } })._socket
    worker.close(1013, 'backpressure')
    wire.pause()
    await new Promise(resolve => setTimeout(resolve, 50))

    await runtime.attach(1, 'second', 0)

    expect(stream.attached.slice(1)).toEqual([
      { connection: 2, sessionId: 'first' },
      { connection: 2, sessionId: 'second' },
    ])
  })

  it('waits for the check of a silent Worker no longer than for its stream', async () => {
    const endpointResolver = vi.fn(async () => endpoint)
    const other = createRemotePtyRuntime({ endpointResolver, connectTimeoutMs: 700 })
    try {
      await other.attach(1, 'other', 0)
      expect(endpointResolver).toHaveBeenCalledWith({ timeoutMs: 700 })
    } finally {
      other.dispose()
    }
  })

  it('keeps trying while the Worker has no address', async () => {
    endpoint = null
    stream.sockets[0]!.terminate()
    // Longer than the first attempt, which finds no address and therefore opens no socket.
    await new Promise(resolve => setTimeout(resolve, 700))
    expect(stream.attached).toHaveLength(1)

    endpoint = stream.endpoint
    await expect
      .poll(() => stream.attached, { timeout: 4_000 })
      .toEqual([
        { connection: 1, sessionId: 'first' },
        { connection: 2, sessionId: 'first' },
      ])
  })
})
