// @vitest-environment node
import { expect, it } from 'vitest'
import { OpenCoveAppError } from '../../../src/shared/errors/appError'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { membershipViolations, moveFixture, newOverlaps } from './nodeControlMove.helpers'

/** Small deterministic PRNG (mulberry32) so a failing seed can be replayed. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ACCEPTED_REFUSALS = new Set([
  'layout.would_overlap',
  'common.invalid_input',
  'node.not_found',
  'space.not_found',
])

it.each(Array.from({ length: 24 }, (_, seed) => seed + 1))(
  'random create/update/move sequences keep membership and add no unreported overlap (seed %i)',
  async seed => {
    const rand = random(seed)
    const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
    const coordinate = () => Math.round(rand() * 5000 - 1500)
    const f = moveFixture()
    const spaceIds = ['space', 'other', 'child']
    for (let step = 0; step < 20; step++) {
      const before = structuredClone(f.workspace()) as NodeControlWorkspace
      const nodeIds = before.nodes.map(node => node.id)
      const allowOverlap = rand() < 0.15 ? true : undefined
      const explicit = rand() < 0.6
      const kind = pick(['create', 'update', 'move'] as const)
      let warnings: string[] | undefined
      try {
        if (kind === 'create') {
          const root = rand() < 0.3
          const result = await f.run({
            near: undefined,
            projectId: 'project',
            space: root ? undefined : { kind: 'spaceId', spaceId: pick(spaceIds) },
            frame: explicit ? { x: coordinate(), y: coordinate() } : undefined,
            allowOverlap,
          })
          warnings = result.warnings
        } else if (kind === 'update') {
          const result = await f.update({
            nodeId: pick(nodeIds),
            frame: { x: coordinate(), y: coordinate(), width: 200 + rand() * 200 },
            allowOverlap,
          })
          warnings = result.warnings
        } else {
          const to =
            rand() < 0.25
              ? ({ kind: 'root' } as const)
              : ({ kind: 'space', spaceId: pick(spaceIds) } as const)
          const placement = explicit
            ? ({ kind: 'at', x: coordinate(), y: coordinate() } as const)
            : undefined
          const result = await f.move({
            nodeIds: [pick(nodeIds), ...(rand() < 0.3 ? [pick(nodeIds)] : [])],
            to,
            placement,
            allowOverlap,
          })
          warnings = result.warnings
        }
      } catch (error) {
        expect(error).toBeInstanceOf(OpenCoveAppError)
        expect(ACCEPTED_REFUSALS.has((error as OpenCoveAppError).code)).toBe(true)
        // A refusal changes nothing.
        expect(f.workspace()).toEqual(before)
        continue
      }
      const after = f.workspace()
      expect(membershipViolations(after)).toEqual([])
      const overlaps = newOverlaps(before, after)
      if (overlaps.length) {
        // Either the caller allowed it, or automatic placement reported it.
        expect(allowOverlap === true || warnings?.includes('space_overlap')).toBe(true)
        if (!allowOverlap) {
          // Only automatic placement may add one; explicit geometry is refused instead.
          expect(kind !== 'update' && !explicit).toBe(true)
        }
      }
    }
  },
)
