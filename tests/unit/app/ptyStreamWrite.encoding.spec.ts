import { describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import { RemotePtyEndpointProxy } from '../../../src/app/main/controlSurface/ptyStream/remotePtyEndpointProxy'
import { createMultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import { createWorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'

// xterm.js reports a mouse event past column 95 as ESC [ M followed by bytes above 0x7f when the
// program asked for mouse reporting without SGR encoding. The renderer sends it with the 'binary'
// write encoding. Each hop between the renderer and the PTY host must carry that encoding: dropped,
// the bytes are written as UTF-8 and the program reads a corrupt report (#795, Windows wheel).
describe('terminal write encoding across the Worker hops', () => {
  it('the Worker hub passes the binary encoding to the PTY runtime, and nothing extra for text', async () => {
    const runtimeWrite = vi.fn()
    const hub = new PtyStreamHub({
      replayWindowMaxBytes: 64_000,
      ptyRuntime: {
        spawnSession: vi.fn(),
        write: runtimeWrite,
        resize: vi.fn(),
        kill: vi.fn(),
        onData: vi.fn(() => () => undefined),
        onExit: vi.fn(() => () => undefined),
      },
    })
    const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn() }
    hub.registerClient({ clientId: 'writer', kind: 'desktop', ws: ws as never })
    hub.registerSessionMetadata({
      sessionId: 'session-encoding',
      kind: 'terminal',
      startedAt: '2026-07-10T00:00:00.000Z',
      cwd: '/tmp',
      command: 'zsh',
      args: [],
      cols: 80,
      rows: 24,
    })
    hub.attach({ clientId: 'writer', sessionId: 'session-encoding', role: 'controller' })

    hub.write({
      clientId: 'writer',
      sessionId: 'session-encoding',
      data: '\u001b[M`\u0098\u0098',
      encoding: 'binary',
    })
    hub.write({ clientId: 'writer', sessionId: 'session-encoding', data: 'ls\r' })

    await vi.waitFor(() => {
      expect(runtimeWrite).toHaveBeenCalledTimes(2)
    })
    expect(runtimeWrite.mock.calls).toStrictEqual([
      ['session-encoding', '\u001b[M`\u0098\u0098', 'binary'],
      ['session-encoding', 'ls\r'],
    ])
  })

  it('the Home runtime forwards the encoding of a write routed to a remote Worker', async () => {
    const attach = vi.spyOn(RemotePtyEndpointProxy.prototype, 'attach').mockImplementation(() => {})
    const remoteWrite = vi
      .spyOn(RemotePtyEndpointProxy.prototype, 'write')
      .mockImplementation(() => {})
    const runtime = createMultiEndpointPtyRuntime({
      localRuntime: {
        write: vi.fn(),
        spawnSession: vi.fn(),
        resize: vi.fn(),
        kill: vi.fn(),
        onData: () => () => {},
        onExit: () => () => {},
      },
      topology: createWorkerTopologyStore({ userDataPath: '/tmp/opencove-encoding-test' }),
      disposeLocalRuntime: false,
    })
    try {
      const home = runtime.registerRemoteSession({
        endpointId: 'remote',
        remoteSessionId: 'foreign',
      })
      runtime.write(home, '\u001b[M`\u0098\u0098', 'binary')
      expect(remoteWrite).toHaveBeenCalledWith('foreign', '\u001b[M`\u0098\u0098', 'binary')
    } finally {
      await runtime.dispose()
      attach.mockRestore()
      remoteWrite.mockRestore()
    }
  })

  it('the endpoint proxy puts the binary encoding on the wire, and omits it for text', async () => {
    const proxy = new RemotePtyEndpointProxy({
      endpointId: 'endpoint-1',
      topology: { resolveRemoteEndpointConnection: vi.fn() } as unknown as WorkerTopologyStore,
      emitData: vi.fn(),
      emitExit: vi.fn(),
      emitForeground: vi.fn(),
      emitState: vi.fn(),
      emitMetadata: vi.fn(),
      emitPresentationReset: vi.fn(async () => undefined),
      emitPresentationResetCommitted: vi.fn(),
    })
    const send = vi.fn()
    const internals = proxy as unknown as {
      ensureSocket: () => Promise<void>
      socket: { readyState: number; send: (raw: string) => void } | null
    }
    internals.ensureSocket = async () => undefined
    internals.socket = { readyState: WebSocket.OPEN, send }

    proxy.write('remote-session', '\u001b[M`\u0098\u0098', 'binary')
    proxy.write('remote-session', 'ls\r')
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2)
    })

    expect(send.mock.calls.map(([raw]) => JSON.parse(raw as string))).toEqual([
      {
        type: 'write',
        sessionId: 'remote-session',
        data: '\u001b[M`\u0098\u0098',
        encoding: 'binary',
      },
      { type: 'write', sessionId: 'remote-session', data: 'ls\r' },
    ])
  })
})
