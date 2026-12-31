import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceMountRepair } from '../../../src/app/renderer/shell/hooks/useWorkspaceMountRepair'
import { useProjectMountsStore } from '../../../src/contexts/workspace/presentation/renderer/store/useProjectMountsStore'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

// #981: a project without a local folder has an allocated metadata directory as its path, and a
// window moved to its root canvas had that recorded as the directory it is expected in.
const PLACEHOLDER = '/data/projects/a'
const LOCATION = '/srv/work'

type Recorded = Pick<TerminalNodeData, 'executionDirectory' | 'expectedDirectory'>

const terminal = (id: string, recorded: Recorded) => ({
  id,
  type: 'terminalNode',
  position: { x: 0, y: 0 },
  data: { kind: 'terminal', title: id, width: 300, height: 200, sessionId: id, ...recorded },
})

const agent = (id: string, recorded: Recorded) => {
  const node = terminal(id, recorded)
  return { ...node, data: { ...node.data, kind: 'agent', agent: recorded } }
}

const expectedOf = (): Record<string, string | null | undefined> =>
  Object.fromEntries(
    useAppStore
      .getState()
      .workspaces[0].nodes.map(({ id, data }) => [
        id,
        (data.kind === 'agent' ? data.agent : data)?.expectedDirectory,
      ]),
  )

describe('useWorkspaceMountRepair in a project without a local folder', () => {
  let mounts: Array<{ mountId: string; endpointId: string; rootPath: string }> = []

  function seed(path: string, nodes: unknown[], spaceNodeIds: string[] = []): void {
    useAppStore.setState({
      activeWorkspaceId: 'a',
      workspaces: [
        {
          id: 'a',
          name: 'a',
          path,
          nodes,
          spaces: [
            {
              id: 'space',
              name: 'space',
              directoryPath: `${LOCATION}/review`,
              targetMountId: 'mount-1',
              labelColor: null,
              nodeIds: spaceNodeIds,
              rect: { x: 0, y: 0, width: 400, height: 300 },
            },
          ],
          activeSpaceId: null,
          spaceArchiveRecords: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        } as unknown as WorkspaceState,
      ],
    })
  }

  async function run() {
    const requestPersistFlush = vi.fn()
    const view = renderHook(() => useWorkspaceMountRepair({ enabled: true, requestPersistFlush }))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 100))
    })
    view.unmount()
    return requestPersistFlush.mock.calls.length
  }

  beforeEach(() => {
    mounts = [
      { mountId: 'mount-1', endpointId: 'worker-1', rootPath: LOCATION },
      { mountId: 'mount-2', endpointId: 'worker-1', rootPath: '/srv/other' },
    ]
    vi.stubGlobal('opencoveApi', {
      meta: { platform: 'linux' },
      controlSurface: {
        invoke: vi.fn(async ({ id }: { id: string }) =>
          id === 'mount.list' ? { projectId: 'a', mounts } : null,
        ),
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAppStore.setState(useAppStore.getInitialState(), true)
    useProjectMountsStore.setState({ mountsByProjectId: {} })
  })

  it('expects a window where its Space or the root canvas is, once and saved', async () => {
    const recorded = { executionDirectory: LOCATION, expectedDirectory: PLACEHOLDER }
    seed(
      PLACEHOLDER,
      [terminal('root', recorded), agent('root-agent', recorded), terminal('member', recorded)],
      ['member'],
    )
    expect(await run()).toBe(1)
    expect(expectedOf()).toEqual({
      root: LOCATION,
      'root-agent': LOCATION,
      member: `${LOCATION}/review`,
    })
    const { workspaces } = useAppStore.getState()

    expect(await run()).toBe(0)
    expect(useAppStore.getState().workspaces).toBe(workspaces)
  })

  it('leaves a window alone that runs there, or that expects another directory', async () => {
    const nodes = [
      terminal('runs-there', { executionDirectory: PLACEHOLDER, expectedDirectory: PLACEHOLDER }),
      terminal('elsewhere', { executionDirectory: LOCATION, expectedDirectory: '/srv/other' }),
      terminal('none', { executionDirectory: LOCATION, expectedDirectory: null }),
    ]
    seed(PLACEHOLDER, nodes)
    expect(await run()).toBe(0)
    expect(useAppStore.getState().workspaces[0].nodes).toBe(nodes)
  })

  it('leaves a window alone while the project has no location', async () => {
    mounts = []
    seed(PLACEHOLDER, [
      terminal('root', { executionDirectory: LOCATION, expectedDirectory: PLACEHOLDER }),
    ])
    expect(await run()).toBe(0)
    expect(expectedOf()).toEqual({ root: PLACEHOLDER })
  })

  it('leaves the windows of a project with a local folder alone', async () => {
    seed('/home/tester/a', [
      terminal('root', { executionDirectory: LOCATION, expectedDirectory: '/home/tester/a' }),
    ])
    expect(await run()).toBe(0)
    expect(expectedOf()).toEqual({ root: '/home/tester/a' })
  })

  it('tells the canvas the locations of the project it listed', async () => {
    seed(PLACEHOLDER, [])
    await run()
    expect(useProjectMountsStore.getState().mountsByProjectId).toEqual({ a: mounts })
  })
})
