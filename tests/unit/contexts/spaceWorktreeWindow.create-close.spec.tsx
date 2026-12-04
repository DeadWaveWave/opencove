import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { SpaceWorktreeWindow } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceWorktreeWindow'
import { createAppError } from '../../../src/shared/errors/appError'
import {
  clearWorktreeApi,
  createNodes,
  createSpaces,
  installWorktreeApi,
} from './spaceWorktreeWindow.testUtils'

describe('SpaceWorktreeWindow create flow', () => {
  afterEach(() => {
    clearWorktreeApi()
  })

  it('calls onClose after creating and binding a worktree', async () => {
    const listBranches = vi.fn(async () => ({
      current: 'main',
      branches: ['main', 'feature/demo'],
    }))
    const listWorktrees = vi.fn(async () => ({
      worktrees: [{ path: '/repo', head: 'abc', branch: 'main' }],
    }))
    const statusSummary = vi.fn(async () => ({
      changedFileCount: 0,
    }))
    const create = vi.fn(async () => ({
      worktree: {
        path: '/repo/.opencove/worktrees/space-demo--1a2b3c4d',
        head: null,
        branch: 'space/demo',
      },
    }))
    const onClose = vi.fn()
    const onUpdateSpaceDirectory = vi.fn()

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        worktree: {
          listBranches,
          listWorktrees,
          statusSummary,
          suggestNames: vi.fn(async () => ({
            branchName: 'space/demo',
            worktreeName: 'demo',
            provider: 'codex',
            effectiveModel: 'gpt-5.2-codex',
          })),
          create,
          remove: vi.fn(async () => ({
            deletedBranchName: null,
            branchDeleteError: null,
            directoryCleanupError: null,
          })),
        },
      },
    })

    render(
      <SpaceWorktreeWindow
        spaceId="space-1"
        workspaceId="ws-1"
        initialViewMode="create"
        spaces={createSpaces('/repo')}
        nodes={createNodes()}
        workspacePath="/repo"
        worktreesRoot=".opencove/worktrees"
        agentSettings={DEFAULT_AGENT_SETTINGS}
        onClose={onClose}
        onUpdateSpaceDirectory={onUpdateSpaceDirectory}
        getBlockingNodes={() => ({ agentNodeIds: [], terminalNodeIds: [] })}
        closeNodesById={async () => undefined}
      />,
    )

    await waitFor(() => {
      expect(listBranches).toHaveBeenCalledTimes(1)
      expect(listWorktrees).toHaveBeenCalledTimes(1)
      expect(statusSummary).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('space-worktree-create')).not.toBeDisabled()
    })

    expect(await screen.findByTestId('space-worktree-create-view')).toBeVisible()
    expect(screen.queryByTestId('space-worktree-name')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('space-worktree-start-point-trigger'))
    expect(screen.getByRole('listbox')).toHaveClass('cove-select__menu--within-dialog')
    fireEvent.click(screen.getByRole('option', { name: 'main' }))

    fireEvent.change(screen.getByTestId('space-worktree-branch-name'), {
      target: { value: 'space/demo' },
    })
    fireEvent.click(screen.getByTestId('space-worktree-create'))

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        repoPath: '/repo',
        worktreesRoot: '/repo/.opencove/worktrees',
        branchMode: { kind: 'new', name: 'space/demo', startPoint: 'main' },
      })
      expect(onUpdateSpaceDirectory).toHaveBeenCalledWith(
        'space-1',
        '/repo/.opencove/worktrees/space-demo--1a2b3c4d',
        { renameSpaceTo: 'space/demo' },
      )
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('dismisses the anchored editor after submit while the operation continues', async () => {
    let resolveCreate:
      | ((value: { worktree: { path: string; head: null; branch: string } }) => void)
      | null = null
    const create = vi.fn(
      () =>
        new Promise<{ worktree: { path: string; head: null; branch: string } }>(resolve => {
          resolveCreate = resolve
        }),
    )
    installWorktreeApi({ create })
    const onClose = vi.fn()
    const onOperationPhaseChange = vi.fn()

    render(
      <SpaceWorktreeWindow
        spaceId="space-1"
        workspaceId="ws-1"
        initialViewMode="create"
        anchor={{ x: 300, y: 90 }}
        operationPhase="draft"
        spaces={createSpaces('/repo')}
        nodes={createNodes()}
        workspacePath="/repo"
        worktreesRoot=".opencove/worktrees"
        agentSettings={DEFAULT_AGENT_SETTINGS}
        onClose={onClose}
        onOperationPhaseChange={onOperationPhaseChange}
        onUpdateSpaceDirectory={() => undefined}
        getBlockingNodes={() => ({ agentNodeIds: [], terminalNodeIds: [] })}
        closeNodesById={async () => undefined}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('space-worktree-create')).not.toBeDisabled()
    })
    fireEvent.change(screen.getByTestId('space-worktree-branch-name'), {
      target: { value: 'space/demo' },
    })
    fireEvent.click(screen.getByTestId('space-worktree-create'))

    await waitFor(() => {
      expect(onOperationPhaseChange).toHaveBeenCalledWith('running')
      expect(screen.queryByTestId('space-worktree-window')).not.toBeInTheDocument()
    })
    expect(onClose).not.toHaveBeenCalled()

    resolveCreate?.({
      worktree: {
        path: '/repo/.opencove/worktrees/space-demo',
        head: null,
        branch: 'space/demo',
      },
    })
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  // #892: only a local binding is cleared for a worktree outside the mount root; a Worker's
  // binding is never cleared by a directory write (the next launch says why it cannot start).
  type MountListAnswer = 'answer' | 'reject' | 'hang' | 'gate'

  async function bindExistingBranchOutsideRoot(options: {
    endpointId: string
    mountList: MountListAnswer
    onUpdateSpaceDirectory: ReturnType<typeof vi.fn>
    onClose: ReturnType<typeof vi.fn>
    rerenderSpaces?: (rerender: (spaces: ReturnType<typeof createSpaces>) => void) => void
  }) {
    const create = vi.fn(async () => ({
      worktree: {
        path: '/external/worktrees/feature-existing',
        head: null,
        branch: 'feature/existing',
      },
    }))
    installWorktreeApi({
      listBranches: vi.fn(async () => ({
        current: 'main',
        branches: ['main', 'feature/existing'],
      })),
      listWorktrees: vi.fn(async () => ({
        worktrees: [
          { path: '/repo', head: 'abc', branch: 'main' },
          {
            path: '/external/worktrees/feature-existing',
            head: 'def',
            branch: 'feature/existing',
          },
        ],
      })),
      statusSummary: vi.fn(async () => ({
        changedFileCount: 0,
      })),
      create,
    })
    // A mount-bound Space reaches git through the control surface, which also lists the mounts.
    const worktreeApi = (
      window.opencoveApi as unknown as { worktree: Record<string, () => unknown> }
    ).worktree
    const mountOf = (mountId: string, endpointId: string) => ({
      mountId,
      projectId: 'ws-1',
      name: mountId,
      sortOrder: 0,
      endpointId,
      targetId: `target-${mountId}`,
      rootPath: '/repo',
      rootUri: 'file:///repo',
      createdAt: '',
      updatedAt: '',
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const mountListResult = () => ({
      projectId: 'ws-1',
      mounts: [
        mountOf('mount-1', options.endpointId),
        mountOf('mount-other', options.endpointId === 'local' ? 'worker-1' : 'local'),
      ],
    })
    const answers: Record<string, () => unknown> = {
      'gitWorktree.listBranchesInMount': () => worktreeApi.listBranches(),
      'gitWorktree.listWorktreesInMount': () => worktreeApi.listWorktrees(),
      'gitWorktree.statusSummaryInMount': () => worktreeApi.statusSummary(),
      'gitWorktree.createInMount': () => create(),
      'mount.list': () => {
        if (options.mountList === 'reject') {
          throw new Error('Worker unreachable')
        }
        if (options.mountList === 'hang') {
          return new Promise(() => undefined)
        }
        if (options.mountList === 'gate') {
          return gate.then(mountListResult)
        }
        return mountListResult()
      },
    }
    const invoke = vi.fn(async (request: { id: string }) => answers[request.id]())
    ;(window.opencoveApi as unknown as Record<string, unknown>).controlSurface = { invoke }
    const spaces = createSpaces('/repo').map(space => ({
      ...space,
      targetMountId: 'mount-1',
    }))
    const windowProps = {
      spaceId: 'space-1',
      workspaceId: 'ws-1',
      initialViewMode: 'create' as const,
      nodes: createNodes(),
      workspacePath: '/repo',
      worktreesRoot: '.opencove/worktrees',
      agentSettings: DEFAULT_AGENT_SETTINGS,
      onClose: options.onClose,
      onUpdateSpaceDirectory: options.onUpdateSpaceDirectory,
      getBlockingNodes: () => ({ agentNodeIds: [], terminalNodeIds: [] }),
      closeNodesById: async () => undefined,
    }
    const view = render(<SpaceWorktreeWindow {...windowProps} spaces={spaces} />)
    options.rerenderSpaces?.(next => {
      view.rerender(<SpaceWorktreeWindow {...windowProps} spaces={next} />)
    })

    await waitFor(() => {
      expect(screen.getByTestId('space-worktree-create')).not.toBeDisabled()
    })

    fireEvent.click(screen.getByTestId('space-worktree-mode-existing'))
    fireEvent.click(screen.getByTestId('space-worktree-existing-branch-trigger'))
    const existingBranchOption = screen
      .getAllByRole('option')
      .find(option => option.textContent?.includes('feature/existing'))
    expect(existingBranchOption).toBeTruthy()
    fireEvent.click(existingBranchOption as HTMLElement)
    fireEvent.click(screen.getByTestId('space-worktree-create'))
    return { create, invoke, spaces, release }
  }

  it.each([
    ['local', 'local', { targetMountId: null, renameSpaceTo: 'feature/existing' }],
    ['remote', 'worker-1', { renameSpaceTo: 'feature/existing' }],
  ] as const)(
    'binds an existing branch checked out outside the project root on a %s mount',
    async (_kind, endpointId, expectedOptions) => {
      const onClose = vi.fn()
      const onUpdateSpaceDirectory = vi.fn()
      const { create, invoke } = await bindExistingBranchOutsideRoot({
        endpointId,
        mountList: 'answer',
        onUpdateSpaceDirectory,
        onClose,
      })

      await waitFor(() => {
        expect(create).toHaveBeenCalledTimes(1)
        expect(onUpdateSpaceDirectory).toHaveBeenCalledWith(
          'space-1',
          '/external/worktrees/feature-existing',
          expectedOptions,
        )
        expect(onClose).toHaveBeenCalledTimes(1)
      })
      // N2: the exact request the Worker receives: the mount, where worktrees go and which branch.
      expect(invoke).toHaveBeenCalledWith({
        kind: 'command',
        id: 'gitWorktree.createInMount',
        payload: {
          mountId: 'mount-1',
          worktreesRootUri: 'file:///repo/.opencove/worktrees',
          branchMode: { kind: 'existing', name: 'feature/existing' },
        },
      })
    },
  )

  // T3: a mount list that cannot be read clears nothing, whatever the binding is.
  it.each([
    ['local', 'local'],
    ['remote', 'worker-1'],
  ])('a failed mount.list clears nothing for a %s-bound Space', async (_kind, endpointId) => {
    const onClose = vi.fn()
    const onUpdateSpaceDirectory = vi.fn()
    await bindExistingBranchOutsideRoot({
      endpointId,
      mountList: 'reject',
      onUpdateSpaceDirectory,
      onClose,
    })

    await waitFor(() => {
      expect(onUpdateSpaceDirectory).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
    expect(onUpdateSpaceDirectory).toHaveBeenCalledWith(
      'space-1',
      '/external/worktrees/feature-existing',
      { renameSpaceTo: 'feature/existing' },
    )
    expect(onUpdateSpaceDirectory.mock.calls[0][2]).not.toHaveProperty('targetMountId')
  })

  // B6: a mount.list that never answers must not strand a worktree that was already created.
  it('a hung mount.list still moves the Space and closes the window, clearing nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const onClose = vi.fn()
      const onUpdateSpaceDirectory = vi.fn()
      await bindExistingBranchOutsideRoot({
        endpointId: 'local',
        mountList: 'hang',
        onUpdateSpaceDirectory,
        onClose,
      })
      await waitFor(() => {
        expect(screen.queryByTestId('space-worktree-create')).not.toBeInTheDocument()
      })
      await vi.advanceTimersByTimeAsync(30_000)

      await waitFor(() => {
        expect(onUpdateSpaceDirectory).toHaveBeenCalledTimes(1)
        expect(onClose).toHaveBeenCalledTimes(1)
      })
      expect(onUpdateSpaceDirectory.mock.calls[0][2]).not.toHaveProperty('targetMountId')
    } finally {
      vi.useRealTimers()
    }
  })

  // B6: the Space is read after the wait, not from before it. While the mount list is pending the
  // Space moved to a Worker mount, so the local clearing decided before the wait must not apply.
  it('decides on the Space as it is after the mount.list wait', async () => {
    const onClose = vi.fn()
    const onUpdateSpaceDirectory = vi.fn()
    let rebind: (spaces: ReturnType<typeof createSpaces>) => void = () => undefined
    const { invoke, release, spaces } = await bindExistingBranchOutsideRoot({
      endpointId: 'local',
      mountList: 'gate',
      onUpdateSpaceDirectory,
      onClose,
      rerenderSpaces: rerender => {
        rebind = rerender
      },
    })
    await waitFor(() => {
      expect(invoke.mock.calls.some(([request]) => request.id === 'mount.list')).toBe(true)
    })

    rebind(spaces.map(space => ({ ...space, targetMountId: 'mount-other' })))
    release()

    await waitFor(() => {
      expect(onUpdateSpaceDirectory).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
    expect(onUpdateSpaceDirectory.mock.calls[0][2]).not.toHaveProperty('targetMountId')
  })

  it('surfaces an actionable error when creating a worktree in a repo with no commits', async () => {
    installWorktreeApi({
      create: vi.fn(async () => {
        throw createAppError('worktree.repo_has_no_commits')
      }),
    })

    const onClose = vi.fn()
    const onUpdateSpaceDirectory = vi.fn()

    render(
      <SpaceWorktreeWindow
        spaceId="space-1"
        workspaceId="ws-1"
        initialViewMode="create"
        spaces={createSpaces('/repo')}
        nodes={createNodes()}
        workspacePath="/repo"
        worktreesRoot=".opencove/worktrees"
        agentSettings={DEFAULT_AGENT_SETTINGS}
        onClose={onClose}
        onUpdateSpaceDirectory={onUpdateSpaceDirectory}
        getBlockingNodes={() => ({ agentNodeIds: [], terminalNodeIds: [] })}
        closeNodesById={async () => undefined}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('space-worktree-create')).not.toBeDisabled()
    })

    fireEvent.change(screen.getByTestId('space-worktree-branch-name'), {
      target: { value: 'space/demo' },
    })
    fireEvent.click(screen.getByTestId('space-worktree-create'))

    expect(await screen.findByText(/no commits yet/i)).toBeVisible()
    expect(onUpdateSpaceDirectory).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
