// @vitest-environment node
import { expect, it } from 'vitest'
import * as z from 'zod'
import { pluginOperations } from '../../../src/shared/contracts/controlSurface/operations/domains/plugin'

const valid: Record<string, unknown> = {
  'plugin.list': null,
  'plugin.details': { pluginId: 'sample' },
  'plugin.reload': { pluginId: 'sample' },
  'plugin.uninstall': { pluginId: 'sample' },
  'plugin.setEnabled': { pluginId: 'sample', enabled: false },
  'plugin.install': { directory: '/repo/plugin' },
  'plugin.git.install': { repository: 'https://github.com/example/plugin.git' },
  'plugin.git.check': { pluginId: 'sample' },
  'plugin.git.update': { pluginId: 'sample', ref: 'main' },
  'plugin.git.apply': { candidateId: 'candidate' },
  'plugin.source': { pluginId: 'sample' },
  'plugin.rollback': { pluginId: 'sample', revision: 'revision' },
  'plugin.discover': { query: '' },
  'plugin.window.open': { pluginId: 'sample', anchor: { x: 1, y: 2 } },
  'plugin.window.list': { pluginId: 'sample' },
  'plugin.command.run': { pluginId: 'sample', commandId: 'select' },
  'plugin.skill.get': { pluginId: 'sample', skillId: 'review' },
}
for (const op of pluginOperations) {
  if (op.contract !== 'schema' || !(op.id in valid)) {
    continue
  }
  it(`${op.id}: strict JSON Schema export`, () => {
    expect(() => z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' })).not.toThrow()
    expect(op.errors).toEqual(['plugin.operation_failed'])
  })
}

for (const op of pluginOperations) {
  if (op.contract !== 'schema' || op.id === 'plugin.list' || !(op.id in valid)) {
    continue
  }
  it(`${op.id}: wire schema enforces object fields and exports their constraints`, () => {
    expect(op.input.safeParse(valid[op.id]).success).toBe(true)
    for (const payload of [[], 123, 'payload']) {
      expect(op.input.safeParse(payload).success).toBe(false)
    }
    const schema = z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' })
    if (op.id === 'plugin.discover') {
      expect(op.input.safeParse(null).success).toBe(true)
      expect(op.input.safeParse(undefined).success).toBe(true)
      expect(op.input.safeParse({ query: 123 }).success).toBe(false)
      expect(schema.anyOf).toContainEqual(
        expect.objectContaining({ type: 'object', properties: { query: { type: 'string' } } }),
      )
    } else {
      expect(op.input.safeParse(null).success).toBe(false)
      expect(op.input.safeParse({}).success).toBe(false)
      expect(schema.type).toBe('object')
      const required = Object.keys(valid[op.id] as object).filter(
        key => !['ref', 'anchor'].includes(key),
      )
      expect(schema.required).toHaveLength(required.length)
      expect(schema.required).toEqual(expect.arrayContaining(required))
      for (const key of schema.required ?? []) {
        expect(schema.properties?.[key]).toEqual(
          expect.objectContaining({ type: key === 'enabled' ? 'boolean' : 'string' }),
        )
        expect(op.input.safeParse({ ...(valid[op.id] as object), [key]: 123 }).success).toBe(false)
        const missing = { ...(valid[op.id] as Record<string, unknown>) }
        delete missing[key]
        expect(op.input.safeParse(missing).success).toBe(false)
      }
    }
    expect(schema.anyOf ?? []).not.toContainEqual({})
  })
}
