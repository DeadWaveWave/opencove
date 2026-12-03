import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { translate } from '@app/renderer/i18n'
import { DEFAULT_AGENT_ENV_BY_PROVIDER } from '../../../src/contexts/settings/domain/agentEnv'
import { useWorkspaceCanvasAgentNodeLifecycle } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentNodeLifecycle'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createAgentSettingsReader } from '../../support/agentSettingsReader'

// #892: relaunching an agent of a Space bound to a Worker, whose folder is outside the Worker's
// mount, fails on the node with the reason. It neither runs on this computer nor clears the binding.

const NODE_ID = 'agent-1'
const readAgentSettings = createAgentSettingsReader({
  agentFullAccess: true,
  codexReuseRunningAppServer: false,
  defaultTerminalProfileId: null,
  terminalFontSize: 13,
  agentEnvByProvider: DEFAULT_AGENT_ENV_BY_PROVIDER,
})

function agentNode(): Node<TerminalNodeData> {
  return {
    id: NODE_ID,
    position: { x: 0, y: 0 },
    data: {
      kind: 'agent',
      sessionId: '',
      title: 'Agent',
      width: 600,
      height: 400,
      status: 'standby',
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      agent: {
        provider: 'codex',
        prompt: 'fixture',
        model: null,
        effectiveModel: null,
        launchMode: 'new',
        resumeSessionId: null,
        resumeSessionIdVerified: false,
        executionDirectory: '/srv/elsewhere',
        expectedDirectory: '/srv/elsewhere',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
      task: null,
      note: null,
      image: null,
    },
  }
}

describe('agent relaunch in a remote Space outside its Worker mount', () => {
  it('fails the node with the reason, starts nothing and keeps the binding', async () => {
    const space: WorkspaceSpaceState = {
      id: 'space-a',
      name: 'space-a',
      directoryPath: '/srv/elsewhere',
      targetMountId: 'mount-w',
      labelColor: null,
      nodeIds: [NODE_ID],
      rect: null,
    }
    const harness = createCanvasDocumentHarness({
      workspaceId: 'workspace-a',
      nodes: [agentNode()],
      spaces: [space],
    })
    const invoke = vi.fn(async (request: { id: string }) =>
      request.id === 'mount.list'
        ? {
            mounts: [
              {
                mountId: 'mount-w',
                projectId: 'workspace-a',
                name: 'Primary',
                sortOrder: 0,
                endpointId: 'worker-1',
                targetId: 'target-1',
                rootPath: '/srv/project',
                rootUri: 'file:///srv/project',
                createdAt: '',
                updatedAt: '',
              },
            ],
          }
        : { sessionId: 'session-1', profileId: null, runtimeKind: 'posix' },
    )
    const launch = vi.fn()
    window.opencoveApi = {
      controlSurface: { invoke },
      agent: { launch },
      pty: { kill: vi.fn() },
    } as unknown as typeof window.opencoveApi

    const view = renderInCanvasDocument(
      () =>
        useWorkspaceCanvasAgentNodeLifecycle({
          workspaceId: 'workspace-a',
          workspacePath: '/srv/project',
          bumpAgentLaunchToken: () => 1,
          isAgentLaunchTokenCurrent: () => true,
          readAgentSettings,
          readTerminalDisplayCalibration: () => null,
        }),
      { workspaceId: () => 'workspace-a' },
    )
    await act(async () => {
      await view.result.current.launchAgentInNode(NODE_ID, 'new')
    })

    const stored = harness.readStoreDocument()
    expect(stored.nodes[0].data).toMatchObject({
      status: 'failed',
      lastError: translate('messages.spaceOutsideWorkerMount'),
    })
    expect(launch).not.toHaveBeenCalled()
    expect(invoke.mock.calls.map(([request]) => request.id)).toEqual(['mount.list'])
    expect(stored.spaces).toEqual([space])
  })
})
