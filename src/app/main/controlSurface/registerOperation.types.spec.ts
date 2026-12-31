import { describe, expect, expectTypeOf, it } from 'vitest'
import * as z from 'zod'
import { defineOperation } from '../../../shared/contracts/controlSurface/operations/defineOperation'
import { createControlSurface } from './controlSurface'
import { registerOperation, type HoldsRawBytes } from './registerOperation'

// #999: JSON.stringify writes raw bytes as one key per byte. `pnpm check` compiles this file: each
// directive fails the check (unused directive) the day such a result is accepted again.
const operation = <const Id extends string>(id: Id) =>
  defineOperation({
    id,
    kind: 'query',
    scope: 'read',
    availability: 'always',
    summary: 'Test',
    errors: [],
    input: z.object({ name: z.string() }),
  })

describe('raw bytes in an operation result', () => {
  it('are refused for an operation that no transport encodes', () => {
    const surface = createControlSurface()
    const bytes = new Uint8Array(1)

    registerOperation(
      surface,
      operation('test.top'),
      // @ts-expect-error -- raw bytes in the result of an operation that is not listed (#999)
      { defaultErrorCode: 'common.unexpected', handle: async () => ({ bytes }) },
    )
    registerOperation(
      surface,
      operation('test.nested'),
      // @ts-expect-error -- the same, inside a list and next to other fields (#999)
      { defaultErrorCode: 'common.unexpected', handle: () => ({ rows: [{ name: 'a', bytes }] }) },
    )
    registerOperation(
      surface,
      operation('filesystem.readFileBytesInMount'),
      // @ts-expect-error -- a listed operation, but the encoder reads `bytes` only (#999)
      { defaultErrorCode: 'common.unexpected', handle: async () => ({ content: bytes }) },
    )
    registerOperation(surface, operation('filesystem.readFileBytes'), {
      defaultErrorCode: 'common.unexpected',
      handle: async () => ({ bytes }),
    })
    registerOperation(surface, operation('test.plain'), {
      defaultErrorCode: 'common.unexpected',
      handle: async () => ({ rows: [{ name: 'a', size: 1 as number | null }] }),
    })

    expect(surface.hasOperation('test.plain')).toBe(true)
  })

  it('are found at any depth and in every form', () => {
    type Tree = { name: string; children: Tree[] }

    expectTypeOf<HoldsRawBytes<{ a?: { b: Buffer | null } }>>().toEqualTypeOf<boolean>()
    expectTypeOf<HoldsRawBytes<Uint8Array>>().toEqualTypeOf<true>()
    expectTypeOf<HoldsRawBytes<ArrayBuffer>>().toEqualTypeOf<true>()
    expectTypeOf<HoldsRawBytes<Tree>>().toEqualTypeOf<false>()
    expectTypeOf<HoldsRawBytes<void>>().toEqualTypeOf<false>()
  })

  it('cannot be an input: a contract with them has no JSON Schema', () => {
    const contract = z.object({ bytes: z.instanceof(Uint8Array) })

    expect(() => z.toJSONSchema(contract, { io: 'input', unrepresentable: 'throw' })).toThrow()
  })
})

it('lets no operation call its own failure invalid input', () => {
  const surface = createControlSurface()

  registerOperation(surface, operation('test.failure'), {
    // @ts-expect-error -- exit 2 of the CLI and "nothing was changed" are for refused input only
    defaultErrorCode: 'common.invalid_input',
    handle: async () => ({ name: 'a' }),
  })

  expect(surface.hasOperation('test.failure')).toBe(true)
})
