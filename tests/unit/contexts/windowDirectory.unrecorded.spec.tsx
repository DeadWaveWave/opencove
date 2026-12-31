import { act } from '@testing-library/react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import { afterEach, describe, expect, it } from 'vitest'
import { publishProjectMounts } from '../../../src/contexts/workspace/presentation/renderer'
import { useWorkspaceCanvasSpaceDirectoryOps } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceDirectoryOps'
import { useWorkspaceCanvasCreateChildSpace } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaces.createChildSpace'
import { useWorkspaceCanvasCreateSpace } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaces.createSpace'
import { useProjectMountsStore } from '../../../src/contexts/workspace/presentation/renderer/store/useProjectMountsStore'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderCanvasNodeStore,
  type CanvasNodeStoreContext,
} from '../../support/canvasDocumentHarness'
import { createRowNodes, createSpace } from '../../support/canvasSelectionFixtures'

const PLACEHOLDER = '/data/projects/workspace-1'
const RECT = { x: 0, y: 0, width: 900, height: 700 }

const reactFlow = { getNodes: () => [] } as unknown as ReactFlowInstance<Node<TerminalNodeData>>

function renderSpaces(workspacePath: string, parent?: { directoryPath: string }) {
  const [node] = createRowNodes(['t1'])
  const harness = createCanvasDocumentHarness({
    nodes: [
      { ...node, position: { x: 40, y: 40 }, data: { ...node.data, kind: 'terminal' as const } },
    ],
    spaces: parent ? [{ ...createSpace('parent', RECT, ['t1']), ...parent }] : [],
  })
  /** The commands that give windows a Space, or their Space another directory. */
  function useDirectoryWriters({ workspaceId }: CanvasNodeStoreContext) {
    const { createChildSpaceInParent } = useWorkspaceCanvasCreateChildSpace({ workspacePath })
    const { createSpaceWithTargetMount } = useWorkspaceCanvasCreateSpace({
      workspaceId,
      workspacePath,
      standardWindowSizeBucket: 'regular',
      reactFlow,
      createChildSpaceInParent,
    })
    const { updateSpaceDirectory } = useWorkspaceCanvasSpaceDirectoryOps({
      workspacePath,
      closeNode: async () => undefined,
    })
    return { createChildSpaceInParent, createSpaceWithTargetMount, updateSpaceDirectory }
  }

  const { result } = renderCanvasNodeStore(harness, {
    workspacePath,
    extend: useDirectoryWriters,
  })
  return {
    run: (change: (hooks: typeof result.current) => void) => act(() => change(result.current)),
    recorded: () => {
      const { executionDirectory, expectedDirectory } = harness.readStoreDocument().nodes[0].data
      return { executionDirectory, expectedDirectory }
    },
  }
}

afterEach(() => useProjectMountsStore.setState({ mountsByProjectId: {} }))

// A terminal stored without a directory started on the root canvas, before a project with a local
// folder could have another default location. The write that gives it a Space
// records that directory, and never the allocated metadata directory of a remote project (#981).
describe.each([
  { project: 'a local project', path: '/repo', mounts: null, startedIn: '/repo' },
  {
    project: 'a local project whose default location is another one',
    path: '/repo',
    mounts: [{ rootPath: '/srv/work' }, { rootPath: '/repo' }],
    startedIn: '/repo',
  },
  {
    project: 'a remote project',
    path: PLACEHOLDER,
    mounts: [{ rootPath: '/srv/work' }],
    startedIn: '/srv/work',
  },
  {
    project: 'a remote project before its locations are listed',
    path: PLACEHOLDER,
    mounts: null,
    startedIn: undefined,
  },
])('a terminal without a recorded directory in $project', ({ path, mounts, startedIn }) => {
  const render = (parent?: { directoryPath: string }) => {
    if (mounts) {
      publishProjectMounts('workspace-1', mounts)
    }
    return renderSpaces(path, parent)
  }

  it('records it when a Space is created around it', () => {
    const { run, recorded } = render()
    run(hooks =>
      hooks.createSpaceWithTargetMount({
        nodeIds: ['t1'],
        rect: null,
        targetMountId: 'mount-1',
        directoryPath: '/srv/review',
      }),
    )
    expect(recorded()).toEqual({
      executionDirectory: startedIn,
      expectedDirectory: '/srv/review',
    })
  })

  it('records it when it goes into a child Space', () => {
    const { run, recorded } = render({ directoryPath: '/srv/review' })
    run(hooks => hooks.createChildSpaceInParent('parent', { nodeIds: ['t1'] }))
    expect(recorded()).toEqual({
      executionDirectory: startedIn,
      expectedDirectory: '/srv/review',
    })
  })

  it('records it when its Space, which had no directory of its own, takes a worktree', () => {
    const { run, recorded } = render({ directoryPath: '' })
    run(hooks =>
      hooks.updateSpaceDirectory('parent', '/srv/review', { markNodeDirectoryMismatch: true }),
    )
    expect(recorded()).toEqual({
      executionDirectory: startedIn,
      expectedDirectory: '/srv/review',
    })
  })
})
