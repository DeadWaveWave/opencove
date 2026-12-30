// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { toShellWorkspaceStateForSync } from '../../../src/app/renderer/shell/hooks/workerSync/mergeWorkspaceStateForSync'
import { resolveWorkspacesForWorkerSync } from '../../../src/app/renderer/shell/hooks/workerSync/refreshState'
import type {
  PersistedWorkspaceState,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

// #929: a Worker sync refresh never applies the document's viewport over the one in memory. The
// camera is this window's own (React Flow owns it live, `useCanvasViewportCommit` writes it to the
// store), so a pull that arrives with an older viewport, here the one saved after the first of two
// zoom-out clicks, must keep the newer local value while it applies the rest of the snapshot.

const persisted = (
  viewport: PersistedWorkspaceState['viewport'],
  title: string,
): PersistedWorkspaceState =>
  ({
    id: 'workspace-1',
    name: 'Workspace',
    path: '/repo',
    worktreesRoot: '',
    pullRequestBaseBranchOptions: [],
    viewport,
    isMinimapVisible: true,
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    nodes: [
      {
        id: 'note-1',
        title,
        position: { x: 0, y: 0 },
        width: 560,
        height: 320,
        kind: 'note',
        status: null,
        startedAt: null,
        endedAt: null,
        exitCode: null,
        lastError: null,
        task: null,
        agent: null,
        note: { text: 'text' },
      },
    ],
  }) as unknown as PersistedWorkspaceState

const SAVED_AFTER_FIRST_CLICK = { x: 12, y: 34, zoom: 0.817121 }
const LOCAL_AFTER_SECOND_CLICK = { x: 40, y: 60, zoom: 0.680934 }

function localWorkspace(): WorkspaceState {
  const initial = toShellWorkspaceStateForSync(
    persisted(SAVED_AFTER_FIRST_CLICK, 'Terminal'),
    undefined,
  )
  return { ...initial, viewport: LOCAL_AFTER_SECOND_CLICK }
}

describe('worker sync refresh and the canvas viewport (#929)', () => {
  it('keeps the newer local viewport while it applies the rest of the snapshot', () => {
    const current = localWorkspace()

    const [next] = resolveWorkspacesForWorkerSync({
      currentWorkspaces: [current],
      persistedWorkspaces: [persisted(SAVED_AFTER_FIRST_CLICK, 'Renamed')],
      baseState: null,
    })

    expect(next).not.toBe(current)
    expect(next.nodes[0].data.title).toBe('Renamed')
    expect(next.viewport).toBe(current.viewport)
  })

  it('takes the document viewport only for a workspace that is not in memory yet', () => {
    const [next] = resolveWorkspacesForWorkerSync({
      currentWorkspaces: [],
      persistedWorkspaces: [persisted(SAVED_AFTER_FIRST_CLICK, 'Renamed')],
      baseState: null,
    })

    expect(next.viewport).toEqual(SAVED_AFTER_FIRST_CLICK)
  })
})
