// @vitest-environment node
import * as z from 'zod'
import { describe, expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSpaceHandlers } from '../../../src/app/main/controlSurface/handlers/spaceHandlers'
import { registerSyncHandlers } from '../../../src/app/main/controlSurface/handlers/syncHandlers'
import { approveNoRoots } from '../../support/stateRootApproval'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations/registry'
import {
  CANVAS_COORDINATE_LIMIT,
  CANVAS_SIZE_LIMIT,
} from '../../../src/shared/contracts/controlSurface/operations/canvasDomain'

/**
 * Every canvas geometry number a caller can send: a coordinate, a size, or an amount in canvas
 * units. Field names, wherever they sit in an operation's input.
 */
const GEOMETRY_FIELDS = new Set(['x', 'y', 'width', 'height', 'grow', 'dx', 'dy', 'gap'])

type JsonSchema = {
  type?: string | string[]
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
  additionalProperties?: JsonSchema | boolean
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  $defs?: Record<string, JsonSchema>
}

const isNumber = (schema: JsonSchema) =>
  schema.type === 'number' ||
  schema.type === 'integer' ||
  (Array.isArray(schema.type) && schema.type.some(type => type === 'number' || type === 'integer'))

/** Names that hold geometry as an object (`frame: {x, y, …}`), wherever they sit. */
const GEOMETRY_CONTAINERS = new Set([
  'frame',
  'rect',
  'position',
  'at',
  'anchor',
  'size',
  'viewport',
  'by',
  'placement',
])

/**
 * A schema that says nothing about its type (`z.unknown()`, `z.any()`): `{}` in JSON Schema. A
 * geometry field like that passes any number through unseen (review 9, finding 1).
 */
const untyped = (schema: JsonSchema): boolean =>
  schema.type === undefined &&
  schema.properties === undefined &&
  (schema.anyOf ?? schema.oneOf ?? schema.allOf) === undefined
const variantsOf = (schema: JsonSchema): JsonSchema[] =>
  schema.anyOf || schema.oneOf
    ? [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].flatMap(variantsOf)
    : [schema]

/** Every geometry-named field (or geometry container) whose schema, or one of its variants, is untyped. */
function untypedGeometry(schema: JsonSchema, path: string, out: string[]) {
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    if (
      (GEOMETRY_FIELDS.has(key) || GEOMETRY_CONTAINERS.has(key)) &&
      variantsOf(child).some(untyped)
    ) {
      out.push(`${path}.${key}`)
    }
    untypedGeometry(child, `${path}.${key}`, out)
  }
  for (const nested of [
    ...(schema.anyOf ?? []),
    ...(schema.oneOf ?? []),
    ...(schema.allOf ?? []),
    ...Object.values(schema.$defs ?? {}),
    ...(schema.items ? [schema.items] : []),
    ...(typeof schema.additionalProperties === 'object' ? [schema.additionalProperties] : []),
  ]) {
    untypedGeometry(nested, path, out)
  }
  return out
}

/** Every `path → number schema` for a geometry field name, in any nesting. */
function geometryNumbers(schema: JsonSchema, path: string, out: [string, JsonSchema][]) {
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    const variants = [child, ...(child.anyOf ?? []), ...(child.oneOf ?? [])]
    for (const variant of variants) {
      if (GEOMETRY_FIELDS.has(key) && isNumber(variant)) {
        out.push([`${path}.${key}`, variant])
      }
    }
    geometryNumbers(child, `${path}.${key}`, out)
  }
  for (const nested of [
    ...(schema.anyOf ?? []),
    ...(schema.oneOf ?? []),
    ...(schema.allOf ?? []),
    ...Object.values(schema.$defs ?? {}),
    ...(schema.items ? [schema.items] : []),
    ...(typeof schema.additionalProperties === 'object' ? [schema.additionalProperties] : []),
  ]) {
    geometryNumbers(nested, path, out)
  }
  return out
}

const lower = (s: JsonSchema) => s.minimum ?? s.exclusiveMinimum
const upper = (s: JsonSchema) => s.maximum ?? s.exclusiveMaximum

