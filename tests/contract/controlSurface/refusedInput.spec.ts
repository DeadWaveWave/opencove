// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import {
  codeFrom,
  defineOperation,
  type SchemaOperation,
} from '../../../src/shared/contracts/controlSurface/operations/defineOperation'
import type { AppErrorCode, AppErrorDescriptor } from '../../../src/shared/contracts/dto'
import { createAppError } from '../../../src/shared/errors/appError'

/*
 * `normalize` runs before the operation starts, so what it refuses is refused input, as what the
 * schema refuses is. A caller sees that in the code or in `details.issues`.
 */

afterEach(() => vi.restoreAllMocks())

const input = z.object({ name: z.string() })

async function refused(
  thrown: unknown,
  invalidInputCode?: SchemaOperation<string, 'command', typeof input, unknown>['invalidInputCode'],
) {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  const handle = vi.fn()
  const surface = createControlSurface()
  registerOperation(
    surface,
    defineOperation({
      id: 'test.write',
      kind: 'command',
      scope: 'interact',
      availability: 'always',
      summary: 'Refuses',
      input,
      normalize: () => {
        throw thrown
      },
      errors: [],
      ...(invalidInputCode ? { invalidInputCode } : {}),
    }),
    { handle, defaultErrorCode: 'terminal.kill_failed' },
  )
  const result = await surface.invoke({ now: () => new Date() } as ControlSurfaceContext, {
    kind: 'command',
    id: 'test.write',
    payload: { name: 'a' },
  })
  expect(handle).not.toHaveBeenCalled()
  return {
    error: (result as { error: AppErrorDescriptor }).error,
    logged: stderr.mock.calls.map(([line]) => String(line)),
  }
}

const issues = [{ path: [], code: 'custom', message: 'Too long.' }]

it.each<[string, Parameters<typeof refused>[1], AppErrorCode]>([
  ['none', undefined, 'common.invalid_input'],
  ['one', 'worker.unavailable', 'worker.unavailable'],
  [
    'one from the request',
    codeFrom(() => {
      throw new Error('Too long.')
    }, 'common.unavailable'),
    'common.unavailable',
  ],
])('is refused input for a plain error, code declared: %s', async (_name, declared, code) => {
  const { error, logged } = await refused(new Error('Too long.'), declared)

  expect(error).toEqual({ code, debugMessage: 'Too long.', details: { issues } })
  expect(logged).toEqual([])
})

it('keeps the code and the params of a refusal whose code does not name the input', async () => {
  const params = { reason: 'Too long.' }
  const thrown = createAppError('plugin.operation_failed', { params, debugMessage: 'Too long.' })

  expect((await refused(thrown)).error).toEqual({
    code: 'plugin.operation_failed',
    params,
    debugMessage: 'Too long.',
    details: { issues },
  })
})

it.each([
  createAppError('common.invalid_input', { debugMessage: 'Missing name.' }),
  createAppError('common.invalid_input', { details: { reason: 'including_self_required' } }),
  createAppError('common.forbidden', { details: { reason: 'not_current_holder' } }),
])('leaves a refusal alone that says why: %#', async thrown => {
  expect((await refused(thrown)).error).toEqual(thrown.toDescriptor())
})

it('does not blame the input for a fault in the check itself', async () => {
  const { error, logged } = await refused(new TypeError('x is not a function'))

  expect(error).toEqual({
    code: 'terminal.kill_failed',
    debugMessage: 'TypeError: x is not a function',
  })
  expect(logged).toHaveLength(1)
})
