import { describe, expect, it, vi } from 'vitest'
import { RemotePtyEndpointProxy } from '../../../src/app/main/controlSurface/ptyStream/remotePtyEndpointProxy'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'

describe('RemotePtyEndpointProxy', () => {
  function createProxy() {
    const resolveRemoteEndpointConnection = vi.fn()
    const emitData = vi.fn()
    const emitExit = vi.fn()
    const emitMetadata = vi.fn()
    const proxy = new RemotePtyEndpointProxy({
      endpointId: 'endpoint-1',
      topology: {
        resolveRemoteEndpointConnection,
      } as unknown as WorkerTopologyStore,
      emitData,
      emitExit,
      emitForeground: vi.fn(),
      emitState: vi.fn(),
      emitMetadata,
      emitPresentationReset: vi.fn(async () => undefined),
      emitPresentationResetCommitted: vi.fn(),
    })

    return {
      proxy,
      resolveRemoteEndpointConnection,
      emitData,
      emitExit,
      emitMetadata,
      internals: proxy as unknown as {
        handleMessage: (raw: string) => void
        handleSocketMessage: (socket: object, raw: string) => void
        handleSocketClosed: (socket: object) => void
        ensureSocket: () => Promise<void>
        closeSocket: () => void
        socket: { readyState: number; send: (raw: string) => void } | null
        attachedSessions: Map<
          string,
          { lastSeq: number; role: 'viewer' | 'controller'; authorityEpoch: number | null }
        >
      },
    }
  }

  it('waits for the check of a silent Worker no longer than for its stream', async () => {
    const { proxy, internals, resolveRemoteEndpointConnection } = createProxy()
    await expect(internals.ensureSocket()).rejects.toMatchObject({ code: 'worker.unavailable' })
    expect(resolveRemoteEndpointConnection.mock.calls).toEqual([
      ['endpoint-1', { timeoutMs: 3_000 }],
    ])
    proxy.dispose()
  })

  it('strictly preserves authenticated terminal Agent activity metadata across an endpoint route', () => {
    const { internals, emitMetadata } = createProxy()
    const terminalAgentActivity = {
      provider: 'codex',
      invocationId: 'invocation-exact',
      generation: 7,
      phase: 'active',
      observedAtMs: 1_234.5,
      identityAuthority: 'provider_session_start',
    }

    internals.handleMessage(
      JSON.stringify({
        type: 'metadata',
        sessionId: 'session-route',
        resumeSessionId: ' codex-session-exact ',
        profileId: ' profile-1 ',
        runtimeKind: 'windows',
        terminalAgentActivity,
      }),
    )

    expect(emitMetadata).toHaveBeenCalledWith('session-route', {
      sessionId: 'session-route',
      resumeSessionId: 'codex-session-exact',
      profileId: 'profile-1',
      runtimeKind: 'windows',
      terminalAgentActivity,
    })

    internals.handleMessage(
      JSON.stringify({
        type: 'metadata',
        sessionId: 'session-route',
        resumeSessionId: 'forged-session',
        terminalAgentActivity: { ...terminalAgentActivity, generation: '7' },
      }),
    )
    expect(emitMetadata).toHaveBeenLastCalledWith('session-route', {
      sessionId: 'session-route',
      resumeSessionId: 'forged-session',
    })
  })

  it('keeps the agent provider of metadata only for the six known providers', () => {
    const { internals, emitMetadata } = createProxy()
    for (const provider of ['claude-code', 'codex', 'opencode', 'pi', 'kimi', 'antigravity']) {
      internals.handleMessage(
        JSON.stringify({ type: 'metadata', sessionId: 's', agentProvider: provider }),
      )
      expect(emitMetadata).toHaveBeenLastCalledWith(
        's',
        expect.objectContaining({ agentProvider: provider }),
      )
    }
    for (const provider of ['Codex', 'bash', '', null, 3]) {
      internals.handleMessage(
        JSON.stringify({ type: 'metadata', sessionId: 's', agentProvider: provider }),
      )
      expect(emitMetadata).toHaveBeenLastCalledWith(
        's',
        expect.not.objectContaining({ agentProvider: expect.anything() }),
      )
    }
  })

  it('ignores messages and close callbacks from a retired socket instance', () => {
    const { internals, emitMetadata } = createProxy()
    const retiredSocket = { readyState: 3, send: vi.fn(), terminate: vi.fn() }
    const currentSocket = { readyState: 1, send: vi.fn(), terminate: vi.fn() }
    internals.socket = currentSocket

    internals.handleSocketMessage(
      retiredSocket,
      JSON.stringify({
        type: 'metadata',
        sessionId: 'session-retired',
        resumeSessionId: 'stale-session',
      }),
    )
    internals.handleSocketClosed(retiredSocket)

    expect(emitMetadata).not.toHaveBeenCalled()
    expect(internals.socket).toBe(currentSocket)
    expect(currentSocket.terminate).not.toHaveBeenCalled()
  })

  it('does not advance replay cursor from attached acknowledgements', () => {
    const { proxy, internals, emitData } = createProxy()

    proxy.prepareAttach('session-1')
    internals.handleMessage(JSON.stringify({ type: 'attached', sessionId: 'session-1', seq: 9 }))

    expect(internals.attachedSessions.get('session-1')?.lastSeq).toBe(0)

    internals.handleMessage(
      JSON.stringify({ type: 'data', sessionId: 'session-1', data: 'hello', seq: 9 }),
    )

    expect(internals.attachedSessions.get('session-1')?.lastSeq).toBe(9)
    expect(emitData).toHaveBeenCalledWith('session-1', 'hello')
  })

  it('does not attach a session that was forgotten while the connection was opening', async () => {
    const { proxy, internals } = createProxy()
    const send = vi.fn()
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)
    internals.socket = { readyState: 1, send }

    proxy.attach('session-1')
    proxy.forget('session-1')
    await new Promise(resolve => setImmediate(resolve))

    expect(send).not.toHaveBeenCalled()
    expect(internals.attachedSessions.has('session-1')).toBe(false)
  })

  it('holds an exit until the attach is refused, not until some other request is', () => {
    const { proxy, internals, emitExit } = createProxy()
    proxy.prepareAttach('session-1')
    const receive = (message: object) =>
      internals.handleMessage(JSON.stringify({ sessionId: 'session-1', ...message }))

    receive({ type: 'exit', exitCode: 3, seq: 2 })
    // What was typed while the connection opened arrived ahead of the attach.
    receive({ type: 'error', code: 'session.not_attached', message: 'Not attached.' })
    expect(emitExit).not.toHaveBeenCalled()

    receive({ type: 'error', code: 'session.not_found', message: 'Unknown session.' })
    expect(emitExit).toHaveBeenCalledExactlyOnceWith('session-1', 3)
    expect(proxy.isOutputIncomplete('session-1')).toBe(true)
  })

  it('starts a restored attach after the durable downstream replay cursor', async () => {
    const { proxy, internals } = createProxy()
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)

    proxy.attach('session-restored', 12)
    await Promise.resolve()

    expect(proxy.getReplayCursor('session-restored')).toBe(12)
    internals.handleMessage(
      JSON.stringify({
        type: 'data',
        sessionId: 'session-restored',
        data: 'next',
        seq: 13,
      }),
    )
    expect(proxy.getReplayCursor('session-restored')).toBe(13)

    proxy.attach('session-restored', 7)
    expect(proxy.getReplayCursor('session-restored')).toBe(13)
  })

  it('retains the downstream Worker instance identity from hello acknowledgement', async () => {
    const { proxy, internals } = createProxy()
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)

    internals.handleMessage(
      JSON.stringify({
        type: 'hello_ack',
        capabilities: { geometryCommitAck: 1 },
        server: { instanceId: 'remote-worker-instance-1' },
      }),
    )

    await expect(proxy.resolveServerInstanceId()).resolves.toBe('remote-worker-instance-1')
  })

  it('waits for the downstream result using only downstream-local authority counters', async () => {
    const { proxy, internals } = createProxy()
    const sent: Array<Record<string, unknown>> = []
    internals.socket = {
      readyState: 1,
      send: raw => {
        sent.push(JSON.parse(raw) as Record<string, unknown>)
      },
    }
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)
    internals.attachedSessions.set('session-ack', {
      lastSeq: 0,
      role: 'controller',
      authorityEpoch: 3,
    })

    const resultPromise = proxy.resize({
      sessionId: 'session-ack',
      cols: 100,
      rows: 32,
      reason: 'frame_commit',
      operationId: 'operation-proxy-1',
      baseGeometryRevision: 4,
      authorityEpoch: 9,
    })
    await Promise.resolve()

    expect(sent).toContainEqual({
      type: 'resize',
      sessionId: 'session-ack',
      cols: 100,
      rows: 32,
      reason: 'frame_commit',
      operationId: 'operation-proxy-1',
      authorityEpoch: 3,
    })

    internals.handleMessage(
      JSON.stringify({
        type: 'resize_result',
        sessionId: 'session-ack',
        operationId: 'operation-proxy-1',
        status: 'accepted',
        changed: true,
        geometry: { cols: 100, rows: 32, revision: 5 },
        authority: { role: 'controller', epoch: 3 },
      }),
    )

    await expect(resultPromise).resolves.toEqual({
      sessionId: 'session-ack',
      operationId: 'operation-proxy-1',
      status: 'accepted',
      changed: true,
      geometry: { cols: 100, rows: 32, revision: 5 },
      authority: { role: 'controller', epoch: 3 },
    })
  })

  it('keeps a resize waiting for its own result when the session reports another error', async () => {
    const { proxy, internals } = createProxy()
    internals.socket = { readyState: 1, send: () => undefined }
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)
    const resizing = proxy.resize({
      sessionId: 'session-shared',
      cols: 100,
      rows: 32,
      reason: 'frame_commit',
      operationId: 'operation-own',
    })
    const settled = vi.fn()
    void resizing.then(settled, settled)
    await Promise.resolve()

    const receive = (message: object) =>
      internals.handleMessage(JSON.stringify({ sessionId: 'session-shared', ...message }))
    receive({
      type: 'error',
      code: 'session.not_controller',
      message: 'Only controller can write.',
    })
    await new Promise(resolve => setImmediate(resolve))
    expect(settled).not.toHaveBeenCalled()

    receive({
      type: 'resize_result',
      operationId: 'operation-own',
      status: 'rejected_not_controller',
      changed: false,
      geometry: { cols: 80, rows: 24, revision: 2 },
      authority: { role: 'viewer', epoch: 3 },
    })
    await expect(resizing).resolves.toMatchObject({
      status: 'rejected_not_controller',
      geometry: { cols: 80, rows: 24 },
    })
  })

  it('does not send a stale downstream authority epoch on the first resize after reconnect', async () => {
    const { proxy, internals } = createProxy()
    internals.attachedSessions.set('session-reconnected', {
      lastSeq: 4,
      role: 'controller',
      authorityEpoch: 9,
    })
    internals.closeSocket()
    expect(internals.attachedSessions.get('session-reconnected')?.authorityEpoch).toBeNull()

    const sent: Array<Record<string, unknown>> = []
    internals.socket = {
      readyState: 1,
      send: raw => sent.push(JSON.parse(raw) as Record<string, unknown>),
    }
    vi.spyOn(internals, 'ensureSocket').mockResolvedValue(undefined)
    const result = proxy.resize({
      sessionId: 'session-reconnected',
      cols: 90,
      rows: 28,
      reason: 'frame_commit',
      operationId: 'resize-after-reconnect',
    })
    await Promise.resolve()
    expect(sent[0]).not.toHaveProperty('authorityEpoch')

    internals.handleMessage(
      JSON.stringify({
        type: 'resize_result',
        sessionId: 'session-reconnected',
        operationId: 'resize-after-reconnect',
        status: 'accepted',
        changed: true,
        geometry: { cols: 90, rows: 28, revision: 1 },
        authority: { role: 'controller', epoch: 1 },
      }),
    )
    await expect(result).resolves.toMatchObject({ status: 'accepted' })
  })
})
