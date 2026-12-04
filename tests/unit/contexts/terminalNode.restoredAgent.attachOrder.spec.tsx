import React from 'react'
import { act } from '@testing-library/react'
import { renderWithCanvasStore as render } from '../../support/canvasStoreTestHarness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCachedTerminalScreenStates } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/screenStateCache'
import type { TerminalClientDisplayCalibration } from '../../../src/contexts/settings/domain/terminalDisplayCalibration'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => {
    resolve = res
  })
  return { promise, resolve }
}

const sleep = (ms: number) => act(async () => new Promise<void>(resolve => setTimeout(resolve, ms)))

declare global {
  interface Window {
    ResizeObserver: typeof ResizeObserver
  }
}

vi.mock('@xterm/xterm', () => {
  class MockTerminal {
    public static lastInstance: MockTerminal | null = null

    public cols = 80
    public rows = 24
    public options: { fontSize: number; theme?: unknown } = { fontSize: 13 }
    public written: string[] = []
    public refreshCalls = 0
    private dataListener: ((data: string) => void) | null = null
    private binaryListener: ((data: string) => void) | null = null

    public constructor(options?: { cols?: number; rows?: number; theme?: unknown }) {
      MockTerminal.lastInstance = this
      this.cols = options?.cols ?? 80
      this.rows = options?.rows ?? 24
      this.options = {
        ...this.options,
        ...(options?.theme ? { theme: options.theme } : {}),
      }
    }

    public loadAddon(addon: { activate?: (terminal: MockTerminal) => void }): void {
      addon.activate?.(this)
    }

    public open(): void {}

    public focus(): void {}

    public refresh(): void {
      this.refreshCalls += 1
    }

    public dispose(): void {}

    public attachCustomKeyEventHandler(): void {}

    public registerLinkProvider(): { dispose: () => void } {
      return { dispose: () => undefined }
    }

    public onData(listener: (data: string) => void) {
      this.dataListener = listener
      return {
        dispose: () => {
          this.dataListener = null
        },
      }
    }

    public onBinary(listener: (data: string) => void) {
      this.binaryListener = listener
      return {
        dispose: () => {
          this.binaryListener = null
        },
      }
    }

    public write(data: string, callback?: () => void): void {
      this.written.push(data)
      callback?.()
    }

    public reset(): void {
      this.written = []
    }

    public emitBinary(data: string): void {
      this.binaryListener?.(data)
    }
  }

  return {
    Terminal: MockTerminal,
    __getLastTerminal: () => MockTerminal.lastInstance,
  }
})

vi.mock('@xterm/addon-fit', () => {
  class MockFitAddon {
    public fit(): void {}

    public proposeDimensions(): { cols: number; rows: number } {
      return { cols: 61, rows: 30 }
    }
  }

  return { FitAddon: MockFitAddon }
})

vi.mock('@xterm/addon-serialize', () => {
  class MockSerializeAddon {
    public activate(): void {}

    public serialize(): string {
      return '[mock-serialized]'
    }

    public dispose(): void {}
  }

  return { SerializeAddon: MockSerializeAddon }
})

vi.mock('@xyflow/react', () => {
  return {
    Handle: () => null,
    Position: {
      Left: 'left',
      Right: 'right',
    },
    useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }), subscribe: () => () => {} }),
    useStore: (selector: (state: unknown) => unknown) =>
      selector({ coveDragSurfaceSelectionMode: false }),
  }
})

const calibration: TerminalClientDisplayCalibration = {
  version: 1,
  profileKey: 'test',
  fontSize: 13,
  lineHeight: 1,
  letterSpacing: 0,
  target: { cols: 80, rows: 24, cssCellWidth: 8, cssCellHeight: 16, effectiveDpr: 1 },
  score: 0,
  measuredAt: '2026-12-04T00:00:00.000Z',
}

