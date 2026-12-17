import { describe, expect, it } from 'vitest'
import { arrangeWorkspaceAll } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.all'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeSpace,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'
import { resolveArrangeWrapWidth } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.viewport'
import { resolveCanonicalNodeSize } from '../../../src/contexts/workspace/domain/workspaceNodeSizing'

type Kind = 'note' | 'task' | 'agent' | 'terminal'
interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const VIEWPORT = { width: 1755, height: 1027 }

/**
 * A canvas shaped like the one in the report that motivated the canvas-level score: seven Spaces of
 * notes and tasks, four empty Spaces and a handful of root windows (three tall Agents among them).
 * Ranked by aspect first, it packed every Space into one row and the root windows into one column,
 * so the whole canvas fit the viewport only at 25% zoom with 82% of its bounding box empty.
 */
function createReportedCanvas(): {
  nodes: WorkspaceArrangeNode[]
  spaces: WorkspaceArrangeSpace[]
} {
  const nodes: WorkspaceArrangeNode[] = []
  const spaces: WorkspaceArrangeSpace[] = []
  let sequence = 0

  const createNode = (kind: Kind, x: number, y: number): WorkspaceArrangeNode => {
    const size = resolveCanonicalNodeSize({ kind, bucket: 'regular' })
    sequence += 1
    return {
      id: `${kind}-${sequence}`,
      position: { x, y },
      data: { kind, width: size.width, height: size.height },
    }
  }

  const createSpace = (id: string, kinds: Kind[], origin: { x: number; y: number }) => {
    const owned = kinds.map((kind, index) =>
      createNode(
        kind,
        origin.x + 24 + (index % 3) * 300,
        origin.y + 24 + Math.floor(index / 3) * 400,
      ),
    )
    nodes.push(...owned)
    spaces.push({
      id,
      nodeIds: owned.map(node => node.id),
      rect:
        owned.length > 0
          ? { x: origin.x, y: origin.y, width: 1000, height: 900 }
          : { x: origin.x, y: origin.y, width: 276, height: 180 },
    })
  }

  createSpace('bugs', ['task', 'task', 'task'], { x: 4200, y: 300 })
  createSpace('canvas', ['task', 'task', 'task'], { x: 600, y: 2600 })
  createSpace('workspace', ['note', 'note', 'note', 'task', 'task', 'note'], { x: 2400, y: 1800 })
  createSpace('automation', ['note', 'note', 'task'], { x: 5200, y: 3100 })
  createSpace('agents', ['note', 'note', 'note', 'task', 'task', 'note', 'note'], {
    x: 300,
    y: 300,
  })
  createSpace('notes', ['note', 'note'], { x: 3600, y: 3600 })
  createSpace('plugins-dev', ['task', 'note', 'note'], { x: 1800, y: 4200 })
  createSpace('project', [], { x: 7000, y: 200 })
  createSpace('browser', [], { x: 7000, y: 900 })
  createSpace('plugins', [], { x: 7000, y: 1600 })
  createSpace('perception', [], { x: 7000, y: 2300 })

  const roots: Array<[Kind, number, number]> = [
    ['note', 6100, 4400],
    ['note', 900, 4800],
    ['note', 3100, 300],
    ['task', 5600, 1200],
    ['agent', 200, 3700],
    ['agent', 4600, 4900],
    ['agent', 7600, 3400],
    ['terminal', 2700, 5400],
    ['terminal', 6900, 5600],
  ]
  for (const [kind, x, y] of roots) {
    nodes.push(createNode(kind, x, y))
  }

  return { nodes, spaces }
}

/** The top-level blocks a canvas arrange places: each Space, and each window no Space owns. */
function topLevelRects(nodes: WorkspaceArrangeNode[], spaces: WorkspaceArrangeSpace[]): Rect[] {
  const owned = new Set(spaces.flatMap(space => space.nodeIds))
  return [
    ...spaces.flatMap(space => (space.rect ? [space.rect] : [])),
    ...nodes
      .filter(node => !owned.has(node.id))
      .map(node => ({ ...node.position, width: node.data.width, height: node.data.height })),
  ]
}

function measure(rects: Rect[]): { zoomToFit: number; fill: number } {
  const minX = Math.min(...rects.map(rect => rect.x))
  const minY = Math.min(...rects.map(rect => rect.y))
  const width = Math.max(...rects.map(rect => rect.x + rect.width)) - minX
  const height = Math.max(...rects.map(rect => rect.y + rect.height)) - minY
  const content = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)

  return {
    zoomToFit: Math.min(VIEWPORT.width / width, VIEWPORT.height / height),
    fill: content / (width * height),
  }
}

function overlaps(left: Rect, right: Rect): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  )
}

function arrange(input: { nodes: WorkspaceArrangeNode[]; spaces: WorkspaceArrangeSpace[] }) {
  return arrangeWorkspaceAll({
    ...input,
    wrapWidth: resolveArrangeWrapWidth(VIEWPORT),
    viewport: VIEWPORT,
  })
}

describe('workspace arrange: canvas composition', () => {
  it('lays a mixed canvas out to be read at the viewport, not to a matching but empty frame', () => {
    const result = arrange(createReportedCanvas())
    const metrics = measure(topLevelRects(result.nodes, result.spaces))

    // The aspect-first score reached 0.251 zoom and 0.18 fill on this canvas.
    expect(metrics.zoomToFit).toBeGreaterThanOrEqual(0.4)
    expect(metrics.fill).toBeGreaterThanOrEqual(0.5)
  })

  it('places no top-level block over another', () => {
    const result = arrange(createReportedCanvas())
    const rects = topLevelRects(result.nodes, result.spaces)

    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        expect(overlaps(rects[i]!, rects[j]!)).toBe(false)
      }
    }
  })

  it('is stable: arranging the arranged canvas again changes nothing', () => {
    const once = arrange(createReportedCanvas())
    const twice = arrange({ nodes: once.nodes, spaces: once.spaces })

    expect(twice.didChange).toBe(false)
  })
})
