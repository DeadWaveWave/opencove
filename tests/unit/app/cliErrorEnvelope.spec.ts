// @vitest-environment node
import { expect, it } from 'vitest'
import { CliError, errorEnvelope, printError } from '../../../src/app/cli/core/errors'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

it.each([
  ['context.unreachable', false],
  ['transport.timeout', false],
  ['agent.wait_timeout', false],
  ['agent.prompt_stalled', false],
  ['agent.prompt_timeout', false],
  ['agent.busy', false],
  ['common.invalid_input', false],
  ['common.forbidden', false],
  ['cli.ambiguous', false],
  ['node.not_found', false],
  ['new.error', false],
])('classifies %s conservatively', (code, retryable) => {
  const f = identityFixture(false)
  printError(f.io, new CliError(code, 1, 'Failed'), true)
  expect(f.error().retryable).toBe(retryable)
})
it.each([
  { deliveryOutcome: 'unknown' },
  { pasteDispatchAttempted: true },
  { submitDispatchAttempted: true },
])('never retries allowed conditions after possible input: %j', flags => {
  const f = identityFixture(false)
  printError(
    f.io,
    new CliError('context.unreachable', 3, 'Unknown', undefined, {
      reason: 'connection_refused',
      ...flags,
    }),
    true,
  )
  expect(f.error().retryable).toBe(false)
})
it('prints ambiguity candidates once, at the top level, and renders them on TTY', async () => {
  for (const tty of [false, true]) {
    const f = identityFixture(false)
    let stderr = ''
    f.io.stderr = {
      isTTY: tty,
      write: text => {
        stderr += text
      },
    }
    f.values['node.list'] = { nodes: [node, { ...node, id: 'other-node' }] }
    expect(await run(['node', 'get', '--node', 'Shell'], f.io)).toBe(6)
    if (tty) {
      expect(stderr).toContain(node.id)
      expect(stderr).toContain('other-node')
    } else {
      const { error } = JSON.parse(stderr)
      expect(error.details).toBeUndefined()
      expect(error.candidates).toHaveLength(2)
      expect(error.retryable).toBe(false)
    }
  }
})
it('exposes suggested targets on not-found errors', async () => {
  const f = identityFixture(false)
  expect(await run(['node', 'get', '--node', 'Shel'], f.io)).toBe(1)
  expect(f.error().candidates).toContainEqual(
    expect.objectContaining({ id: node.id, title: 'Shell' }),
  )
})
it.each([['ping'], ['node', 'create', 'note', '--space', 'space-123456']].map(args => ({ args })))(
  'only marks unreachable reads as retryable after dispatch: %j',
  async ({ args }) => {
    const f = identityFixture(false)
    const original = f.io.fetch!
    f.io.fetch = async (url, init) => {
      const { id } = JSON.parse(String(init?.body))
      if (id === 'system.ping' || id === 'node.create') {
        throw new TypeError('Disconnected', { cause: { code: 'ECONNREFUSED' } })
      }
      return original(url, init)
    }
    expect(await run(args, f.io)).toBe(3)
    expect(f.error().retryable).toBe(args[0] === 'ping')
  },
)

it.each(['space', 'profile'])(
  'exposes normalized %s ambiguity candidates once, at the top level',
  kind => {
    const f = identityFixture(false)
    const details =
      kind === 'space'
        ? { candidates: [{ spaceId: 's', spaceName: 'Main', projectId: 'p' }] }
        : [{ userData: '/profile', port: 1234 }]
    printError(f.io, new CliError(kind + '.ambiguous', 6, 'Ambiguous', undefined, details), true)
    expect(f.error().details).toBeUndefined()
    expect(f.error().candidates[0]).toMatchObject({
      kind: kind === 'space' ? 'space' : 'profile',
      id: kind === 'space' ? 's' : '/profile',
    })
  },
)

it('keeps a dispatched generic API mutation non-retryable', async () => {
  const f = identityFixture(false)
  f.io.fetch = async () =>
    new Response(
      JSON.stringify({
        ok: false,
        error: { code: 'worker.unavailable', details: { reason: 'connection_refused' } },
      }),
    )
  expect(await run(['api', 'call', 'session.kill', '--input', '{"sessionId":"s"}'], f.io)).toBe(1)
  expect(f.error().retryable).toBe(false)
})

