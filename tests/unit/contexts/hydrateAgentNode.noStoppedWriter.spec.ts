// @vitest-environment happy-dom
import type { Node } from '@xyflow/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { hydrateAgentNode } from '../../../src/contexts/agent/presentation/renderer/hydrateAgentNode'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'

const spawn = vi.fn()

function activeAgentWithoutBinding(): Node<TerminalNodeData> {
  return {
    id: 'agent',
    type: 'terminalNode',
    position: { x: 0, y: 0 },
    data: {
      sessionId: '',
      title: 'Agent',
      width: 520,
      height: 360,
      kind: 'agent',
      status: 'running',
      startedAt: '2026-05-01T00:00:00.000Z',
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      agent: {
        provider: 'codex',
        prompt: 'Keep working',
        model: null,
        effectiveModel: null,
        launchMode: 'new',
        resumeSessionId: null,
        resumeSessionIdVerified: false,
        executionDirectory: '/test/workspace',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
      task: null,
    },
  }
}

beforeEach(() => {
  spawn.mockReset()
  spawn.mockResolvedValue({ sessionId: 'fallback-shell' })
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      agent: { resolveResumeSessionId: vi.fn(async () => ({ resumeSessionId: null })) },
      pty: { spawn },
    },
  })
})

it('hosts a shell for an agent it cannot resume without writing stopped: only the Worker recovery writes it', async () => {
  const hydrated = await hydrateAgentNode({
    node: activeAgentWithoutBinding(),
    workspacePath: '/test/workspace',
    agentSettings: DEFAULT_AGENT_SETTINGS,
  })

  expect(spawn).toHaveBeenCalledOnce()
  expect(hydrated.data.sessionId).toBe('fallback-shell')
  expect(hydrated.data.status).toBe('running')
  expect(hydrated.data.endedAt).toBeNull()
})
