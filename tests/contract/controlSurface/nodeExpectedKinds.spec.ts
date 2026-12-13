// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { nodeDeleteOperation as remove } from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import { nodeMoveOperation as move } from '../../../src/shared/contracts/controlSurface/operations/domains/nodeMove'

const base = {
  'node.delete': [{ nodeId: 'n' }, { nodeIds: ['a', 'b'] }],
  'node.move': [{ nodeIds: ['a'], to: { kind: 'root' } }],
} as const

describe.each([remove, move])('$id expectedKinds', op => {
  const payloads = base[op.id as keyof typeof base]

  it.each([[['note']], [['note', 'task']], [['plugin', 'image', 'role']]])(
    'accepts %j and passes it through',
    expectedKinds => {
      for (const payload of payloads) {
        const parsed = op.input.safeParse({ ...payload, expectedKinds })
        expect(parsed.success).toBe(true)
        const normalized = op.normalize(parsed.data as never) as { expectedKinds?: unknown }
        expect(normalized.expectedKinds).toEqual(expectedKinds)
      }
    },
  )

  it('drops a repeated kind', () => {
    const parsed = op.input.parse({ ...payloads[0], expectedKinds: ['note', 'note', 'task'] })
    expect(op.normalize(parsed as never)).toMatchObject({ expectedKinds: ['note', 'task'] })
  })

  it.each([[[]], [['bogus']], [['note', 'unknown']], ['note'], [[1]], [null]])(
    'refuses %j',
    expectedKinds => {
      expect(op.input.safeParse({ ...payloads[0], expectedKinds }).success).toBe(false)
    },
  )

  it('leaves the field out when the caller does', () => {
    expect(op.normalize(op.input.parse(payloads[0]) as never)).not.toHaveProperty('expectedKinds')
  })
})
