// @vitest-environment node
import { expect, it } from 'vitest'
import { toCanvasNodeDetail } from '../../../src/contexts/workspace/application/nodeControl/nodeDtos'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { concurrentNote } from './nodeControlNear.helpers'

const record = {
  id: 'session-record-1',
  provider: 'codex',
  resumeSessionId: 'provider-session-1',
  resumeSessionIdVerified: true,
  prompt: 'Private instructions that must not be returned',
  model: 'gpt-5',
  effectiveModel: 'gpt-5-codex',
  boundDirectory: '/repo',
  lastDirectory: '/repo/app',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastRunAt: '2026-01-01T00:10:00.000Z',
  endedAt: '2026-01-01T00:20:00.000Z',
  exitCode: 0,
  status: 'stopped',
}

function taskDetail(task: Record<string, unknown>) {
  const node = { ...concurrentNote('task-1'), kind: 'task', title: 'Review', task }
  return toCanvasNodeDetail({
    node,
    workspace: { id: 'project', nodes: [node], spaces: [] } as unknown as NodeControlWorkspace,
  })
}

it('shows a task its recorded agent sessions without their prompts', () => {
  const detail = taskDetail({ requirement: 'Review', status: 'todo', agentSessions: [record] })
  expect(detail.data).toMatchObject({
    kind: 'task',
    agentSessions: [
      {
        id: 'session-record-1',
        provider: 'codex',
        sessionId: 'provider-session-1',
        model: 'gpt-5-codex',
        directory: '/repo/app',
        startedAt: '2026-01-01T00:00:00.000Z',
        lastRunAt: '2026-01-01T00:10:00.000Z',
        endedAt: '2026-01-01T00:20:00.000Z',
        exitCode: 0,
        status: 'stopped',
      },
    ],
  })
  expect(JSON.stringify(detail)).not.toContain('Private instructions')
})

it('returns an empty history for a task without records and drops malformed records', () => {
  expect(taskDetail({ requirement: 'Review' }).data).toMatchObject({ agentSessions: [] })
  expect(
    taskDetail({ requirement: 'Review', agentSessions: [{ id: 'x' }, null, 'bad'] }).data,
  ).toMatchObject({ agentSessions: [] })
})
