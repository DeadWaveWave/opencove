import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { FileSystemEntry } from '../../../src/shared/contracts/dto'
import { useSpaceExplorerOverlayActions } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceExplorerOverlay.actions'

const rootUri = 'file:///project'
const docsUri = `${rootUri}/docs`
const docs: FileSystemEntry = { uri: docsUri, name: 'docs', kind: 'directory' }

function setup(expanded: string[]) {
  const toggleDirectory = vi.fn()
  const collapseDirectory = vi.fn()
  const expandDirectory = vi.fn()
  const selectEntry = vi.fn()
  const { result } = renderHook(() =>
    useSpaceExplorerOverlayActions({
      t: (key: string) => key,
      rootUri,
      findBlockingOpenDocument: () => null,
      onPreviewFile: vi.fn(),
      onOpenFile: vi.fn(),
      onDismissQuickPreview: vi.fn(),
      entriesByUri: new Map([[docsUri, docs]]),
      entryRows: [],
      expandedDirectoryUris: new Set(expanded),
      toggleDirectory,
      collapseDirectory,
      expandDirectory,
      selectedEntryUri: docsUri,
      selectEntry,
    } as never),
  )
  return { result, toggleDirectory, collapseDirectory, expandDirectory }
}

// The keyboard's "collapse" step can only collapse (S9 of #647): it names the directory it shuts, so
// a second call on a stale guard cannot open it again.
describe('collapse of the selected directory in the explorer', () => {
  it('shuts an open directory with the delete-only operation, never the toggle', () => {
    const { result, toggleDirectory, collapseDirectory } = setup([docsUri])

    act(() => result.current.collapseSelectionOrFocusParent())

    expect(collapseDirectory).toHaveBeenCalledExactlyOnceWith(docsUri)
    expect(toggleDirectory).not.toHaveBeenCalled()
  })
})
