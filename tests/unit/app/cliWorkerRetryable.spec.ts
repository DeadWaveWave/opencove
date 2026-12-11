// @vitest-environment node
import { expect, it } from 'vitest'
import { CliError, errorEnvelope } from '../../../src/app/cli/core/errors'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

const prompt = (paste: boolean, submit: boolean, reason: string) => ({
  reason,
  pasteDispatchAttempted: paste,
  submitDispatchAttempted: submit,
  // PromptDeliveryService: retryable when nothing was pasted and history is not saturated.
  retryable: !paste && reason !== 'history_saturated',
})

/** Every Worker error that sets details.retryable, with the flag the Worker sends. */
it.each([
  ['agent.not_running', prompt(false, false, 'not_running'), true],
  ['agent.not_running', prompt(false, false, 'shutdown'), true],
  ['agent.busy', prompt(false, false, 'expected_turn_mismatch'), true],
  ['agent.busy', prompt(false, false, 'history_saturated'), false],
  ['agent.blocked', prompt(false, false, 'waiting'), true],
  ['agent.prompt_interrupted', prompt(true, false, 'interrupted'), false],
  ['agent.prompt_stalled', prompt(true, true, 'receipt_deadline'), false],
  ['agent.prompt_timeout', prompt(false, false, 'deadline'), true],
  ['agent.spawn_depth_limit', { reason: 'depth_limit', retryable: false }, false],
  ['agent.spawn_concurrency_limit', { reason: 'concurrency_limit', retryable: false }, false],
  ['common.unavailable', { reason: 'spawn_accounting_unavailable', retryable: false }, false],
  ['common.forbidden', { reason: 'operation_denied', retryable: false }, false],
] as const)('%s keeps the Worker retryable signal (%j)', async (code, details, expected) => {
  const f = identityFixture(false)
  f.io.fetch = async () => new Response(JSON.stringify({ ok: false, error: { code, details } }))
  // agent prompt is a mutation: the CLI alone would never call it safe to repeat.
  await run(['agent', 'prompt', '--node', node.id, '--text', 'hello'], f.io)
  expect(f.error().retryable).toBe(expected)
  expect(f.error().details ?? {}).not.toHaveProperty('retryable')
})

it('keeps the Worker signal through a rewrap of the same details', () => {
  const original = new CliError('agent.busy', 1, 'Busy', undefined, {
    reason: 'expected_turn_mismatch',
    retryable: true,
  })
  const rewrapped = new CliError('agent.busy', 1, 'Still busy', undefined, original.details)
  expect(errorEnvelope(rewrapped, false).retryable).toBe(true)
  expect(JSON.parse(JSON.stringify(errorEnvelope(rewrapped))).details).toEqual({
    reason: 'expected_turn_mismatch',
  })
})
