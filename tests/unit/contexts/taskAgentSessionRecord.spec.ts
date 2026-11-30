// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  createTaskAgentSessionRecord,
  type TaskAgentSessionRecordTarget,
} from '../../../src/contexts/workspace/domain/taskAgentSessionRecord'

const target = (
  overrides: Partial<TaskAgentSessionRecordTarget> = {},
): TaskAgentSessionRecordTarget => ({
  kind: 'agent',
  status: 'running',
  startedAt: '2026-09-04T00:00:00.000Z',
  endedAt: null,
  exitCode: 9,
  agent: {
    provider: 'codex',
    prompt: 'Fix it',
    model: 'gpt-5',
    effectiveModel: 'gpt-5-codex',
    executionDirectory: '/repo/wt',
    taskId: 'task',
    resumeSessionId: 'resume-1',
    resumeSessionIdVerified: true,
  },
  ...overrides,
})
const NOW = '2026-09-04T01:00:00.000Z'

/** Literal expectations: the renderer util delegates here, so parity with it proves nothing. */
describe('task agent-session record', () => {
  it.each(['running', 'standby', 'restoring'])(
    'records a %s window as stopped, now, without an exit code',
    status => {
      expect(createTaskAgentSessionRecord(target({ status }), NOW, () => 'id-1')).toEqual({
        id: 'id-1',
        provider: 'codex',
        resumeSessionId: 'resume-1',
        resumeSessionIdVerified: true,
        prompt: 'Fix it',
        model: 'gpt-5',
        effectiveModel: 'gpt-5-codex',
        boundDirectory: '/repo/wt',
        lastDirectory: '/repo/wt',
        createdAt: '2026-09-04T00:00:00.000Z',
        lastRunAt: '2026-09-04T00:00:00.000Z',
        endedAt: NOW,
        exitCode: null,
        status: 'stopped',
      })
    },
  )

  it.each([
    ['failed', 2],
    ['exited', 0],
    ['stopped', null],
  ] as const)(
    'keeps the %s status, end time and exit code of a window that ended',
    (status, exitCode) => {
      expect(
        createTaskAgentSessionRecord(
          target({ status, exitCode, endedAt: '2026-09-04T00:30:00.000Z' }),
          NOW,
          () => 'id-2',
        ),
      ).toMatchObject({ status, exitCode, endedAt: '2026-09-04T00:30:00.000Z' })
    },
  )

  it('answers null for anything but a linked agent window', () => {
    expect(createTaskAgentSessionRecord(target({ kind: 'terminal' }), NOW, () => 'x')).toBeNull()
    expect(createTaskAgentSessionRecord(target({ agent: null }), NOW, () => 'x')).toBeNull()
    expect(
      createTaskAgentSessionRecord(
        target({ agent: { ...target().agent!, taskId: null } }),
        NOW,
        () => 'x',
      ),
    ).toBeNull()
  })

  it('drops an unverified resume binding', () => {
    expect(
      createTaskAgentSessionRecord(
        target({ agent: { ...target().agent!, resumeSessionIdVerified: false } }),
        NOW,
        () => 'x',
      ),
    ).toMatchObject({ resumeSessionId: null, resumeSessionIdVerified: false })
  })
})
