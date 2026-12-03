import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stubOpencoveApi } from '../../support/agentRuntimeHarness'
import { renderExplorer, spaceAt } from '../../support/explorerDocumentsHarness'

// #821 item 4: the explorer's Space, its clipboard and its quick preview are the canvas store's
// `ui` slice, not state of the hook that `WorkspaceCanvasInner` calls. The hook keeps its commands
// and the private counter of its requests; the invariants (a preview only inside the open Space,
// closing clears it) are the store's, so the two dismiss effects the hook ran are gone.

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasNodeWriter',
  async importOriginal => {
    const { mockStableNodeWriter, writerPin } = await import('../../support/stableNodeWriter')
    return mockStableNodeWriter(await importOriginal<never>(), () => writerPin.stable)
  },
)
vi.mock('@app/renderer/i18n', () => {
  const translation = { t: (key: string) => key }
  return { useTranslation: () => translation }
})

const mocks = vi.hoisted(() => ({ preview: vi.fn() }))
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceExplorer.helpers',
  async importOriginal => ({
    ...(await importOriginal<object>()),
    resolveSpaceExplorerPreviewDisplay: (...args: unknown[]) => mocks.preview(...args),
  }),
)

const URI = 'file:///tmp/space-a/a.txt'

beforeEach(() => {
  mocks.preview.mockReset().mockResolvedValue({
    kind: 'document',
    naturalWidth: undefined,
    naturalHeight: undefined,
    size: { width: 300, height: 200 },
  })
  stubOpencoveApi({})
})

function mount() {
  return renderExplorer({
    a: { spaces: [spaceAt('space-a'), spaceAt('space-b')] },
  })
}

describe('the explorer hook and the ui slice', () => {
  it('returns commands only: the Space, the clipboard and the preview are not its state', () => {
    const { view } = mount()

    expect(Object.keys(view.result.current)).not.toContain('openExplorerSpaceId')
    expect(Object.keys(view.result.current)).not.toContain('explorerClipboard')
    expect(Object.keys(view.result.current)).not.toContain('quickPreview')
  })

  it('opens, toggles and closes through the slice, and trims the id', () => {
    const { view } = mount()

    act(() => view.result.current.openSpaceExplorer(' space-a '))
    expect(view.result.current.readUi().explorerSpaceId).toBe('space-a')

    act(() => view.result.current.toggleSpaceExplorer('space-b'))
    expect(view.result.current.readUi().explorerSpaceId).toBe('space-b')

    act(() => view.result.current.toggleSpaceExplorer('space-b'))
    expect(view.result.current.readUi().explorerSpaceId).toBeNull()

    act(() => view.result.current.openSpaceExplorer('   '))
    expect(view.result.current.readUi().explorerSpaceId).toBeNull()
  })

  it('stores the clipboard in the slice', () => {
    const { view } = mount()
    const item = { mode: 'copy', entry: { name: 'a.txt' } } as never

    act(() => view.result.current.setExplorerClipboard(item))

    expect(view.result.current.readUi().explorerClipboard).toBe(item)
  })

  it('shows a preview inside the open Space, and closing the explorer clears it', async () => {
    const { view } = mount()
    act(() => view.result.current.openSpaceExplorer('space-a'))

    await act(async () => view.result.current.previewFileInSpace('space-a', URI))
    await vi.waitFor(() => expect(view.result.current.readUi().quickPreview).not.toBeNull())
    expect(view.result.current.readUi().quickPreview?.spaceId).toBe('space-a')

    act(() => view.result.current.closeSpaceExplorer())

    expect(view.result.current.readUi().quickPreview).toBeNull()
  })

  it('clears the preview when the explorer opens another Space', async () => {
    const { view } = mount()
    act(() => view.result.current.openSpaceExplorer('space-a'))
    await act(async () => view.result.current.previewFileInSpace('space-a', URI))
    await vi.waitFor(() => expect(view.result.current.readUi().quickPreview).not.toBeNull())

    act(() => view.result.current.openSpaceExplorer('space-b'))

    expect(view.result.current.readUi().quickPreview).toBeNull()
  })

  it('shows no preview that resolves after the explorer closed', async () => {
    let resolve!: (value: unknown) => void
    mocks.preview.mockReturnValue(new Promise(done => (resolve = done)))
    const { view } = mount()
    act(() => view.result.current.openSpaceExplorer('space-a'))
    act(() => view.result.current.previewFileInSpace('space-a', URI))

    act(() => view.result.current.closeSpaceExplorer())
    await act(async () => {
      resolve({ kind: 'document', size: { width: 300, height: 200 } })
      await new Promise(done => setTimeout(done, 20))
    })

    expect(view.result.current.readUi().quickPreview).toBeNull()
  })

  it('shows no preview of a Space that is not the open one', async () => {
    const { view } = mount()
    act(() => view.result.current.openSpaceExplorer('space-a'))

    await act(async () => {
      view.result.current.previewFileInSpace('space-b', 'file:///tmp/space-b/a.txt')
      await new Promise(done => setTimeout(done, 20))
    })

    expect(view.result.current.readUi().quickPreview).toBeNull()
  })

  it('dismisses the preview and keeps the explorer open', async () => {
    const { view } = mount()
    act(() => view.result.current.openSpaceExplorer('space-a'))
    await act(async () => view.result.current.previewFileInSpace('space-a', URI))
    await vi.waitFor(() => expect(view.result.current.readUi().quickPreview).not.toBeNull())

    act(() => view.result.current.dismissQuickPreview())

    expect(view.result.current.readUi().quickPreview).toBeNull()
    expect(view.result.current.readUi().explorerSpaceId).toBe('space-a')
  })

  // The commands replace the dismiss effects the hook used to run: each one drops a request that
  // is still in flight, so a late result cannot show a preview of an explorer the user has left.
  describe('a preview request in flight is dropped by', () => {
    async function previewAfter(commands: (view: ReturnType<typeof mount>['view']) => void) {
      let resolve!: (value: unknown) => void
      mocks.preview.mockReturnValue(new Promise(done => (resolve = done)))
      const { view } = mount()
      act(() => view.result.current.openSpaceExplorer('space-a'))
      act(() => view.result.current.previewFileInSpace('space-a', URI))
      commands(view)
      await act(async () => {
        resolve({ kind: 'document', size: { width: 300, height: 200 } })
        await new Promise(done => setTimeout(done, 20))
      })
      return view.result.current.readUi().quickPreview
    }

    it('a toggle that closes the explorer and opens it again', async () => {
      expect(
        await previewAfter(view => {
          act(() => view.result.current.toggleSpaceExplorer('space-a'))
          act(() => view.result.current.toggleSpaceExplorer('space-a'))
        }),
      ).toBeNull()
    })

    it('opening another Space and coming back', async () => {
      expect(
        await previewAfter(view => {
          act(() => view.result.current.openSpaceExplorer('space-b'))
          act(() => view.result.current.openSpaceExplorer('space-a'))
        }),
      ).toBeNull()
    })

    it('a dismiss that keeps the explorer open', async () => {
      expect(
        await previewAfter(view => act(() => view.result.current.dismissQuickPreview())),
      ).toBeNull()
    })
  })
})
