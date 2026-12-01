// @vitest-environment node

import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'

vi.mock('electron', () => ({
  webContents: {
    fromId: vi.fn(() => ({
      isDestroyed: () => false,
      getType: () => 'window',
      once: vi.fn(),
      send: vi.fn(),
    })),
    getAllWebContents: vi.fn(() => []),
  },
}))

import { createRemotePtyRuntime } from '../../../src/app/main/controlSurface/remote/remotePtyRuntime'

// The desktop writes to the executing Worker through this runtime. It took the write encoding and
// dropped it (`_encoding`), so on Windows a mouse report above column 95 reached the PTY host as
// UTF-8 text and was never converted to SGR: the wheel did not reach a full-screen TUI (#795).
describe('remote PTY runtime write encoding', () => {
  it('sends a binary write with its encoding and a text write without one', async () => {
    const httpServer = createServer((request, response) => {
      request.resume()
      response.statusCode = 404
      response.end()
    })
    const webSocketServer = new WebSocketServer({ noServer: true })
    const writes: Array<Record<string, unknown>> = []
    httpServer.on('upgrade', (request, socket, head) => {
      webSocketServer.handleUpgrade(request, socket, head, ws => {
        webSocketServer.emit('connection', ws, request)
      })
    })
    webSocketServer.on('connection', ws => {
      ws.on('message', raw => {
        const message = JSON.parse(raw.toString()) as Record<string, unknown>
        if (message.type === 'hello') {
          ws.send(JSON.stringify({ type: 'hello_ack', protocolVersion: 1, capabilities: {} }))
        } else if (message.type === 'attach') {
          ws.send(
            JSON.stringify({
              type: 'attached',
              sessionId: message.sessionId,
              role: 'controller',
              authorityEpoch: 1,
            }),
          )
        } else if (message.type === 'write') {
          writes.push(message)
        }
      })
    })
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject)
      httpServer.listen(0, '127.0.0.1', resolve)
    })
    const address = httpServer.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP address')
    }
    const runtime = createRemotePtyRuntime({
      endpointResolver: async () => ({
        hostname: '127.0.0.1',
        port: address.port,
        token: 'test-token',
      }),
    })

    try {
      await runtime.attach(1, 'wheel-session', 0)
      await runtime.write('wheel-session', '\u001b[M`\u0098\u0098', 'binary')
      await runtime.write('wheel-session', 'ls\r')
      await vi.waitFor(() => {
        expect(writes).toHaveLength(2)
      })
      expect(writes).toEqual([
        {
          type: 'write',
          sessionId: 'wheel-session',
          data: '\u001b[M`\u0098\u0098',
          encoding: 'binary',
        },
        { type: 'write', sessionId: 'wheel-session', data: 'ls\r' },
      ])
    } finally {
      runtime.dispose()
      await new Promise<void>(resolve => webSocketServer.close(() => resolve()))
      await new Promise<void>(resolve => httpServer.close(() => resolve()))
    }
  })
})
