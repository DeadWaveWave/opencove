// @vitest-environment node
import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import type { AgentRuntimeStatus } from '../../../src/contexts/agent/domain/types'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  EMPTY_CANVAS_COLLAPSE,
  type CanvasCollapseState,
} from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapse'
import {
  planCollapsedArrangement,
  restoreCollapsedArrangement,
  type CollapseArrangeSnapshot,
} from '../../../src/contexts/workspace/presentation/renderer/utils/canvasCollapseArrange'
import { seededRandom } from '../../support/seededRandom'

interface Layout {
  nodes: Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
  state: CanvasCollapseState
}

const STATUSES: AgentRuntimeStatus[] = ['running', 'failed', 'exited', 'standby']

/**
 * A Space with up to three below it, a few of its windows cards. Lengths are as a drag leaves
 * them, screen pixels over a zoom, so their sums round.
 */
function generate(rand: () => number): Layout {
  const nodes: Node<TerminalNodeData>[] = []
  const collapsedNodeIds: Record<string, true> = {}
  const length = (from: number, to: number) => (from + rand() * (to - from)) / 1.1
  const [left, top] = [length(-600, 200), length(-600, 200)]
  const spaces: WorkspaceSpaceState[] = []
  const spaceCount = 1 + Math.floor(rand() * 4)
  for (let at = 0; at < spaceCount; at++) {
    const rect = {
      x: left + length(0, 400),
      y: top + length(0, 400),
      width: length(800, 1800),
      height: length(600, 1600),
    }
    const nodeIds = Array.from({ length: Math.floor(rand() * 5) }, (_unused, index) => {
      const id = `n${at}-${index}`
      nodes.push({
        id,
        position: { x: rect.x + length(0, 800), y: rect.y + length(0, 800) },
        data: {
          kind: 'terminal',
          title: id,
          status: STATUSES[Math.floor(rand() * STATUSES.length)],
          width: length(220, 520),
          height: length(80, 380),
        } as TerminalNodeData,
      })
      if (rand() < 0.2) {
        collapsedNodeIds[id] = true
      }
      return id
    })
    spaces.push({
      id: `s${at}`,
      name: `s${at}`,
      parentSpaceId: at === 0 ? null : `s${Math.floor(rand() * at)}`,
      nodeIds,
      rect,
      labelColor: null,
      directoryPath: '/project',
      targetMountId: null,
    })
  }
  return { nodes, spaces, state: { ...EMPTY_CANVAS_COLLAPSE, collapsedNodeIds } }
}

/** What a run does to a card between two presses: a status, never a position. */
function withNewStatuses(layout: Layout, rand: () => number): Layout {
  return {
    ...layout,
    nodes: layout.nodes.map(node => ({
      ...node,
      data: { ...node.data, status: STATUSES[Math.floor(rand() * STATUSES.length)] },
    })),
  }
}

/** The whole group moved by one drag of the outermost Space. */
function translated(layout: Layout, dx: number, dy: number): Layout {
  return {
    ...layout,
    nodes: layout.nodes.map(node => ({
      ...node,
      position: { x: node.position.x + dx, y: node.position.y + dy },
    })),
    spaces: layout.spaces.map(space => ({
      ...space,
      rect: space.rect && { ...space.rect, x: space.rect.x + dx, y: space.rect.y + dy },
    })),
  }
}

interface Pressed {
  spaceId: string
  layout: Layout
  snapshot?: CollapseArrangeSnapshot
  planned: boolean
}

function press({ spaceId, layout, snapshot }: Omit<Pressed, 'planned'>): Pressed {
  const plan = planCollapsedArrangement(
    spaceId,
    layout.nodes,
    layout.spaces,
    layout.state,
    snapshot,
  )
  return plan
    ? { spaceId, layout: plan, snapshot: plan.snapshot, planned: true }
    : { spaceId, layout, snapshot, planned: false }
}

/** Any Space of the group: one below the outermost also moves the frames above it. */
const generatePress = (seed: number, rand: () => number) => {
  const layout = generate(rand)
  return { layout, spaceId: layout.spaces[seed % layout.spaces.length].id }
}

const undo = ({ layout, snapshot }: Pressed) =>
  restoreCollapsedArrangement(snapshot!, layout.nodes, layout.spaces, layout.state)

const numbers = (layout: Layout) => [
  ...layout.nodes.flatMap(node => [node.position.x, node.position.y]),
  ...layout.spaces.flatMap(({ rect }) => [rect!.x, rect!.y, rect!.width, rect!.height]),
]

describe('collapse and arrange, pressed again', () => {
  // #982: an undo entry goes back to the layout before the FIRST press for as long as the Space is
  // still in the state the presses produced, whatever its runs did to the order of the cards.
  it('undoes to the layout an undo right after the first press gives', () => {
    let replanned = 0
    for (let seed = 1; seed <= 300; seed++) {
      const rand = seededRandom(seed)
      let pressed = press(generatePress(seed, rand))
      let first = pressed
      for (let again = 0; again < 3; again++) {
        pressed = { ...pressed, layout: withNewStatuses(pressed.layout, rand) }
        if (rand() < 0.3) {
          const [dx, dy] = [rand() * 900 - 450, rand() * 900 - 450]
          pressed = { ...pressed, layout: translated(pressed.layout, dx, dy) }
          first = { ...first, layout: translated(first.layout, dx, dy) }
        }
        pressed = press(pressed)
        replanned += pressed.planned ? 1 : 0
      }

      const label = `seed ${seed}`
      expect(first.planned, label).toBe(true)
      const [actual, expected] = [undo(pressed), undo(first)]
      expect(actual.state, label).toEqual(expected.state)
      const expectedNumbers = numbers(expected)
      for (const [index, value] of numbers(actual).entries()) {
        expect(Math.abs(value - expectedNumbers[index]), label).toBeLessThan(0.001)
      }
    }
    // Not vacuous: a press that changes nothing keeps the entry trivially.
    expect(replanned).toBeGreaterThan(300)
  })

  // The plan compares lengths it computes with the ones it wrote: a difference of rounding only is
  // not a layout change, so it writes nothing and records no undo entry.
  it('changes nothing when nothing changed since', () => {
    const replannedSeeds: number[] = []
    for (let seed = 1; seed <= 2000; seed++) {
      if (press(press(generatePress(seed, seededRandom(seed)))).planned) {
        replannedSeeds.push(seed)
      }
    }
    expect(replannedSeeds).toEqual([])
  })

  // Presses on an outer and an inner Space reach one row by different sums. Every card of a row
  // has to get the same `y`, or the reading order of the next press swaps two of them.
  it('changes nothing on a press right after any other, of whichever Space', () => {
    const replannedSeeds: string[] = []
    for (let seed = 1; seed <= 3000; seed++) {
      const rand = seededRandom(seed)
      let layout = generate(rand)
      for (let step = 0; step < 6; step++) {
        const spaceId = `s${Math.floor(rand() * layout.spaces.length)}`
        const arrange = ({ nodes, spaces, state }: Layout) =>
          planCollapsedArrangement(spaceId, nodes, spaces, state)
        layout = withNewStatuses(layout, rand)
        layout = arrange(layout) ?? layout
        if (arrange(layout)) {
          replannedSeeds.push(`${seed}/${step}`)
        }
      }
    }
    expect(replannedSeeds).toEqual([])
  })
})
