// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { presentAgentTurnError } from '../../../src/app/cli/core/agentTurnError'
import { CliError, printError } from '../../../src/app/cli/core/errors'
import { identityFixture } from './cliIdentity.helpers'

it.skipIf(process.platform === 'win32').each(['t1', `turn O'Brian "two words"`])(
  'round-trips displayed recovery commands for %s',
  turnId => {
    const error = presentAgentTurnError(
      new CliError('agent.final_message_unavailable', 1, 'Unavailable', undefined, {
        reason: 'turn_not_ended',
      }),
      { nodeId: 'node-123456', sessionId: 's', turnId },
    )
    const io = identityFixture().io
    let displayed = ''
    io.stderr = {
      isTTY: true,
      write: text => {
        displayed += text
      },
    }
    printError(io, error, false)
    // On a terminal a hint's further lines sit under `hint:`, deeper than the CLI's own lines.
    const commands = displayed.split('\n').filter(line => line.startsWith('      opencove '))
    expect(commands).toHaveLength(1)
    const argv = execFileSync('sh', ['-c', `set -- ${commands[0].trim()}\nprintf '%s\\0' "$@"`])
      .toString()
      .split('\0')
      .slice(0, -1)
    expect(argv).toEqual(['opencove', 'agent', 'wait', '--node', 'node-123456', '--turn', turnId])
  },
)

it
  .skipIf(process.platform === 'win32')
  .each([
    'turn_not_found',
    'provider_sent_no_message',
    'no_ended_turn',
    'remote_history_unavailable',
  ])('puts every recovery command on a literal argv-only line for %s', reason => {
  const nodeId = `node O'Brian`,
    sessionId = 'session "two words"'
  const hint = presentAgentTurnError(
    new CliError('agent.final_message_unavailable', 1, 'Unavailable', undefined, { reason }),
    { nodeId, sessionId, turnId: 't1' },
  ).hint!
  const commands = hint.split('\n').filter(line => line.startsWith('  opencove '))
  const actual = commands.map(command =>
    execFileSync('sh', ['-c', `set -- ${command.trim()}\nprintf '%s\\0' "$@"`])
      .toString()
      .split('\0')
      .slice(0, -1),
  )
  const get = ['opencove', 'agent', 'get', '--node', nodeId]
  const screen = ['opencove', 'agent', 'read', '--node', nodeId, '--screen']
  const final = ['opencove', 'session', 'final', '--session', sessionId]
  // Unqualified read (no --turn) returns the labelled transcript reply of a remote agent (R3).
  const latest = ['opencove', 'agent', 'read', '--node', nodeId]
  expect(actual).toEqual(
    reason === 'turn_not_found'
      ? [get]
      : reason === 'provider_sent_no_message'
        ? [screen, final]
        : reason === 'remote_history_unavailable'
          ? [latest, get, screen, final]
          : [get, screen, final],
  )
})

it('says a remote turn cannot be read here without sending the reader to another Worker', () => {
  const error = presentAgentTurnError(
    new CliError('agent.final_message_unavailable', 1, 'Unavailable', undefined, {
      reason: 'remote_history_unavailable',
    }),
    { nodeId: 'node-123456', sessionId: 'session-1', turnId: 't1' },
  )
  expect(error.message).toContain(
    'cannot be read here: OpenCove keeps no turn history for agents that run on another Worker.',
  )
  expect(error.hint).toContain(
    "Agent collaboration supports agents on this Worker only. agent wait --turn can still confirm that the latest turn ended. Read the agent's latest reply without --turn; agent read labels it as a transcript reply:",
  )
  expect(error.hint).toContain('  opencove agent read --node node-123456\n')
  expect(error.hint).not.toMatch(/agent read --node node-123456 --turn/)
  expect(`${error.message}\n${error.hint}`).not.toMatch(/older turns|Worker that runs them/i)
  expect(error.code).toBe('agent.final_message_unavailable')
  expect(error.exitCode).toBe(1)
})

it('explains an unknown turn of a closed window without pointing at agent get', () => {
  const error = presentAgentTurnError(
    new CliError('agent.final_message_unavailable', 1, 'Unavailable', undefined, {
      reason: 'turn_not_found',
      nodeClosed: true,
    }),
    { nodeId: 'node-123456', turnId: 't1' },
  )
  expect(error.message).toBe(
    'Turn t1 is not among the replies OpenCove kept for this closed window.',
  )
  expect(error.hint).toContain('opencove agent read --node node-123456')
  expect(error.hint).not.toContain('agent get')
  expect(error.details).toMatchObject({ reason: 'turn_not_found', nodeClosed: true })
})