it.each([
  ['context.unreachable', 'connection_refused'],
  ['worker.unavailable', 'connection_refused'],
  ['transport.timeout', 'read_timeout'],
  ['agent.wait_timeout', 'wait_timeout'],
  ['terminal.wait_timeout', 'wait_timeout'],
])('admits only an explicit transient reason for %s: %s', (code, reason) => {
  const f = identityFixture(false)
  printError(f.io, new CliError(code, 1, 'Arbitrary wording', undefined, { reason }), true)
  expect(f.error().retryable).toBe(true)
})
it.each([
  'context.unreachable',
  'transport.timeout',
  'agent.wait_timeout',
  'worker.unavailable',
  'terminal.runtime_not_ready',
])('denies unclassified and unknown reasons for %s', code => {
  for (const reason of [
    undefined,
    'offline',
    'unknown_reason',
    'worker_not_found',
    'endpoint_not_found',
  ]) {
    const f = identityFixture(false)
    printError(
      f.io,
      new CliError(code, 1, 'Temporarily unavailable; retry', undefined, { reason }),
      true,
    )
    expect(f.error().retryable).toBe(false)
  }
})
it.each([
  ['new.error', 'connection_refused'],
  ['worker.unavailable', 'read_timeout'],
  ['transport.timeout', 'connection_refused'],
  ['agent.prompt_stalled', 'connection_refused'],
  ['context.unreachable', 'wait_timeout'],
])('rejects reasons from a different error condition: %s / %s', (code, reason) => {
  const f = identityFixture(false)
  printError(f.io, new CliError(code, 1, 'Retry', undefined, { reason }), true)
  expect(f.error().retryable).toBe(false)
})
it('carries exactly one retryable, at the top level, whatever the Worker put in details', () => {
  const error = new CliError('agent.not_running', 1, 'No running agent', undefined, {
    reason: 'not_running',
    retryable: true,
  })
  expect(error.details).toEqual({ reason: 'not_running' })
  error.details = { reason: 'later', retryable: true }
  expect(error.details).toEqual({ reason: 'later' })
  const f = identityFixture(false)
  printError(f.io, error, true)
  expect(f.error()).toEqual({
    code: 'agent.not_running',
    retryable: true,
    message: 'No running agent',
    details: { reason: 'later' },
  })
})
it('reports agent.not_running from a plain terminal with one retryable', async () => {
  const f = identityFixture(false)
  f.io.fetch = async () =>
    new Response(
      JSON.stringify({
        ok: false,
        error: {
          code: 'agent.not_running',
          details: {
            reason: 'not_running',
            pasteDispatchAttempted: false,
            submitDispatchAttempted: false,
            retryable: true,
          },
        },
      }),
    )
  expect(await run(['agent', 'prompt', '--node', node.id, '--text', 'hello'], f.io)).toBe(1)
  // Nothing was pasted or submitted: the Worker's "safe to send again" reaches the caller.
  expect(f.error().retryable).toBe(true)
  expect(f.error().details).not.toHaveProperty('retryable')
})
it('names the list command as next for a missing target', async () => {
  const f = identityFixture(false)
  f.io.fetch = async () =>
    new Response(JSON.stringify({ ok: false, error: { code: 'node.not_found' } }))
  expect(await run(['api', 'call', 'node.get', '--input', '{"nodeId":"node-404"}'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    message: 'Node "node-404" was not found',
    next: ['opencove node list'],
  })
})

it('says each thing once: lifts details.next and drops repeated or empty details', () => {
  const error = new CliError(
    'layout.would_overlap',
    1,
    'The move would overlap Space "Review". Nothing was changed.',
    'Nothing was changed.',
    {
      message: 'The move would overlap Space "Review". Nothing was changed.',
      hint: 'Nothing was changed.',
      next: [
        'opencove node move --node node-123 --to Review',
        'opencove node move --node node-123',
      ],
    },
    undefined,
    ['opencove node move --node node-123 --to Review'],
  )
  expect(errorEnvelope(error)).toEqual({
    code: 'layout.would_overlap',
    retryable: false,
    message: 'The move would overlap Space "Review". Nothing was changed.',
    hint: undefined,
    next: ['opencove node move --node node-123 --to Review', 'opencove node move --node node-123'],
    details: undefined,
  })
  const single = new CliError('x.failed', 1, 'Failed.', 'Try again later.', {
    next: 'opencove ping',
  })
  expect(JSON.parse(JSON.stringify(errorEnvelope(single)))).toEqual({
    code: 'x.failed',
    retryable: false,
    message: 'Failed.',
    hint: 'Try again later.',
    next: ['opencove ping'],
  })
})