describe('restored agent geometry commit versus attach (#900)', () => {
  let originalResizeObserver: typeof ResizeObserver | undefined
  let originalOpencoveApi: PropertyDescriptor | undefined
  // Real timers on purpose: the stable-measurement loop needs 4+ jsdom rAFs (timer-based) between
  // async steps, which fake timers cannot advance in lockstep with the promise chains.
  const sizeDescriptors = ['clientWidth', 'clientHeight'].map(
    key => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const,
  )

  beforeEach(() => {
    clearCachedTerminalScreenStates()
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 520,
    })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 360,
    })
    originalResizeObserver = window.ResizeObserver
    originalOpencoveApi = Object.getOwnPropertyDescriptor(window, 'opencoveApi')
    if (typeof window.ResizeObserver === 'undefined') {
      window.ResizeObserver = class ResizeObserver {
        public observe(): void {}
        public disconnect(): void {}
        public unobserve(): void {}
      }
    }
  })

  afterEach(() => {
    if (originalResizeObserver === undefined) {
      delete (window as unknown as Record<string, unknown>).ResizeObserver
    } else {
      window.ResizeObserver = originalResizeObserver
    }
    if (originalOpencoveApi) {
      Object.defineProperty(window, 'opencoveApi', originalOpencoveApi)
    } else {
      delete (window as unknown as Record<string, unknown>).opencoveApi
    }
    for (const [key, descriptor] of sizeDescriptors) {
      if (descriptor) {
        Object.defineProperty(HTMLElement.prototype, key, descriptor)
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
      }
    }
  })

  // Before the fix the recorded order was presentationSnapshot:start, resize, attach:start,
  // attach:resolved, resize.
  it('sends no pty.resize for a session before its pty.attach has resolved', async () => {
    const events: string[] = []
    const snapshotDeferred = createDeferred<null>()
    const attachDeferred = createDeferred<unknown>()

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { isTest: true },
        pty: {
          presentationSnapshot: vi.fn(() => {
            events.push('presentationSnapshot:start')
            return snapshotDeferred.promise
          }),
          attach: vi.fn(() => {
            events.push('attach:start')
            return attachDeferred.promise.then(value => {
              events.push('attach:resolved')
              return value
            })
          }),
          detach: vi.fn(async () => undefined),
          snapshot: vi.fn(async () => ({ data: '' })),
          onData: vi.fn(() => () => undefined),
          onExit: vi.fn(() => () => undefined),
          write: vi.fn(async () => undefined),
          resize: vi.fn(
            async (payload: {
              sessionId: string
              operationId: string
              cols: number
              rows: number
            }) => {
              events.push(`resize:${payload.sessionId}`)
              return {
                sessionId: payload.sessionId,
                operationId: payload.operationId,
                status: 'accepted',
                changed: true,
                geometry: { cols: payload.cols, rows: payload.rows, revision: 1 },
                authority: { role: 'controller', epoch: 1 },
              }
            },
          ),
        },
      },
    })

    const { TerminalNode } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode')

    render(
      <TerminalNode
        nodeId="node-1"
        sessionId="session-1"
        title="t"
        kind="agent"
        agentLaunchMode="resume"
        agentResumeSessionIdVerified
        status={null}
        lastError={null}
        position={{ x: 0, y: 0 }}
        width={520}
        height={360}
        terminalFontSize={13}
        terminalDisplayCalibration={calibration}
        scrollback={null}
        onClose={() => undefined}
        onResize={() => undefined}
      />,
    )

    // The presentation snapshot is slow (cold Worker): attach has not started yet.
    await sleep(800)
    const beforeRelease = [...events]

    snapshotDeferred.resolve(null)
    await sleep(100)
    attachDeferred.resolve({
      sessionId: 'session-1',
      authority: { role: 'controller', epoch: 1 },
    })
    await sleep(800)

    expect(beforeRelease).toEqual(['presentationSnapshot:start'])
    const resizeIndex = events.findIndex(event => event.startsWith('resize:'))
    const attachResolvedIndex = events.indexOf('attach:resolved')
    if (resizeIndex !== -1) {
      expect(attachResolvedIndex).toBeGreaterThan(-1)
      expect(resizeIndex).toBeGreaterThan(attachResolvedIndex)
    }
  }, 20_000)

  it('lets hydration finish while a geometry commit waits for the attach', async () => {
    const events: string[] = []
    const snapshotDeferred = createDeferred<null>()
    const attachDeferred = createDeferred<unknown>()

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { isTest: true },
        pty: {
          presentationSnapshot: vi.fn(() => {
            events.push('presentationSnapshot:start')
            return snapshotDeferred.promise
          }),
          attach: vi.fn(() => {
            events.push('attach:start')
            return attachDeferred.promise.then(value => {
              events.push('attach:resolved')
              return value
            })
          }),
          detach: vi.fn(async () => undefined),
          snapshot: vi.fn(async () => ({ data: '' })),
          onData: vi.fn(() => () => undefined),
          onExit: vi.fn(() => () => undefined),
          write: vi.fn(async () => undefined),
          resize: vi.fn(
            async (payload: {
              sessionId: string
              operationId: string
              cols: number
              rows: number
            }) => {
              events.push(`resize:${payload.sessionId}`)
              return {
                sessionId: payload.sessionId,
                operationId: payload.operationId,
                status: 'accepted',
                changed: true,
                geometry: { cols: payload.cols, rows: payload.rows, revision: 1 },
                authority: { role: 'controller', epoch: 1 },
              }
            },
          ),
        },
      },
    })

    const { TerminalNode } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/TerminalNode')

    const { container } = render(
      <TerminalNode
        nodeId="node-1"
        sessionId="session-1"
        title="t"
        kind="terminal"
        status={null}
        lastError={null}
        position={{ x: 0, y: 0 }}
        width={520}
        height={360}
        terminalFontSize={13}
        terminalDisplayCalibration={calibration}
        scrollback={null}
        onClose={() => undefined}
        onResize={() => undefined}
      />,
    )

    snapshotDeferred.resolve(null)
    await sleep(800)
    // The attach is still in flight: the appearance commit is waiting, nothing was sent.
    expect(events.filter(event => event.startsWith('resize:'))).toEqual([])

    attachDeferred.resolve({
      sessionId: 'session-1',
      authority: { role: 'controller', epoch: 1 },
    })
    await sleep(800)

    expect(container.querySelector('.terminal-node__terminal')).not.toHaveClass(
      'terminal-node__terminal--hydrating',
    )
    expect(events.indexOf('resize:session-1')).toBeGreaterThan(events.indexOf('attach:resolved'))
  }, 20_000)
})
