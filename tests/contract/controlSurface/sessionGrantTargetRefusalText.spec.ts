// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GRANT_TARGET_REFUSAL_REASONS,
  GRANT_TARGET_REFUSALS,
  grantTargetRefusal,
  type GrantTargetRefusalKind,
} from '../../../src/shared/errors/grantTargetRefusal'
import { authorizationError } from '../../../src/app/cli/core/authorizationError'
import { assertMutationProject } from '../../../src/contexts/workspace/application/nodeControl/nodeMutationCommit'

/** Which operation raises each refusal (every refusal a handler makes about whose target it is). */
const RAISED_BY: Record<GrantTargetRefusalKind, string[]> = {
  end_session: ['session.stopNode', 'session.kill', 'node.delete', 'space.archive'],
  end_session_not_started: ['session.stopNode', 'session.kill', 'node.delete', 'space.archive'],
  restart_agent: ['agent.reload'],
  restart_agent_not_started: ['agent.reload'],
  type_terminal: ['terminal.send'],
  type_terminal_not_started: ['terminal.send'],
  other_project: ['node.update', 'task.claim', 'note.append'],
  other_project_not_agent: ['node.update', 'node.convert', 'task.claim', 'note.append'],
  claim_for_other_agent: ['task.claim'],
  release_other_holder: ['task.release'],
  claim_for_other_agent_not_started: ['task.claim'],
  release_other_holder_not_started: ['task.release'],
  finish_other_holder: ['node.update'],
  finish_other_holder_not_started: ['node.update'],
}

const cases = (Object.keys(GRANT_TARGET_REFUSALS) as GrantTargetRefusalKind[]).flatMap(kind =>
  RAISED_BY[kind].map(operationId => [kind, operationId] as const),
)

it('walks every refusal kind', () => {
  expect(Object.keys(RAISED_BY).sort()).toEqual(Object.keys(GRANT_TARGET_REFUSALS).sort())
})

describe.each(cases)('%s raised by %s', (kind, operationId) => {
  const error = grantTargetRefusal(kind, operationId).toDescriptor()
  const details = error.details as Record<string, unknown>
  const message = String(details.message)

  it('is common.forbidden with a reason from the closed set', () => {
    expect(error.code).toBe('common.forbidden')
    expect(GRANT_TARGET_REFUSAL_REASONS).toContain(details.reason)
    expect(details.operationId).toBe(operationId)
  })

  it('names the operation, says whose it is and who can do it, and ends "Nothing was changed."', () => {
    expect(message.startsWith(`${operationId} `)).toBe(true)
    expect(message).toMatch(
      /neither you nor an agent you started|another project|this terminal did not start/,
    )
    expect(message).toMatch(/a person can|the user can|only the user|Operator agent control level/i)
    expect(message).toMatch(/\. Nothing was changed\.$/)
    expect(message).not.toMatch(/\btoken\b|bearer|(wider|another|different|new) credential/i)
  })

  it('offers the Operator level only to a caller it can reach (one that hosts an agent)', () => {
    if (kind.endsWith('_not_started') || kind.endsWith('_not_agent')) {
      expect(message).not.toMatch(/Operator|Settings/)
    }
  })

  it('is not retryable: whose target it is does not change by trying again', () => {
    expect(details.retryable).toBe(false)
  })

  it('never offers another action as if it were equivalent', () => {
    const hint = typeof details.hint === 'string' ? details.hint : ''
    expect(hint).not.toMatch(/opencove |instead|then send|start your own/i)
    expect(details).not.toHaveProperty('next')
  })

  it('reaches the CLI as written (exit 4, the same message and hint, no next)', () => {
    const cli = authorizationError(200, error)
    expect(cli?.exitCode).toBe(4)
    expect(cli?.message).toBe(message)
    expect(cli?.hint).toBe(typeof details.hint === 'string' ? details.hint : undefined)
    expect(cli?.next ?? []).toEqual([])
  })
})

/** Handlers that refuse by target never build a forbidden error by hand. */
const HANDLER_FILES = [
  'src/app/main/controlSurface/grantTargetGuard.ts',
  'src/app/main/controlSurface/handlers/terminalHandlers.ts',
  'src/app/main/controlSurface/handlers/agentReloadHandlers.ts',
  'src/app/main/controlSurface/http/sessionGrantTaskPolicy.ts',
  'src/contexts/workspace/application/nodeControl/nodeTaskMutations.ts',
  'src/contexts/workspace/application/nodeControl/nodeTaskHolder.ts',
  'src/contexts/workspace/application/nodeControl/nodeMutationCommit.ts',
  'src/contexts/workspace/application/nodeControl/nodeControlDelete.ts',
  'src/contexts/workspace/application/nodeControl/spaceArchive.ts',
]

it.each(HANDLER_FILES)('%s refuses by target only through grantTargetRefusal', file => {
  const source = readFileSync(resolve(__dirname, '../../..', file), 'utf8')
  expect(source).not.toMatch(/createAppError\(\s*'common\.forbidden'/)
})

describe('project refusals inside use cases choose the wording from the same fact', () => {
  const refusal = (hostsAgent: boolean | undefined) => {
    try {
      assertMutationProject(
        'other',
        { projectId: 'own', nodeId: 'n', ...(hostsAgent === undefined ? {} : { hostsAgent }) },
        'note.append',
      )
    } catch (error) {
      return String((error as { details?: { message?: string } }).details?.message)
    }
    throw new Error('not refused')
  }

  it('offers the Operator level only to a caller known to host an agent', () => {
    expect(refusal(true)).toContain('Operator agent control level')
  })

  it.each([false, undefined])(
    'says what a person can do to a caller that hosts no agent, or in doubt (%s)',
    hostsAgent => {
      expect(refusal(hostsAgent)).toBe(
        GRANT_TARGET_REFUSALS.other_project_not_agent.message('note.append'),
      )
    },
  )
})
