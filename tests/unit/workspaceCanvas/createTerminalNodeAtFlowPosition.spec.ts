// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { resolveTerminalPtyGeometryForNodeFrame } from '../../../src/contexts/workspace/domain/terminalPtyGeometry'
import { resolveDefaultTerminalWindowSize } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/constants'
import { createTerminalNodeAtFlowPosition } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions.paneNodeCreation'
import {
  createCanvasDocumentHarness,
  renderCanvasDocumentCommands,
  renderCanvasDocumentReader,
  renderCanvasNodeStore,
} from '../../support/canvasDocumentHarness'
import { createdTerminalForDocument } from '../../support/workspaceCanvasStoreHarness'

function regularTerminalLaunchGeometry() {
  return resolveTerminalPtyGeometryForNodeFrame({
    ...resolveDefaultTerminalWindowSize('regular'),
    terminalFontSize: DEFAULT_AGENT_SETTINGS.terminalFontSize,
  })
}

describe('createTerminalNodeAtFlowPosition', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The mount repair writes through the store: none of these launches needs one, so the store
  // sees no write but the push-away of a created node into its target Space.
  function seedStore(workspaceId: string) {
    const harness = createCanvasDocumentHarness({
      workspaceId,
      // The node store's creator has added the terminal when the push-away runs (#758).
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
    })
    return {
      harness,
      readDocument: renderCanvasDocumentReader(workspaceId),
      updateSpaces: renderCanvasDocumentCommands(workspaceId).updateSpaces,
      updateCanvasDocument:
        renderCanvasNodeStore(harness).result.current.writer.updateCanvasDocument,
    }
  }

  it('falls back to the persisted active workspace when local workspace state is not hydrated yet', async () => {
    const ptySpawn = vi.fn(async () => ({
      sessionId: 'session-1',
      profileId: null,
      runtimeKind: 'posix' as const,
    }))
    const createNodeForSession = vi.fn(
      async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
    )

    const { harness, readDocument, updateSpaces, updateCanvasDocument } = seedStore('workspace-1')

    vi.stubGlobal('window', {
      opencoveApi: {
        pty: {
          spawn: ptySpawn,
        },
        persistence: {
          readAppState: vi.fn(async () => ({
            state: {
              activeWorkspaceId: 'workspace-1',
              workspaces: [
                {
                  id: 'workspace-1',
                  path: '/workspace/root',
                  activeSpaceId: 'space-1',
                  spaces: [
                    {
                      id: 'space-1',
                      name: 'Main',
                      directoryPath: '/workspace/root/space',
                      targetMountId: null,
                      labelColor: null,
                      nodeIds: [],
                      rect: { x: 0, y: 0, width: 1200, height: 800 },
                    },
                  ],
                },
              ],
            },
            recovery: null,
          })),
        },
        controlSurface: {
          invoke: vi.fn(async () => ({
            projectId: 'workspace-1',
            mounts: [],
          })),
        },
      },
    })

    const result = await createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: 'workspace-1',
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      workspacePath: '',
      readDocument,
      updateCanvasDocument,
      updateSpaces,
      createNodeForSession,
    })
    const expectedGeometry = regularTerminalLaunchGeometry()

    expect(ptySpawn).toHaveBeenCalledWith({
      canvasNodeId: '00000000-0000-4000-8000-000000000001',
      cwd: '/workspace/root/space',
      spaceId: 'space-1',
      workspaceId: 'workspace-1',
      cols: expectedGeometry.cols,
      rows: expectedGeometry.rows,
      profileId: undefined,
    })
    expect(createNodeForSession).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: '00000000-0000-4000-8000-000000000001',
        sessionId: 'session-1',
        terminalGeometry: expectedGeometry,
        executionDirectory: '/workspace/root/space',
        expectedDirectory: '/workspace/root/space',
      }),
    )
    expect(result).toEqual({
      sessionId: 'session-1',
      nodeId: '00000000-0000-4000-8000-000000000001',
    })
    // The one write is the push-away that adds the node to the persisted target Space.
    expect(harness.notifications).toHaveBeenCalledTimes(1)
    expect(harness.readStoreDocument().spaces).toEqual([
      expect.objectContaining({
        id: 'space-1',
        nodeIds: ['00000000-0000-4000-8000-000000000001'],
      }),
    ])
  })

  it('starts in the own folder of a project that has no location', async () => {
    const ptySpawn = vi.fn(async () => ({
      sessionId: 'session-2',
      profileId: null,
      runtimeKind: 'posix' as const,
    }))
    const controlSurfaceInvoke = vi.fn(async () => ({ mounts: [] }))
    const createNodeForSession = vi.fn(
      async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
    )

    const { harness, readDocument, updateSpaces, updateCanvasDocument } = seedStore('workspace-1')

    vi.stubGlobal('window', {
      opencoveApi: {
        pty: {
          spawn: ptySpawn,
        },
        persistence: {
          readAppState: vi.fn(async () => ({
            state: {
              activeWorkspaceId: 'workspace-1',
              workspaces: [
                {
                  id: 'workspace-1',
                  path: '/workspace/root',
                  activeSpaceId: null,
                  spaces: [],
                },
              ],
            },
            recovery: null,
          })),
        },
        controlSurface: {
          invoke: controlSurfaceInvoke,
        },
      },
    })

    await createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: 'workspace-1',
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      workspacePath: '',
      readDocument,
      updateCanvasDocument,
      updateSpaces,
      createNodeForSession,
    })
    const expectedGeometry = regularTerminalLaunchGeometry()

    expect(createNodeForSession).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: '00000000-0000-4000-8000-000000000001' }),
    )
    expect(controlSurfaceInvoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'mount.list' }),
    )
    expect(ptySpawn).toHaveBeenCalledWith({
      canvasNodeId: '00000000-0000-4000-8000-000000000001',
      cwd: '/workspace/root',
      spaceId: undefined,
      workspaceId: 'workspace-1',
      cols: expectedGeometry.cols,
      rows: expectedGeometry.rows,
      profileId: undefined,
    })
    expect(harness.notifications).not.toHaveBeenCalled()
  })

  it('uses the default mount instead of the placeholder project path for remote-only projects', async () => {
    const ptySpawn = vi.fn()
    const controlSurfaceInvoke = vi
      .fn()
      .mockResolvedValueOnce({
        mounts: [
          {
            mountId: 'mount-remote',
            endpointId: 'endpoint-1',
            rootPath: '/remote/root',
          },
        ],
      })
      .mockResolvedValueOnce({
        sessionId: 'session-remote',
        profileId: null,
        runtimeKind: 'posix' as const,
      })
    const createNodeForSession = vi.fn(
      async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
    )

    const { harness, readDocument, updateSpaces, updateCanvasDocument } =
      seedStore('workspace-remote')

    vi.stubGlobal('window', {
      opencoveApi: {
        pty: {
          spawn: ptySpawn,
        },
        persistence: {
          readAppState: vi.fn(async () => ({
            state: {
              activeWorkspaceId: 'workspace-remote',
              workspaces: [
                {
                  id: 'workspace-remote',
                  path: '/tmp/opencove/projects/workspace-remote',
                  activeSpaceId: null,
                  spaces: [],
                },
              ],
            },
            recovery: null,
          })),
        },
        controlSurface: {
          invoke: controlSurfaceInvoke,
        },
      },
    })

    const result = await createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: 'workspace-remote',
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      workspacePath: '',
      readDocument,
      updateCanvasDocument,
      updateSpaces,
      createNodeForSession,
    })
    const expectedGeometry = regularTerminalLaunchGeometry()

    expect(controlSurfaceInvoke).toHaveBeenNthCalledWith(1, {
      kind: 'query',
      id: 'mount.list',
      payload: { projectId: 'workspace-remote' },
    })
    expect(controlSurfaceInvoke).toHaveBeenNthCalledWith(2, {
      kind: 'command',
      id: 'pty.spawnInMount',
      payload: {
        canvasNodeId: '00000000-0000-4000-8000-000000000001',
        workspaceId: 'workspace-remote',
        spaceId: undefined,
        mountId: 'mount-remote',
        cwdUri: 'file:///remote/root',
        profileId: null,
        cols: expectedGeometry.cols,
        rows: expectedGeometry.rows,
      },
    })
    expect(ptySpawn).not.toHaveBeenCalled()
    expect(createNodeForSession).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: '00000000-0000-4000-8000-000000000001',
        sessionId: 'session-remote',
        terminalGeometry: expectedGeometry,
        executionDirectory: '/remote/root',
        expectedDirectory: '/remote/root',
      }),
    )
    expect(result).toEqual({
      sessionId: 'session-remote',
      nodeId: '00000000-0000-4000-8000-000000000001',
    })
    expect(harness.notifications).not.toHaveBeenCalled()
  })

  it('uses display calibration metrics for the spawned terminal geometry', async () => {
    const ptySpawn = vi.fn(async () => ({
      sessionId: 'session-calibrated',
      profileId: null,
      runtimeKind: 'posix' as const,
    }))
    const createNodeForSession = vi.fn(
      async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
    )

    const { harness, readDocument, updateSpaces, updateCanvasDocument } = seedStore('workspace-1')

    vi.stubGlobal('window', {
      opencoveApi: {
        pty: {
          spawn: ptySpawn,
        },
        persistence: {
          readAppState: vi.fn(async () => ({
            state: {
              activeWorkspaceId: 'workspace-1',
              workspaces: [
                {
                  id: 'workspace-1',
                  path: '/workspace/root',
                  activeSpaceId: null,
                  spaces: [],
                },
              ],
            },
            recovery: null,
          })),
        },
        controlSurface: {
          invoke: vi.fn(async () => ({ mounts: [] })),
        },
      },
    })

    await createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: 'workspace-1',
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      terminalDisplayMetrics: {
        fontSize: 15,
        lineHeight: 1.1,
        letterSpacing: 0.2,
      },
      workspacePath: '',
      readDocument,
      updateCanvasDocument,
      updateSpaces,
      createNodeForSession,
    })

    const baseGeometry = regularTerminalLaunchGeometry()
    const calibratedGeometry = resolveTerminalPtyGeometryForNodeFrame({
      ...resolveDefaultTerminalWindowSize('regular'),
      terminalFontSize: DEFAULT_AGENT_SETTINGS.terminalFontSize,
      displayMetrics: {
        fontSize: 15,
        lineHeight: 1.1,
        letterSpacing: 0.2,
      },
    })

    expect(calibratedGeometry.cols).toBeLessThan(baseGeometry.cols)
    expect(calibratedGeometry.rows).toBeLessThan(baseGeometry.rows)
    expect(ptySpawn).toHaveBeenCalledWith(
      expect.objectContaining({
        cols: calibratedGeometry.cols,
        rows: calibratedGeometry.rows,
      }),
    )
    expect(createNodeForSession).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: '00000000-0000-4000-8000-000000000001',
        terminalGeometry: calibratedGeometry,
      }),
    )
    expect(harness.notifications).not.toHaveBeenCalled()
  })

  describe('in a project with a local folder whose default location is a Worker', () => {
    async function create(answer: (id: string) => Promise<unknown>) {
      const { readDocument, updateSpaces, updateCanvasDocument } = seedStore('workspace-1')
      const ptySpawn = vi.fn()
      const invoke = vi.fn(async (request: { id: string }) => await answer(request.id))
      const createNodeForSession = vi.fn(
        async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
      )
      const onShowMessage = vi.fn()
      vi.stubGlobal('window', {
        opencoveApi: {
          pty: { spawn: ptySpawn },
          persistence: { readAppState: vi.fn(async () => ({ state: null, recovery: null })) },
          controlSurface: { invoke },
        },
      })
      await createTerminalNodeAtFlowPosition({
        anchor: { x: 320, y: 180 },
        workspaceId: 'workspace-1',
        defaultTerminalProfileId: null,
        standardWindowSizeBucket: 'regular',
        workspacePath: '/workspace/root',
        readDocument,
        updateCanvasDocument,
        updateSpaces,
        createNodeForSession,
        onShowMessage,
      })
      return { ptySpawn, invoke, createNodeForSession, onShowMessage }
    }
    const mounts = [
      { mountId: 'mount-remote', endpointId: 'endpoint-1', rootPath: '/remote/root' },
      { mountId: 'mount-local', endpointId: 'local', rootPath: '/workspace/root' },
    ]

    it('starts there', async () => {
      const { ptySpawn, invoke, createNodeForSession } = await create(async id =>
        id === 'mount.list'
          ? { mounts }
          : { sessionId: 'session-remote', profileId: null, runtimeKind: 'posix' },
      )

      expect(invoke).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: 'pty.spawnInMount',
          payload: expect.objectContaining({
            mountId: 'mount-remote',
            cwdUri: 'file:///remote/root',
          }),
        }),
      )
      expect(ptySpawn).not.toHaveBeenCalled()
      expect(createNodeForSession).toHaveBeenCalledWith(
        expect.objectContaining({
          executionDirectory: '/remote/root',
          workerBinding: { endpointId: 'endpoint-1', mountId: 'mount-remote' },
        }),
      )
    })

    it.each(['mount.list', 'pty.spawnInMount'])(
      'says why and starts nothing here when %s fails',
      async failing => {
        const { ptySpawn, invoke, createNodeForSession, onShowMessage } = await create(async id => {
          if (id === failing) {
            throw new Error('Worker is offline')
          }
          return { mounts }
        })

        expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({ id: failing }))
        expect(ptySpawn).not.toHaveBeenCalled()
        expect(createNodeForSession).not.toHaveBeenCalled()
        expect(onShowMessage).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining('Worker is offline'),
          'error',
        )
      },
    )
  })
})
