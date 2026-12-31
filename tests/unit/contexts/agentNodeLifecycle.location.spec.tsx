import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage, translate } from '@app/renderer/i18n'
import { DEFAULT_AGENT_ENV_BY_PROVIDER } from '../../../src/contexts/settings/domain/agentEnv'
import { useWorkspaceCanvasAgentNodeLifecycle } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useAgentNodeLifecycle'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { readAgentReloadOutcome } from '../../../src/contexts/workspace/presentation/renderer/utils/agentReloadRequests'
import type { NodeWorkerBinding } from '../../../src/shared/types/nodeWorkerBinding'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createAgentSettingsReader } from '../../support/agentSettingsReader'

// A reload, a resume and `opencove agent restart` run this relaunch. Where it starts is decided by
// the same rule as a first launch, and before the running session is ended.

const NODE_ID = 'agent-1'
const PROJECT_ID = 'project-remote'
const PLACEHOLDER = `/data/opencove/projects/${PROJECT_ID}`
const REMOTE_BINDING = { endpointId: 'worker-1', mountId: 'worker' }
const readAgentSettings = createAgentSettingsReader({
  agentFullAccess: true,
  codexReuseRunningAppServer: false,
  defaultTerminalProfileId: null,
  terminalFontSize: 13,
  agentEnvByProvider: DEFAULT_AGENT_ENV_BY_PROVIDER,
})

function agentNode(options: {
  directory: string
  workerBinding: NodeWorkerBinding | null
  resumeSessionId?: string
}): Node<TerminalNodeData> {
  return {
    id: NODE_ID,
    position: { x: 0, y: 0 },
    data: {
      kind: 'agent',
      sessionId: 'session-old',
      title: 'Agent',
      width: 600,
      height: 400,
      status: 'running',
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      workerBinding: options.workerBinding,
      agent: {
        provider: 'codex',
        prompt: 'fixture',
        model: null,
        effectiveModel: null,
        launchMode: 'new',
        resumeSessionId: options.resumeSessionId ?? null,
        resumeSessionIdVerified: options.resumeSessionId !== undefined,
        executionDirectory: options.directory,
        expectedDirectory: options.directory,
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
      },
      task: null,
      note: null,
      image: null,
      document: null,
      website: null,
    },
  }
}

function mount(mountId: string, rootPath: string, endpointId: string) {
  return {
    mountId,
    projectId: PROJECT_ID,
    name: mountId,
    sortOrder: 0,
    endpointId,
    targetId: `target-${mountId}`,
    rootPath,
    rootUri: `file://${rootPath}`,
    createdAt: '',
    updatedAt: '',
  }
}

const worker = mount('worker', '/srv/project', 'worker-1')

