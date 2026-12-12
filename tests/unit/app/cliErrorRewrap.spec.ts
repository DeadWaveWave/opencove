// @vitest-environment node
import { expect, it } from 'vitest'
import { CliError, errorEnvelope, withMessage } from '../../../src/app/cli/core/errors'

const original = () =>
  new CliError(
    'node.not_found',
    1,
    'Node "node-404" was not found',
    'Check the selector.',
    { reason: 'not_found', retryable: true },
    'lookup failed in node.get',
    ['opencove node list'],
  )

it('keeps code, exit code, details, debugMessage and next when only the wording changes', () => {
  const rewrapped = withMessage(original(), 'No node matches "node-404". Nothing was changed.')
  expect(rewrapped).toBeInstanceOf(CliError)
  expect(errorEnvelope(rewrapped)).toEqual({
    code: 'node.not_found',
    retryable: true,
    message: 'No node matches "node-404". Nothing was changed.',
    hint: undefined,
    next: ['opencove node list'],
    details: { reason: 'not_found' },
    debugMessage: 'lookup failed in node.get',
  })
  expect(rewrapped.exitCode).toBe(1)
})

it('takes the caller hint and next when given', () => {
  const rewrapped = withMessage(original(), 'Changed.', 'Prose only.', ['opencove space list'])
  expect(rewrapped.hint).toBe('Prose only.')
  expect(rewrapped.next).toEqual(['opencove space list'])
})
