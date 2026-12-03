import type { Terminal } from '@xterm/xterm'
import { describe, expect, it, vi } from 'vitest'
import { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import type { TerminalWindowsPty } from '../../../src/shared/contracts/dto'

const OLD_CONPTY: TerminalWindowsPty = { backend: 'conpty', buildNumber: 19045 }

function createHub(
  resolve?: (sessionId: string) => Promise<TerminalWindowsPty | null | undefined>,
) {
  const hub = new PtyStreamHub({
    replayWindowMaxBytes: 64_000,
    ptyRuntime: {
      spawnSession: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(),
      kill: vi.fn(),
      onData: vi.fn(() => () => undefined),
      onExit: vi.fn(() => () => undefined),
      ...(resolve ? { getSessionWindowsPty: resolve } : {}),
    },
  })
  hub.registerSessionMetadata({
    sessionId: 'session-1',
    kind: 'terminal',
    startedAt: '2026-08-28T00:00:00.000Z',
    cwd: '/tmp',
    command: 'shell',
    args: [],
    cols: 80,
    rows: 24,
  })
  return hub
}

describe('PtyStreamHub presentation snapshot windowsPty', () => {
  it('reports the PTY host value its runtime resolves', async () => {
    const hub = createHub(() => OLD_CONPTY)

    expect((await hub.presentationSnapshotSession('session-1')).windowsPty).toEqual(OLD_CONPTY)
  })

  it('reports this machine when the runtime does not know a host (local PTY)', async () => {
    const { resolveRuntimeWindowsPty } =
      await import('../../../src/platform/terminal/presentation/runtimeWindowsPty')
    const hub = createHub(() => undefined)

    expect((await hub.presentationSnapshotSession('session-1')).windowsPty).toEqual(
      resolveRuntimeWindowsPty(),
    )
  })

  it('keeps the host value after the mirror is replaced from an upstream snapshot', async () => {
    // The runtime answers once; whatever the new mirror reports afterwards it carried over itself.
    const resolve = vi.fn().mockReturnValueOnce(OLD_CONPTY).mockReturnValue(undefined)
    const hub = createHub(resolve)
    const before = await hub.presentationSnapshotSession('session-1')

    await hub.replaceSessionPresentationCurrent({
      sessionId: 'session-1',
      snapshot: { ...before, windowsPty: undefined, serializedScreen: 'after reset' },
    })

    expect((await hub.presentationSnapshotSession('session-1')).windowsPty).toEqual(OLD_CONPTY)
  })

  it('takes the upstream answer carried by a reset snapshot', async () => {
    const hub = createHub(() => undefined)
    const before = await hub.presentationSnapshotSession('session-1')

    await hub.replaceSessionPresentationCurrent({
      sessionId: 'session-1',
      snapshot: { ...before, windowsPty: OLD_CONPTY, serializedScreen: 'after reset' },
    })

    expect((await hub.presentationSnapshotSession('session-1')).windowsPty).toEqual(OLD_CONPTY)
  })

  it('gives a mirror created after the handshake the host value at creation, with no snapshot', () => {
    const hub = createHub(() => OLD_CONPTY)

    const mirror = (
      hub as unknown as {
        sessions: Map<string, { presentationSession: { getWindowsPty: () => unknown } }>
      }
    ).sessions.get('session-1')?.presentationSession

    expect(mirror?.getWindowsPty()).toEqual(OLD_CONPTY)
  })

  it('applies the value when it becomes known after the mirror exists, before the next chunk is parsed', async () => {
    let known: TerminalWindowsPty | null | undefined
    const hub = createHub(() => known)
    known = OLD_CONPTY

    hub.handlePtyData('session-1', `${'A'.repeat(80)}\r\nB`)
    await hub.recoveryPresentationSnapshotSession('session-1')
    const terminal = (
      hub as unknown as {
        sessions: Map<string, { presentationSession: { terminal: Terminal } }>
      }
    ).sessions.get('session-1')?.presentationSession.terminal

    expect(terminal?.buffer.active.getLine(1)?.isWrapped).toBe(true)
  })

  it('takes an explicit null carried by a reset snapshot over the previous ConPTY', async () => {
    const resolve = vi.fn().mockReturnValueOnce(OLD_CONPTY).mockReturnValue(undefined)
    const hub = createHub(resolve)
    const before = await hub.presentationSnapshotSession('session-1')

    await hub.replaceSessionPresentationCurrent({
      sessionId: 'session-1',
      snapshot: { ...before, windowsPty: null, serializedScreen: 'after reset' },
    })

    expect((await hub.presentationSnapshotSession('session-1')).windowsPty).toBeNull()
  })
})
