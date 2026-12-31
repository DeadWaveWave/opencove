// @vitest-environment happy-dom
import type { Node } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hydrateRuntimeNode,
  resolveTerminalHydrationCwd,
} from '../../../src/app/renderer/shell/hooks/useHydrateAppState'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type {
  PersistedWorkspaceState,
  TerminalNodeData,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { toRuntimeNodes } from '../../../src/contexts/workspace/presentation/renderer/utils/nodeTransform'

function createTerminalNode(overrides?: Partial<TerminalNodeData>): Node<TerminalNodeData> {
  return {
    id: 'terminal-1',
    type: 'terminalNode',
    position: { x: 120, y: 80 },
    data: {
      sessionId: '',
      title: 'terminal-1',
      width: 460,
      height: 300,
      kind: 'terminal',
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      executionDirectory: null,
      expectedDirectory: null,
      agent: null,
      task: null,
      note: null,
      ...overrides,
    },
    draggable: true,
    selectable: true,
  }
}

describe('workspace hydration directories', () => {
  afterEach(() => {
    delete (window as unknown as { opencoveApi?: unknown }).opencoveApi
  })

  it('preserves terminal directory bindings when converting persisted nodes to runtime nodes', () => {
    const workspace: PersistedWorkspaceState = {
      id: 'workspace-1',
      name: 'repo',
      path: '/repo',
      worktreesRoot: '.opencove/worktrees',
      viewport: { x: 0, y: 0, zoom: 1 },
      isMinimapVisible: true,
      spaces: [],
      activeSpaceId: null,
      nodes: [
        {
          id: 'terminal-1',
          title: 'terminal-1',
          position: { x: 120, y: 80 },
          width: 460,
          height: 300,
          kind: 'terminal',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          executionDirectory: '/repo/.opencove/worktrees/space-1',
          expectedDirectory: '/repo/.opencove/worktrees/space-1',
          agent: null,
          task: null,
        },
      ],
    }

    const [node] = toRuntimeNodes(workspace)

    expect(node?.data.executionDirectory).toBe('/repo/.opencove/worktrees/space-1')
    expect(node?.data.expectedDirectory).toBe('/repo/.opencove/worktrees/space-1')
  })

  it('restores terminal sessions in their bound execution directory', async () => {
    const spawn = vi.fn(async () => ({ sessionId: 'restored-session-1' }))

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        pty: {
          spawn,
        },
      },
    })

    const node = createTerminalNode({
      executionDirectory: '/repo/.opencove/worktrees/space-1',
      expectedDirectory: '/repo/.opencove/worktrees/space-1',
    })

    const hydrated = await hydrateRuntimeNode({
      node,
      workspacePath: '/repo',
      agentSettings: {
        ...DEFAULT_AGENT_SETTINGS,
        agentFullAccess: false,
      },
    })

    expect(spawn).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/repo/.opencove/worktrees/space-1',
        // The frame estimate for a 460 x 300 node at the default font size (#905).
        cols: 55,
        rows: 16,
      }),
    )
    expect(hydrated.data.sessionId).toBe('restored-session-1')
  })

  it('marks verified in-process agent sessions as live reattachments without renderer scrollback', async () => {
    const snapshot = vi.fn(async () => ({ data: 'existing output' }))

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        pty: {
          snapshot,
        },
      },
    })

    const node = createTerminalNode({
      sessionId: 'existing-session-1',
      scrollback: 'persisted history',
      kind: 'agent',
      status: 'standby',
      startedAt: '2026-04-13T00:00:00.000Z',
      agent: {
        provider: 'codex',
        prompt: '',
        model: 'gpt-5.4',
        effectiveModel: 'gpt-5.4',
        launchMode: 'new',
        resumeSessionId: null,
        resumeSessionIdVerified: false,
        executionDirectory: '/repo',
        expectedDirectory: '/repo',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
    })

    const hydrated = await hydrateRuntimeNode({
      node,
      workspacePath: '/repo',
      agentFullAccess: false,
    })

    expect(snapshot).toHaveBeenCalledWith({ sessionId: 'existing-session-1' })
    expect(hydrated.data.sessionId).toBe('existing-session-1')
    expect(hydrated.data.isLiveSessionReattach).toBe(true)
    expect(hydrated.data.scrollback).toBeNull()
  })

  it('falls back to workspace path only when terminal has no bound directory', () => {
    const node = createTerminalNode()

    expect(resolveTerminalHydrationCwd(node, '/repo')).toBe('/repo')
  })
})