describe('every canvas geometry number an operation accepts is bounded (security H1)', () => {
  const fields = CONTROL_SURFACE_OPERATIONS.flatMap(operation =>
    operation.contract === 'schema'
      ? geometryNumbers(
          z.toJSONSchema(operation.input, { io: 'input', unrepresentable: 'any' }) as JsonSchema,
          operation.id,
          [],
        )
      : [],
  )

  it('finds the geometry inputs (the enumeration is not empty)', () => {
    const ids = new Set(fields.map(([path]) => path.split('.').slice(0, 2).join('.')))
    for (const id of ['node.create', 'space.update', 'space.move', 'space.createChild']) {
      expect(
        [...ids].some(found => found.startsWith(id)),
        id,
      ).toBe(true)
    }
  })

  it.each([0])('no field accepts 1e308 or 2e16 (a new operation cannot skip the bound)', () => {
    const unbounded = fields.filter(([, schema]) => {
      const max = upper(schema)
      const min = lower(schema)
      return (
        max === undefined ||
        max > CANVAS_COORDINATE_LIMIT ||
        min === undefined ||
        min < -CANVAS_COORDINATE_LIMIT
      )
    })
    expect(unbounded.map(([path]) => path)).toEqual([])
  })

  it('no geometry field is untyped (unknown/any lets any number through unseen)', () => {
    const untypedFields = CONTROL_SURFACE_OPERATIONS.flatMap(operation =>
      operation.contract === 'schema'
        ? untypedGeometry(
            z.toJSONSchema(operation.input, { io: 'input', unrepresentable: 'any' }) as JsonSchema,
            operation.id,
            [],
          )
        : [],
    )
    expect(untypedFields).toEqual([])
  })

  it('sizes and amounts stay within the size limit', () => {
    const tooLarge = fields.filter(
      ([path, schema]) =>
        !/\.(x|y|dx|dy)$/.test(path) && (upper(schema) ?? Infinity) > CANVAS_SIZE_LIMIT,
    )
    expect(tooLarge.map(([path]) => path)).toEqual([])
  })
})

describe('the Worker refuses out-of-domain geometry before any planner runs (security H1)', () => {
  it.each([
    ['space.update', { spaceId: 'kid', grow: 1e308, dryRun: true }, 'grow'],
    ['space.update', { spaceId: 'kid', frame: { x: 2e16 } }, 'frame.x'],
    // Review 9, finding 1: the exact input that was still persisted.
    ['note.create', { spaceId: 'kid', x: 2e16, width: 1e300 }, 'x'],
  ])('%s %j is common.invalid_input naming the field and the limit', async (id, payload, field) => {
    const control = createControlSurface()
    const unreachable = async (): Promise<never> => {
      throw new Error('the store must not be reached')
    }
    registerSpaceHandlers(control, unreachable)
    registerSyncHandlers(control, unreachable, approveNoRoots)
    const result = await control.invoke({ now: () => new Date() }, { kind: 'command', id, payload })
    expect(result).toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
    const message = JSON.stringify(result)
    expect(message).toContain(`${field}:`)
    expect(message).toMatch(/<=1000000|<=10000000|>=-1000000/)
  })
})

describe('note.create still takes what current callers send (review 9, finding 1)', () => {
  const operation = CONTROL_SURFACE_OPERATIONS.find(item => item.id === 'note.create')!
  it.each([
    { spaceId: 's' },
    { spaceId: 's', x: null, y: null, width: null, height: null },
    { spaceId: 's', x: 120.5, y: -40, width: 300, height: 200 },
    { spaceId: 's', x: 'left', width: true },
  ])('accepts %j', payload => {
    expect(operation.contract === 'schema' && operation.input.safeParse(payload).success).toBe(true)
  })
})

describe('note.create refuses a frame outside the canvas domain', () => {
  const operation = CONTROL_SURFACE_OPERATIONS.find(item => item.id === 'note.create')!
  it.each([
    // Each field in range, but the right edge is 1.1e7 and the height < 0.
    [{ spaceId: 's', x: 1e7, y: -1e7, width: 1e6, height: -1e6 }],
    // The default width (360) carries the right edge past the limit.
    [{ spaceId: 's', x: 1e7 }],
    [{ spaceId: 's', x: -1e7, y: 9_999_900, height: 200 }],
    [{ spaceId: 's', width: 0 }],
    [{ spaceId: 's', height: -1 }],
  ])('%j is common.invalid_input and the store is never reached', async payload => {
    const control = createControlSurface()
    registerSyncHandlers(
      control,
      async (): Promise<never> => {
        throw new Error('the store must not be reached')
      },
      approveNoRoots,
    )
    const result = await control.invoke(
      { now: () => new Date() },
      { kind: 'command', id: 'note.create', payload },
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
    expect(operation.contract === 'schema' && operation.input.safeParse(payload).success).toBe(
      false,
    )
  })

  it.each([
    { spaceId: 's', x: 1e7 - 360, y: 1e7 - 260 },
    { spaceId: 's', x: -1e7, y: -1e7, width: 1e6, height: 1e6 },
    { spaceId: 's', x: 'left', width: 'wide', height: null },
  ])('still accepts %j', payload => {
    expect(operation.contract === 'schema' && operation.input.safeParse(payload).success).toBe(true)
  })
})
