// @vitest-environment node
import { expect, it } from 'vitest'
import * as z from 'zod'
import {
  CONTROL_SURFACE_OPERATIONS,
  defineOperation,
  getControlSurfaceOperation,
} from '../../../src/shared/contracts/controlSurface/operations'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import type { ControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { sessionLaunchAgentOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/session'
import { validateOperationInput } from '../../support/validateOperationInput'

it('has unique, complete metadata and strictly exportable wire schemas', () => {
  expect(new Set(CONTROL_SURFACE_OPERATIONS.map(op => op.id)).size).toBe(
    CONTROL_SURFACE_OPERATIONS.length,
  )
  expect(CONTROL_SURFACE_OPERATIONS).toHaveLength(185)
  expect(getControlSurfaceOperation('node.resolveCallerSelector')).toMatchObject({
    kind: 'query',
    contract: 'schema',
    scope: 'read',
  })
  expect(getControlSurfaceOperation('space.update')).toMatchObject({
    kind: 'command',
    contract: 'schema',
    scope: 'interact',
  })
  for (const op of CONTROL_SURFACE_OPERATIONS) {
    expect(Object.isFrozen(op)).toBe(true)
    expect(getControlSurfaceOperation(op.id)).toBe(op)
    expect(op.summary.trim().length).toBeGreaterThan(0)
    expect(['read', 'interact', 'admin']).toContain(op.scope)
    expect([
      'always',
      'desktop-managed-worker',
      'managed-runtime',
      'worker-process',
      'debug',
    ]).toContain(op.availability)
    expect(() => z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' })).not.toThrow()
  }
})
it('preserves invalid_input envelopes and never reports received values', async () => {
  const { createControlSurface } =
    await import('../../../src/app/main/controlSurface/controlSurface')
  const actual = createControlSurface()
  registerOperation(actual, sessionLaunchAgentOperation, {
    handle: () => {
      throw new Error('must not run')
    },
    defaultErrorCode: 'agent.launch_failed',
  })
  const secret = 'private-prompt-token'
  const results = await Promise.all(
    [{ cwd: '/repo', prompt: { secret } }, { prompt: secret }].map(payload =>
      actual.invoke({ now: () => new Date() } as Parameters<ControlSurface['invoke']>[0], {
        id: 'session.launchAgent',
        kind: 'command',
        payload,
      }),
    ),
  )
  for (const result of results) {
    expect(result).toMatchObject({
      __opencoveControlEnvelope: true,
      ok: false,
      error: { code: 'common.invalid_input' },
    })
    expect(JSON.stringify(result)).not.toContain(secret)
  }
})

it('names three wrong fields in the message and all of them in the issues', () => {
  const field = z.object({ id: z.string() })
  const operation = defineOperation({
    id: 'test.manyFields',
    kind: 'query',
    scope: 'read',
    availability: 'always',
    summary: 'Count the wrong fields.',
    input: z.object({
      a: z.string(),
      b: field,
      c: z.array(z.string()),
      d: z.string(),
      e: z.string(),
    }),
    errors: [],
  })
  expect(() => validateOperationInput(operation, { a: 1, b: {}, c: ['x', 2] })).toThrow(
    expect.objectContaining({
      debugMessage: expect.stringMatching(
        /^Invalid payload for test\.manyFields: a: [^;]+; b\.id: [^;]+; c\.1: [^;]+; and 2 more$/,
      ),
      details: {
        issues: [['a'], ['b', 'id'], ['c', 1], ['d'], ['e']].map(path =>
          expect.objectContaining({ path, expected: 'string' }),
        ),
      },
    }),
  )
})

it('defaults normalization to identity and freezes constructors', () => {
  const meta = {
    id: 'test.identity',
    kind: 'query',
    scope: 'read',
    summary: 'Read a value.',
    availability: 'always',
  } as const
  const op = defineOperation({ ...meta, input: z.string(), errors: [] })
  expect(op.normalize('value')).toBe('value')
  expect(Object.isFrozen(op)).toBe(true)
})

// Query kind describes dispatch, not whether the handler is side-effect-free.
it.each([
  ['endpoint.readDirectory', 'admin'],
  ['session.finalMessage', 'interact'],
  ['session.finalMessageForNode', 'interact'],
  ['plugin.sidebar.items', 'interact'],
] as const)('classifies side-effecting query %s as %s', (id, scope) => {
  expect(getControlSurfaceOperation(id)).toMatchObject({ kind: 'query', scope })
})

it('describes every input field in words an agent can act on', () => {
  const problems: string[] = []
  const visit = (schema: unknown, path: string, field: string | null): void => {
    if (!schema || typeof schema !== 'object') {
      return
    }
    const node = schema as Record<string, unknown>
    const description = typeof node.description === 'string' ? node.description.trim() : null
    if (description !== null && field !== null) {
      const lowered = description.toLowerCase()
      if (
        description.length < 8 ||
        lowered === field.toLowerCase() ||
        lowered.startsWith(`${field.toLowerCase()}:`) ||
        /^(provide|perform|query|set) (the|a) (identifier|value|field)\b/i.test(description)
      ) {
        problems.push(`${path}: "${description}"`)
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && value && typeof value === 'object') {
        for (const [name, child] of Object.entries(value)) {
          visit(child, `${path}.${name}`, name)
        }
      } else if (Array.isArray(value)) {
        value.forEach((child, index) => visit(child, `${path}[${index}]`, field))
      } else if (value && typeof value === 'object') {
        visit(value, `${path}.${key}`, field)
      }
    }
  }
  for (const op of CONTROL_SURFACE_OPERATIONS) {
    visit(z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' }), op.id, null)
  }
  expect(problems).toEqual([])
})
