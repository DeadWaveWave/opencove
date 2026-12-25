import { describe, expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { arrangeSelectedWindows } from '../../../src/contexts/workspace/presentation/renderer/utils/arrangeSelection'

const node = (id: string, x: number, y: number): Node<TerminalNodeData> =>
  ({
    id,
    type: 'terminalNode',
    position: { x, y },
    data: { title: id, kind: 'note', width: 300, height: 200, status: null, agent: null },
  }) as unknown as Node<TerminalNodeData>

const space = (id: string, nodeIds: string[], rect: WorkspaceSpaceState['rect']) =>
  ({
    id,
    name: id,
    directoryPath: '/tmp',
    targetMountId: null,
    parentSpaceId: null,
    pinned: false,
    sortOrder: 0,
    labelColor: null,
    nodeIds,
    rect,
  }) as WorkspaceSpaceState

const frame = (item: Node<TerminalNodeData>) => ({
  left: item.position.x,
  top: item.position.y,
  right: item.position.x + item.data.width,
  bottom: item.position.y + item.data.height,
})
const overlap = (a: ReturnType<typeof frame>, b: ReturnType<typeof frame>) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

describe('arranging chosen windows', () => {
  it('packs them together and moves no other window', () => {
    const nodes = [node('a', 0, 0), node('b', 900, 700), node('c', 1900, 90), node('other', 340, 0)]
    const result = arrangeSelectedWindows({ nodeIds: ['a', 'b', 'c'], nodes, spaces: [] })

    expect(result.didChange).toBe(true)
    expect(result.nodes.find(item => item.id === 'other')).toBe(nodes[3])
    const frames = result.nodes.map(frame)
    for (const [index, left] of frames.entries()) {
      expect(frames.slice(index + 1).some(right => overlap(left, right))).toBe(false)
    }
    const chosen = result.nodes.filter(item => item.id !== 'other').map(frame)
    const width = Math.max(...chosen.map(f => f.right)) - Math.min(...chosen.map(f => f.left))
    const height = Math.max(...chosen.map(f => f.bottom)) - Math.min(...chosen.map(f => f.top))
    expect(width).toBeLessThan(1100)
    expect(height).toBeLessThan(800)
  })

  it('arranges the Space of a chosen window and leaves the other Spaces alone', () => {
    const nodes = [node('in-1', 500, 420), node('in-2', 940, 700), node('else', 4000, 4000)]
    const spaces = [
      space('chosen', ['in-1', 'in-2'], { x: 100, y: 100, width: 1200, height: 900 }),
      space('elsewhere', ['else'], { x: 3900, y: 3900, width: 700, height: 600 }),
    ]
    const result = arrangeSelectedWindows({ nodeIds: ['in-1'], nodes, spaces })

    expect(result.didChange).toBe(true)
    expect(result.nodes.find(item => item.id === 'in-2')).not.toBe(nodes[1])
    expect(result.nodes.find(item => item.id === 'else')?.position).toEqual(nodes[2]!.position)
    expect(result.spaces.find(item => item.id === 'elsewhere')?.rect).toEqual(spaces[1]!.rect)
  })

  // Three windows piled up in a small child Space: arranging them makes it grow.
  const pile = [node('c-1', 60, 60), node('c-2', 70, 70), node('c-3', 80, 80)]
  const parentRect = { x: 0, y: 0, width: 1000, height: 900 }
  const child = {
    ...space('child', ['c-1', 'c-2', 'c-3'], { x: 24, y: 24, width: 380, height: 280 }),
    parentSpaceId: 'parent',
  }
  const rectFrame = ({ rect }: WorkspaceSpaceState) => ({
    left: rect!.x,
    top: rect!.y,
    right: rect!.x + rect!.width,
    bottom: rect!.y + rect!.height,
  })

  it('makes room in a chosen Space for its child Space, wherever the document lists them', () => {
    const nodes = [node('own-1', 40, 520), node('own-2', 500, 520), ...pile]
    const parent = space('parent', ['own-1', 'own-2'], parentRect)
    for (const spaces of [
      [parent, child],
      [child, parent],
    ]) {
      const result = arrangeSelectedWindows({
        nodeIds: nodes.map(item => item.id),
        spaceIds: ['parent'],
        nodes,
        spaces,
      })
      const inner = rectFrame(result.spaces.find(item => item.id === 'child')!)
      expect(inner.bottom).toBeGreaterThan(304)
      expect(result.nodes.slice(0, 2).some(item => overlap(frame(item), inner))).toBe(false)
    }
  })

  it('keeps the child Spaces of a chosen Space apart when it has no window of its own', () => {
    const sibling = {
      ...space('sibling', ['s-1'], { x: 440, y: 24, width: 380, height: 280 }),
      parentSpaceId: 'parent',
    }
    const nodes = [...pile, node('s-1', 500, 60)]
    const result = arrangeSelectedWindows({
      nodeIds: nodes.map(item => item.id),
      spaceIds: ['parent'],
      nodes,
      spaces: [space('parent', [], parentRect), child, sibling],
    })
    const [, first, second] = result.spaces.map(rectFrame)
    expect(overlap(first!, second!)).toBe(false)
  })
})
