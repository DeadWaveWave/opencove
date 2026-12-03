import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { WorkspaceSpaceExplorerOverlay } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlay'

// #888: the explorer overlay reads through the resolved binding, never through the id the Space
// stores, and shows nothing to read until the binding is resolved.

const binding = vi.hoisted(() => ({
  current: { status: 'resolving' } as
    | { status: 'resolving' }
    | { status: 'ready'; mountId: string | null; remoteMount: boolean },
  rebind: vi.fn(),
  updateSpaces: vi.fn(),
  hookArgs: null as null | { commitSpaceRepair: (recipe: unknown) => void },
}))

vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({ transform: [0, 0, 1], width: 1600, height: 1200 }),
}))
vi.mock('../../../src/app/renderer/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext', () => ({
  useCanvasDocumentCommands: () => ({ updateSpaces: binding.updateSpaces }),
}))
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useExplorerMountBinding',
  () => ({
    useExplorerMountBinding: (args: { commitSpaceRepair: (recipe: unknown) => void }) => {
      binding.hookArgs = args
      return { binding: binding.current, rebind: binding.rebind }
    },
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlayBody',
  () => ({
    WorkspaceSpaceExplorerOverlayBody: (props: {
      rootUri: string | null
      mountId: string | null
      remoteMount?: boolean
      onRebind?: () => void
    }) => (
      <div
        data-testid="body"
        data-root={props.rootUri ?? ''}
        data-mount={props.mountId ?? 'none'}
        data-remote={String(props.remoteMount)}
      >
        <button type="button" onClick={props.onRebind}>
          rebind
        </button>
      </div>
    ),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/shared/NodeResizeHandles',
  () => ({ NodeResizeHandles: () => null }),
)

const space = {
  id: 'space-1',
  name: 'Space',
  directoryPath: '/outside/dir',
  targetMountId: 'mount-stored',
  labelColor: null,
  nodeIds: [],
  rect: { x: 0, y: 0, width: 1200, height: 800 },
} as WorkspaceSpaceState

function renderOverlay() {
  return render(
    <WorkspaceSpaceExplorerOverlay
      workspaceId="workspace-1"
      workspacePath="/repo"
      space={space}
      spaceId={space.id}
      spaceName={space.name}
      targetMountId="mount-stored"
      directoryPath="/outside/dir"
      rect={space.rect!}
      agentSettings={{ standardWindowSizeBucket: 'regular', defaultProvider: 'codex' } as never}
      explorerClipboard={null}
      setExplorerClipboard={vi.fn()}
      findBlockingOpenDocument={() => null}
      onClose={vi.fn()}
      onPreviewFile={vi.fn()}
      onOpenFile={vi.fn()}
      onDismissQuickPreview={vi.fn()}
    />,
  )
}

describe('WorkspaceSpaceExplorerOverlay mount binding', () => {
  beforeEach(() => {
    binding.current = { status: 'resolving' }
    binding.rebind.mockClear()
    binding.updateSpaces.mockClear()
  })

  it('has nothing to read until the binding is resolved', () => {
    renderOverlay()
    expect(screen.getByTestId('body')).toHaveAttribute('data-root', '')
  })

  it('reads with no mount when the resolved binding has none, whatever id the Space stores', () => {
    binding.current = { status: 'ready', mountId: null, remoteMount: false }
    renderOverlay()
    expect(screen.getByTestId('body')).toHaveAttribute('data-mount', 'none')
    expect(screen.getByTestId('body')).toHaveAttribute('data-root', 'file:///outside/dir')
  })

  it('reads through a Worker mount and says it is remote', () => {
    binding.current = { status: 'ready', mountId: 'mount-w', remoteMount: true }
    renderOverlay()
    expect(screen.getByTestId('body')).toHaveAttribute('data-mount', 'mount-w')
    expect(screen.getByTestId('body')).toHaveAttribute('data-remote', 'true')
  })

  it('writes the repair of the explorer through the document commands, flushed', () => {
    renderOverlay()
    const recipe = vi.fn()
    binding.hookArgs?.commitSpaceRepair(recipe)
    expect(binding.updateSpaces).toHaveBeenCalledExactlyOnceWith(recipe, { flush: true })
  })

  it('resolves the binding again when the browser asks to rebind', () => {
    binding.current = { status: 'ready', mountId: null, remoteMount: false }
    renderOverlay()
    fireEvent.click(screen.getByRole('button', { name: 'rebind' }))
    expect(binding.rebind).toHaveBeenCalledTimes(1)
  })

  it('passes an unknown remoteness on to the browser', () => {
    binding.current = { status: 'ready', mountId: 'mount-stored', remoteMount: null }
    renderOverlay()
    expect(screen.getByTestId('body')).toHaveAttribute('data-remote', 'null')
  })
})