describe('where a relaunched agent starts', () => {
  const calls: string[] = []
  let mounts: unknown[] | Error

  beforeEach(() => {
    calls.length = 0
    mounts = [worker]
    window.opencoveApi = {
      controlSurface: {
        invoke: vi.fn(async (request: { id: string; payload: Record<string, unknown> }) => {
          if (request.id === 'mount.list') {
            calls.push('mount.list')
            if (mounts instanceof Error) {
              throw mounts
            }
            return { mounts }
          }
          calls.push(`${request.id} ${request.payload.mountId} ${request.payload.cwdUri}`)
          const bound = (mounts as Array<typeof worker>).find(
            item => item.mountId === request.payload.mountId,
          )!
          return {
            sessionId: 'session-new',
            profileId: null,
            runtimeKind: 'posix',
            effectiveModel: null,
            startedAt: '2026-01-01T00:00:00.000Z',
            executionContext: {
              workingDirectory: decodeURI(String(request.payload.cwdUri).replace('file://', '')),
              endpoint: { endpointId: bound.endpointId },
              mountId: bound.mountId,
            },
          }
        }),
      },
      agent: {
        launch: vi.fn(async (request: { cwd: string }) => {
          calls.push(`agent.launch ${request.cwd}`)
          return { sessionId: 'session-here', profileId: null, runtimeKind: 'posix' }
        }),
      },
      pty: {
        kill: vi.fn(async ({ sessionId }: { sessionId: string }) => {
          calls.push(`pty.kill ${sessionId}`)
        }),
      },
    } as unknown as typeof window.opencoveApi
  })

  async function reload(
    node: Node<TerminalNodeData>,
    options: { workspacePath?: string; spaces?: WorkspaceSpaceState[] } = {},
  ) {
    const harness = createCanvasDocumentHarness({
      workspaceId: PROJECT_ID,
      nodes: [node],
      spaces: options.spaces ?? [],
    })
    const view = renderInCanvasDocument(
      () =>
        useWorkspaceCanvasAgentNodeLifecycle({
          workspaceId: PROJECT_ID,
          workspacePath: options.workspacePath ?? PLACEHOLDER,
          bumpAgentLaunchToken: () => 1,
          isAgentLaunchTokenCurrent: () => true,
          readAgentSettings,
          readTerminalDisplayCalibration: () => null,
        }),
      { workspaceId: () => PROJECT_ID },
    )
    await act(async () => {
      await view.result.current.reloadAgentNode(NODE_ID)
    })
    return harness.readStoreDocument().nodes[0]
  }

  it.each([
    ['a new session', {}],
    ['the same conversation', { resumeSessionId: 'conversation-1' }],
  ])('reloads an agent outside every Space on its Worker, as %s', async (_name, conversation) => {
    const node = await reload(
      agentNode({
        directory: '/srv/project/api',
        workerBinding: REMOTE_BINDING,
        ...conversation,
      }),
    )
    expect(calls).toEqual([
      'mount.list',
      'pty.kill session-old',
      'session.launchAgentInMount worker file:///srv/project/api',
    ])
    expect(node.data).toMatchObject({
      sessionId: 'session-new',
      workerBinding: REMOTE_BINDING,
      lastError: null,
    })
    expect(readAgentReloadOutcome(node)).toEqual({ ok: true })
  })

  it('leaves an agent on this computer when the default location moved to a Worker', async () => {
    mounts = [worker, mount('here', '/home/tester/code', 'local')]
    const node = await reload(
      agentNode({
        directory: '/home/tester/code',
        workerBinding: { endpointId: 'local', mountId: 'here' },
      }),
      { workspacePath: '/home/tester/code' },
    )
    expect(calls.at(-1)).toBe('session.launchAgentInMount here file:///home/tester/code')
    expect(node.data.workerBinding).toEqual({ endpointId: 'local', mountId: 'here' })
  })

  describe('refused before the running session is ended', () => {
    function expectStillRunning(node: Node<TerminalNodeData>, message: string) {
      expect(calls).toEqual(['mount.list'])
      expect(node.data).toMatchObject({
        sessionId: 'session-old',
        status: 'running',
        endedAt: null,
        lastError: message,
      })
      // `opencove agent restart` answers with it at once instead of waiting for a new session.
      expect(readAgentReloadOutcome(node)).toEqual({ ok: false, message })
    }

    it('says that the folder is outside the location on the Worker', async () => {
      const node = await reload(
        agentNode({ directory: '/srv/elsewhere', workerBinding: REMOTE_BINDING }),
      )
      expectStillRunning(node, translate('messages.directoryOutsideWorkerMount'))
      expect(node.data.lastError).toContain("outside the Worker's mounted folder")
    })

    it('says that the folder is outside the location on this computer, in Chinese too', async () => {
      await applyUiLanguage('zh-CN')
      try {
        mounts = [mount('here', '/home/tester/code', 'local')]
        const node = await reload(
          agentNode({
            directory: '/home/tester/other',
            workerBinding: { endpointId: 'local', mountId: null },
          }),
          {
            workspacePath: '/home/tester/code',
            spaces: [
              {
                id: 'space-1',
                name: 'space-1',
                directoryPath: '/home/tester/code',
                targetMountId: 'here',
                labelColor: null,
                nodeIds: [NODE_ID],
                rect: null,
              },
            ],
          },
        )
        expectStillRunning(node, translate('messages.directoryOutsideLocalMount'))
        expect(node.data.lastError).toContain('此文件夹不在本机的挂载目录内')
      } finally {
        await applyUiLanguage('en')
      }
    })

    it('says why the locations are not known', async () => {
      mounts = new Error('topology is locked')
      const node = await reload(
        agentNode({ directory: '/srv/project', workerBinding: REMOTE_BINDING }),
      )
      expectStillRunning(node, 'Failed to load mounts: topology is locked')
    })
  })
})
