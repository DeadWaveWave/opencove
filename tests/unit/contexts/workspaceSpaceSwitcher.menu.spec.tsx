import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CanvasStoreTestProvider,
  renderWithCanvasStore,
} from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { WorkspaceSpaceRegionsOverlay } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceRegionsOverlay'
import '@app/renderer/shell/store/useAppStore'

vi.mock('@xyflow/react', () => {
  return {
    ViewportPortal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useReactFlow: () => ({
      screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getZoom: () => 1,
    }),
    useStore: (selector: (state: unknown) => unknown) => selector({}),
  }
})

// The overlay reads its actions from the canvas commands (S9 of #647): stub commands unless a case
// asserts on a call.
const defaultCommands = createCanvasCommandsStub()

function withCommands(ui: React.ReactElement, commands = defaultCommands): React.ReactElement {
  return <CanvasCommandsProvider commands={commands}>{ui}</CanvasCommandsProvider>
}

function renderOverlay(
  ui: React.ReactElement,
  commands = defaultCommands,
): ReturnType<typeof render> {
  return render(ui, {
    wrapper: ({ children }) => (
      <CanvasStoreTestProvider>{withCommands(<>{children}</>, commands)}</CanvasStoreTestProvider>
    ),
  })
}

describe('WorkspaceSpaceRegionsOverlay space actions', () => {
  afterEach(() => {
    delete (window as unknown as { opencoveApi?: unknown }).opencoveApi
  })

  it('opens the space action menu via the ... pill', () => {
    const commands = createCanvasCommandsStub()

    renderOverlay(
      <WorkspaceSpaceRegionsOverlay
        workspacePath="/tmp"
        spaceVisuals={[
          {
            id: 'space-1',
            name: 'Infra',
            directoryPath: '/tmp',
            rect: { x: 0, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
        ]}
        spaceFramePreview={null}
      />,
      commands,
    )

    fireEvent.click(screen.getByTestId('workspace-space-menu-space-1'))
    expect(commands.spaces.openActionMenu).toHaveBeenCalledWith(
      'space-1',
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
      }),
    )
  })

  it('locks only the space with a submitted operation', () => {
    const view = (
      <WorkspaceSpaceRegionsOverlay
        workspacePath="/tmp"
        spaceVisuals={[
          {
            id: 'space-1',
            name: 'Infra',
            directoryPath: '/tmp/infra',
            rect: { x: 0, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
          {
            id: 'space-2',
            name: 'Docs',
            directoryPath: '/tmp/docs',
            rect: { x: 240, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
        ]}
        busyOperationBySpaceId={new Map([['space-1', 'Creating worktree…']])}
        spaceFramePreview={null}
      />
    )
    const { rerender } = renderOverlay(view)

    expect(screen.getByTestId('workspace-space-operation-space-1')).toHaveTextContent(
      'Creating worktree…',
    )
    expect(screen.queryByTestId('workspace-space-operation-space-2')).not.toBeInTheDocument()
    const firstOverlay = screen.getByTestId('workspace-space-operation-space-1')
    expect(firstOverlay.closest('.workspace-space-region')).toBeNull()
    expect(firstOverlay).toHaveStyle({ left: '0px', top: '0px', width: '200px', height: '160px' })

    rerender(
      React.cloneElement(view, {
        busyOperationBySpaceId: new Map([
          ['space-1', 'Archiving Space…'],
          ['space-2', 'Renaming branch…'],
        ]),
        spaceFramePreview: new Map([['space-2', { x: 260, y: 20, width: 220, height: 180 }]]),
      }),
    )
    const secondOverlay = screen.getByTestId('workspace-space-operation-space-2')
    expect(secondOverlay.closest('.workspace-space-region')).toBeNull()
    expect(secondOverlay).toHaveStyle({
      left: '260px',
      top: '20px',
      width: '220px',
      height: '180px',
    })
    expect(firstOverlay).toHaveTextContent('Archiving Space…')

    rerender(
      React.cloneElement(view, {
        busyOperationBySpaceId: new Map([['space-2', 'Renaming branch…']]),
      }),
    )
    expect(screen.queryByTestId('workspace-space-operation-space-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('workspace-space-operation-space-2')).toHaveTextContent(
      'Renaming branch…',
    )

    rerender(React.cloneElement(view, { busyOperationBySpaceId: new Map() }))
    expect(screen.queryAllByRole('status')).toHaveLength(0)
  })

  it('focuses the rename input and selects its whole text when a rename starts', async () => {
    const { commands } = renderWithCanvasStore(
      withCommands(
        <WorkspaceSpaceRegionsOverlay
          workspacePath="/tmp"
          spaceVisuals={[
            {
              id: 'space-1',
              name: 'Infra',
              directoryPath: '/tmp',
              rect: { x: 0, y: 0, width: 200, height: 160 },
              hasExplicitRect: true,
            },
          ]}
          spaceFramePreview={null}
        />,
      ),
    )

    act(() => commands.startSpaceRename('space-1', 'Infra'))

    const input = screen.getByTestId('workspace-space-label-input-space-1') as HTMLInputElement
    await waitFor(() => {
      expect(document.activeElement).toBe(input)
    })
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
  })

  it('keeps rename input mouse placement events away from the canvas', () => {
    const stub = createCanvasCommandsStub()
    const wrapperMouseDown = vi.fn()

    const { commands } = renderWithCanvasStore(
      withCommands(
        <div onMouseDown={wrapperMouseDown}>
          <WorkspaceSpaceRegionsOverlay
            workspacePath="/tmp"
            spaceVisuals={[
              {
                id: 'space-1',
                name: 'Infra',
                directoryPath: '/tmp',
                rect: { x: 0, y: 0, width: 200, height: 160 },
                hasExplicitRect: true,
              },
            ]}
            spaceFramePreview={null}
          />
        </div>,
        stub,
      ),
    )
    act(() => commands.startSpaceRename('space-1', 'Infra'))

    const input = screen.getByTestId('workspace-space-label-input-space-1')
    expect(input).toHaveClass('nodrag')
    expect(input).toHaveClass('nopan')

    fireEvent.mouseDown(input)

    expect(wrapperMouseDown).not.toHaveBeenCalled()
    expect(stub.spaces.dragHandlePointerDown).not.toHaveBeenCalled()
  })

  it('shows the branch badge when bound to a git worktree', async () => {
    const listWorktrees = vi.fn(async () => {
      return {
        worktrees: [
          {
            path: '/tmp/repo/.opencove/worktrees/wt-infra',
            head: '69a0358e3f7d88f1d8af8ff302d8b69bcd1b4d45',
            branch: 'feat/infra-pill',
          },
        ],
      }
    })

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        worktree: {
          listWorktrees,
          renameBranch: vi.fn(async () => undefined),
        },
      },
    })

    renderOverlay(
      <WorkspaceSpaceRegionsOverlay
        workspacePath="/tmp/repo"
        spaceVisuals={[
          {
            id: 'space-1',
            name: 'Infra',
            directoryPath: '/tmp/repo/.opencove/worktrees/wt-infra',
            rect: { x: 0, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
        ]}
        spaceFramePreview={null}
      />,
    )

    await waitFor(() => {
      expect(listWorktrees).toHaveBeenCalledWith({ repoPath: '/tmp/repo' })
    })

    expect(screen.getByTestId('workspace-space-label-space-1')).toBeInTheDocument()
    expect(
      await screen.findByTestId('workspace-space-worktree-branch-space-1'),
    ).toHaveAccessibleName('Branch feat/infra-pill')
    expect(screen.getByTestId('workspace-space-worktree-branch-space-1')).toHaveTextContent(
      'feat/infra-pill',
    )
  })

  it('renames the bound branch after confirmation', async () => {
    let branchName = 'feat/infra-pill'
    const listWorktrees = vi.fn(async () => {
      return {
        worktrees: [
          {
            path: '/tmp/repo/.opencove/worktrees/wt-infra',
            head: '69a0358e3f7d88f1d8af8ff302d8b69bcd1b4d45',
            branch: branchName,
          },
        ],
      }
    })
    const renameBranch = vi.fn(async ({ nextName }: { nextName: string }) => {
      branchName = nextName
    })

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        worktree: {
          listWorktrees,
          renameBranch,
        },
      },
    })

    renderOverlay(
      <WorkspaceSpaceRegionsOverlay
        workspacePath="/tmp/repo"
        spaceVisuals={[
          {
            id: 'space-1',
            name: 'Infra',
            directoryPath: '/tmp/repo/.opencove/worktrees/wt-infra',
            rect: { x: 0, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
        ]}
        spaceFramePreview={null}
      />,
    )

    const branchBadge = await screen.findByTestId('workspace-space-worktree-branch-space-1')
    vi.spyOn(branchBadge, 'getBoundingClientRect').mockReturnValue({
      x: 120,
      y: 40,
      left: 120,
      top: 40,
      right: 260,
      bottom: 64,
      width: 140,
      height: 24,
      toJSON: () => ({}),
    })
    fireEvent.click(branchBadge)
    const renameDialog = await screen.findByTestId('workspace-space-branch-rename-dialog')
    expect(renameDialog).toBeVisible()
    expect(renameDialog).toHaveAttribute('aria-modal', 'false')
    expect(renameDialog).toHaveStyle({ left: '120px', top: '70px' })
    expect(document.querySelector('.workspace-space-branch-rename-backdrop')).toBeNull()

    fireEvent.change(screen.getByTestId('workspace-space-branch-rename-input'), {
      target: { value: 'feat/infra-next' },
    })
    fireEvent.click(screen.getByTestId('workspace-space-branch-rename-submit'))

    await waitFor(() => {
      expect(renameBranch).toHaveBeenCalledWith({
        repoPath: '/tmp/repo',
        worktreePath: '/tmp/repo/.opencove/worktrees/wt-infra',
        currentName: 'feat/infra-pill',
        nextName: 'feat/infra-next',
      })
    })

    await waitFor(() => {
      expect(screen.getByTestId('workspace-space-worktree-branch-space-1')).toHaveTextContent(
        'feat/infra-next',
      )
    })
  })

  it('validates unsupported branch names before renaming', async () => {
    const renameBranch = vi.fn(async () => undefined)

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        worktree: {
          listWorktrees: vi.fn(async () => ({
            worktrees: [
              {
                path: '/tmp/repo/.opencove/worktrees/wt-infra',
                head: '69a0358e3f7d88f1d8af8ff302d8b69bcd1b4d45',
                branch: 'feat/infra-pill',
              },
            ],
          })),
          renameBranch,
        },
      },
    })

    renderOverlay(
      <WorkspaceSpaceRegionsOverlay
        workspacePath="/tmp/repo"
        spaceVisuals={[
          {
            id: 'space-1',
            name: 'Infra',
            directoryPath: '/tmp/repo/.opencove/worktrees/wt-infra',
            rect: { x: 0, y: 0, width: 200, height: 160 },
            hasExplicitRect: true,
          },
        ]}
        spaceFramePreview={null}
      />,
    )

    fireEvent.click(await screen.findByTestId('workspace-space-worktree-branch-space-1'))
    fireEvent.change(screen.getByTestId('workspace-space-branch-rename-input'), {
      target: { value: 'bad name' },
    })
    fireEvent.click(screen.getByTestId('workspace-space-branch-rename-submit'))

    expect(await screen.findByText('Branch name contains unsupported characters.')).toBeVisible()
    expect(renameBranch).not.toHaveBeenCalled()
  })

  it('does not reselect the rename input while typing', async () => {
    const selectSpy = vi
      .spyOn(HTMLInputElement.prototype, 'select')
      .mockImplementation(() => undefined)
    const focusSpy = vi
      .spyOn(HTMLInputElement.prototype, 'focus')
      .mockImplementation(() => undefined)

    try {
      Object.defineProperty(window, 'opencoveApi', {
        configurable: true,
        writable: true,
        value: {
          worktree: {
            listWorktrees: vi.fn(async () => ({
              worktrees: [
                {
                  path: '/tmp/repo/.opencove/worktrees/wt-infra',
                  head: '69a0358e3f7d88f1d8af8ff302d8b69bcd1b4d45',
                  branch: 'feat/infra-pill',
                },
              ],
            })),
            renameBranch: vi.fn(async () => undefined),
          },
        },
      })

      renderOverlay(
        <WorkspaceSpaceRegionsOverlay
          workspacePath="/tmp/repo"
          spaceVisuals={[
            {
              id: 'space-1',
              name: 'Infra',
              directoryPath: '/tmp/repo/.opencove/worktrees/wt-infra',
              rect: { x: 0, y: 0, width: 200, height: 160 },
              hasExplicitRect: true,
            },
          ]}
          spaceFramePreview={null}
        />,
      )

      fireEvent.click(await screen.findByTestId('workspace-space-worktree-branch-space-1'))
      expect(await screen.findByTestId('workspace-space-branch-rename-dialog')).toBeVisible()

      await waitFor(() => {
        expect(focusSpy).toHaveBeenCalledTimes(1)
        expect(selectSpy).toHaveBeenCalledTimes(1)
      })

      const input = screen.getByTestId('workspace-space-branch-rename-input')
      fireEvent.change(input, { target: { value: 'f' } })

      await waitFor(() => {
        expect(selectSpy).toHaveBeenCalledTimes(1)
      })
    } finally {
      focusSpy.mockRestore()
      selectSpy.mockRestore()
    }
  })
})
