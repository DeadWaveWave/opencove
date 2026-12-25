import { describe, expect, it } from 'vitest'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createWallWindowTracker,
  OUTPUT_SILENCE_MS,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallWindows'
import type { WallLightPalette } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallPalette'

const lights: WallLightPalette = {
  working: [100, 220, 250],
  waiting: [240, 180, 20],
  failed: [240, 80, 80],
  done: [190, 200, 210],
}

function windowNode(
  id: string,
  data: Partial<TerminalNodeData>,
  rect = { x: 0, y: 0, width: 300, height: 200 },
) {
  return {
    id,
    hidden: false,
    measured: { width: rect.width, height: rect.height },
    internals: { positionAbsolute: { x: rect.x, y: rect.y } },
    data: { kind: 'terminal', status: null, agent: null, sessionId: `${id}-session`, ...data },
  }
}

function lookup(...nodes: ReturnType<typeof windowNode>[]) {
  return new Map(nodes.map(node => [node.id, node])) as never
}

describe('pixel wall windows', () => {
  it('knows every window, and leaves the ones where nothing happens dark', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(
      lookup(
        windowNode('shell', { kind: 'terminal' }),
        windowNode('note', { kind: 'note' }),
        windowNode('rest', { kind: 'agent', status: 'standby' }),
      ),
      0,
    )
    const { windows, animating } = tracker.resolve(1000, lights)
    expect(windows).toEqual(Array(3).fill({ x: 0, y: 0, width: 300, height: 200 }))
    expect(animating).toBe(false)
  })

  it('lights agents by what they do, whichever provider runs them', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(
      lookup(
        windowNode('wait', { kind: 'agent', status: 'waiting' }),
        windowNode('fail', { kind: 'agent', status: 'failed' }),
        windowNode('work', { kind: 'agent', status: 'running' }),
      ),
      0,
    )
    const { windows, animating } = tracker.resolve(1000, lights)
    expect(windows.map(window => [window.light?.color, window.light?.shape])).toEqual([
      [lights.waiting, 'waiting'],
      [lights.failed, 'glow'],
      [lights.working, 'working'],
    ])
    expect(animating).toBe(true)
  })

  it('flares when an agent finishes, and only on that transition', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'running' })), 0)
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'standby' })), 2000)
    const { windows, animating } = tracker.resolve(2000, lights)
    expect(windows[0]!.light).toMatchObject({ color: lights.done, intensity: 1 })
    expect(animating).toBe(true)
    // A window that starts in standby (a reload) does not flare.
    const reloaded = createWallWindowTracker()
    reloaded.sync(lookup(windowNode('agent', { kind: 'agent', status: 'standby' })), 2000)
    expect(reloaded.resolve(2000, lights).windows[0]!.light).toBeUndefined()
  })

  it('lights the window whose session produced output and ignores other sessions', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(lookup(windowNode('a', {}), windowNode('b', {})), 0)
    expect(tracker.observeOutput('b-session', 500)).toMatchObject({
      id: 'b',
      center: { x: 150, y: 100 },
    })
    expect(tracker.observeOutput('missing', 500)).toBeNull()
    const [a, b] = tracker.resolve(500, lights).windows
    expect(a!.light).toBeUndefined()
    expect(b!.light).toMatchObject({ color: lights.working, shape: 'glow' })
  })

  it('ignores an agent repaint stream', () => {
    const tracker = createWallWindowTracker()
    const baseline = createWallWindowTracker()
    const nodes = lookup(windowNode('agent', { kind: 'agent', status: 'running' }))
    tracker.sync(nodes, 0)
    baseline.sync(nodes, 0)
    for (let now = 0; now <= 3040; now += 80) {
      expect(tracker.observeOutput('agent-session', now)).toBeNull()
      expect(tracker.resolve(now, lights)).toEqual(baseline.resolve(now, lights))
    }
  })

  it('flashes once for a log that never stops, and again after a silence', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(lookup(windowNode('log', {})), 0)
    const flashes: number[] = []
    const print = (now: number) => tracker.observeOutput('log-session', now) && flashes.push(now)
    for (let now = 0; now <= 20_000; now += 400) {
      print(now)
    }
    expect(flashes).toEqual([0])
    // While it goes on, the canvas around it is dark and asks for no frames.
    expect(tracker.resolve(20_000, lights)).toEqual({
      windows: [{ x: 0, y: 0, width: 300, height: 200 }],
      animating: false,
    })
    print(20_000 + OUTPUT_SILENCE_MS - 1)
    print(20_000 + 2 * OUTPUT_SILENCE_MS)
    expect(flashes).toEqual([0, 20_000 + 2 * OUTPUT_SILENCE_MS])
  })

  it('shows restored windows lit at once, and fades only new ones in', () => {
    const failed = { kind: 'agent', status: 'failed' } as const
    const level = 0.6
    const tracker = createWallWindowTracker(['restore'])
    const restored = windowNode('restore', failed, { x: 0, y: 0, width: 0, height: 0 })
    tracker.sync(lookup(restored), 0)
    restored.measured = { width: 300, height: 200 }
    tracker.sync(lookup(restored, windowNode('new', failed)), 1000)
    const intensities = (now: number) =>
      tracker.resolve(now, lights).windows.map(window => window.light?.intensity ?? 0)
    expect(intensities(1000)).toEqual([level, 0])
    expect(intensities(1350)[1]).toBeCloseTo(level / 2)
    expect(tracker.resolve(1700, lights).animating).toBe(false)
    restored.hidden = true
    tracker.sync(lookup(restored), 2000)
    restored.hidden = false
    tracker.sync(lookup(restored), 3000)
    expect(intensities(3000)[0]).toBe(level)
  })

  it('fades in the first new window of an empty canvas, but never an ongoing restore', () => {
    const tracker = createWallWindowTracker([])
    tracker.sync(lookup(), 0)
    tracker.sync(lookup(windowNode('new', { kind: 'agent', status: 'running' })), 1000)
    expect(tracker.resolve(1000, lights).windows[0]!.light).toBeUndefined()
    tracker.sync(lookup(windowNode('restoring', { kind: 'agent', status: 'restoring' })), 2000)
    expect(tracker.resolve(2000, lights).windows[0]!.light?.intensity).toBeGreaterThan(0.5)
  })

  it('does not mistake a restored state becoming ready for a finished run', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'restoring' })), 0)
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'standby' })), 1000)
    expect(tracker.resolve(1000, lights).windows[0]!.light).toBeUndefined()
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'running' })), 2000)
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'standby' })), 3000)
    expect(tracker.resolve(3000, lights).windows[0]!.light?.intensity).toBe(1)
  })

  it('gives working windows stable distinct phases and flashes a live failure only once', () => {
    const tracker = createWallWindowTracker()
    const running = lookup(
      windowNode('alpha', { kind: 'agent', status: 'running' }),
      windowNode('beta', { kind: 'agent', status: 'running' }),
    )
    tracker.sync(running, 0)
    const phases = (now: number) =>
      tracker.resolve(now, lights).windows.map(window => window.light!.phase)
    expect(phases(600)[0]).not.toBeCloseTo(phases(600)[1]!, 6)
    expect(phases(3000)).toEqual(phases(600))
    const failed = lookup(windowNode('alpha', { kind: 'agent', status: 'failed' }))
    const intensity = (now: number | null) =>
      tracker.resolve(now, lights).windows[0]!.light!.intensity
    tracker.sync(failed, 1000)
    expect(intensity(1000)).toBe(1)
    tracker.sync(failed, 2000)
    expect(intensity(1000 + 1500)).toBeCloseTo(0.6)
    // Motion switched off in between forgets the flash instead of resuming it.
    tracker.sync(running, 3000)
    tracker.sync(failed, 4000)
    tracker.resolve(null, lights)
    expect(intensity(4001)).toBeCloseTo(0.6)
  })

  it('holds fixed levels without a clock and forgets windows that are gone', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(lookup(windowNode('agent', { kind: 'agent', status: 'running' })), 0)
    expect(tracker.resolve(null, lights).animating).toBe(false)
    tracker.sync(lookup(), 100)
    expect(tracker.resolve(200, lights).windows).toEqual([])
    expect(tracker.observeOutput('agent-session', 300)).toBeNull()
  })
})

describe('pixel wall waiting windows', () => {
  it('are only the ones on screen when a view is given', () => {
    const tracker = createWallWindowTracker()
    const waiting = (id: string, x: number) =>
      windowNode(id, { kind: 'agent', status: 'waiting' }, { x, y: 0, width: 100, height: 100 })
    tracker.sync(lookup(waiting('in', 1439), waiting('out', 1441)), 0)
    const view = { x: 0, y: 0, width: 600, height: 400, zoom: 0.5 }
    expect(tracker.waiting(view).map(window => window.id)).toEqual(['in'])
  })

  it('lists the windows waiting for you with their centres', () => {
    const tracker = createWallWindowTracker()
    tracker.sync(
      lookup(
        windowNode(
          'wait',
          { kind: 'agent', status: 'waiting' },
          { x: 100, y: 0, width: 200, height: 100 },
        ),
        windowNode('work', { kind: 'agent', status: 'running' }),
      ),
      0,
    )
    expect(tracker.waiting()).toMatchObject([{ id: 'wait', center: { x: 200, y: 50 } }])
  })
})
