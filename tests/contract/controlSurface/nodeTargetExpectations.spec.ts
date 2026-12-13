// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  nodeDeleteOperation as remove,
  nodeUpdateOperation as update,
} from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import { nodeMoveOperation as move } from '../../../src/shared/contracts/controlSurface/operations/domains/nodeMove'

const base = {
  'node.delete': [{ nodeId: 'n' }, { nodeIds: ['a', 'b'] }],
  'node.move': [{ nodeIds: ['a'], to: { kind: 'root' } }],
  'node.update': [
    { nodeId: 'n', kind: 'note' },
    { nodeId: 'n', kind: 'terminal', title: 'T' },
  ],
} as const

const ops = [remove, move, update]
const payloadsOf = (op: (typeof ops)[number]) => base[op.id as keyof typeof base]
const normalized = (op: (typeof ops)[number], input: unknown) =>
  op.normalize(op.input.parse(input) as never) as Record<string, unknown>

describe.each(ops)('$id expectedKinds', op => {
  const payloads = payloadsOf(op)

  it.each([[['note']], [['note', 'task']], [['plugin', 'image', 'role']]])(
    'accepts %j and passes it through',
    expectedKinds => {
      for (const payload of payloads) {
        const parsed = op.input.safeParse({ ...payload, expectedKinds })
        expect(parsed.success).toBe(true)
        const result = op.normalize(parsed.data as never) as { expectedKinds?: unknown }
        expect(result.expectedKinds).toEqual(expectedKinds)
      }
    },
  )

  it('drops a repeated kind', () => {
    expect(
      normalized(op, { ...payloads[0], expectedKinds: ['note', 'note', 'task'] }),
    ).toMatchObject({ expectedKinds: ['note', 'task'] })
  })

  it.each([[[]], [['bogus']], [['note', 'unknown']], ['note'], [[1]], [null]])(
    'refuses %j',
    expectedKinds => {
      expect(op.input.safeParse({ ...payloads[0], expectedKinds }).success).toBe(false)
    },
  )
})

describe.each(ops)('$id expectedState, expectedTitles, expectedSpaceIds', op => {
  const payloads = payloadsOf(op)
  const all = {
    expectedState: 'done',
    expectedTitles: ['Fix login', 'Ship'],
    expectedSpaceIds: ['space-main', null],
  }

  it('accepts and passes every field through', () => {
    for (const payload of payloads) {
      expect(normalized(op, { ...payload, ...all })).toMatchObject(all)
    }
  })

  it('drops repeated titles and Spaces', () => {
    expect(
      normalized(op, {
        ...payloads[0],
        expectedTitles: ['A', 'A', 'a'],
        expectedSpaceIds: [null, 's', null, 's'],
      }),
    ).toMatchObject({ expectedTitles: ['A', 'a'], expectedSpaceIds: [null, 's'] })
  })

  it('leaves out every field the caller does', () => {
    const result = normalized(op, payloads[0])
    for (const key of ['expectedKinds', 'expectedState', 'expectedTitles', 'expectedSpaceIds']) {
      expect(result).not.toHaveProperty(key)
    }
  })

  it.each([
    { expectedState: '' },
    { expectedState: 'x'.repeat(33) },
    { expectedState: ['done'] },
    { expectedState: null },
    { expectedTitles: [] },
    { expectedTitles: [''] },
    { expectedTitles: ['x'.repeat(513)] },
    { expectedTitles: Array.from({ length: 33 }, (_, i) => `t${i}`) },
    { expectedTitles: 'Fix login' },
    { expectedTitles: [null] },
    { expectedSpaceIds: [] },
    { expectedSpaceIds: [''] },
    { expectedSpaceIds: ['x'.repeat(257)] },
    { expectedSpaceIds: Array.from({ length: 65 }, (_, i) => `s${i}`) },
    { expectedSpaceIds: null },
    { expectedSpaceIds: 's' },
  ])('refuses %j', field => {
    expect(op.input.safeParse({ ...payloads[0], ...field }).success).toBe(false)
  })

  it('accepts the upper bounds', () => {
    const upper = {
      expectedState: 'x'.repeat(32),
      expectedTitles: Array.from({ length: 32 }, (_, i) => `${i}`.padEnd(512, 'x')),
      expectedSpaceIds: Array.from({ length: 64 }, (_, i) => `s${i}`),
    }
    expect(op.input.safeParse({ ...payloads[0], ...upper }).success).toBe(true)
  })
})
