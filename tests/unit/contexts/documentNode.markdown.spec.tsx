import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentNode as BareDocumentNode } from '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode'
import { DocumentMarkdownRendererContext } from '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode.markdownRenderer'
import { PluginReadme } from '../../../src/contexts/plugins/presentation/renderer/PluginReadme'
import {
  isMarkdownDocumentUri,
  MARKDOWN_PREVIEW_MAX_LENGTH,
  resolveMarkdownDocumentLink,
} from '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode.markdown'

const mocks = vi.hoisted(() => ({
  t: (key: string) => key,
  readFileText: vi.fn(),
}))
vi.mock('@app/renderer/i18n', () => ({ useTranslation: () => ({ t: mocks.t }) }))
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode.monaco',
  () => ({
    DocumentNodeMonacoEditor: ({
      content,
      onContentChange,
    }: {
      content: string
      onContentChange: (next: string) => void
    }) => (
      <textarea
        data-testid="editor"
        value={content}
        onChange={event => onContentChange(event.target.value)}
      />
    ),
  }),
)
vi.mock('../../../src/contexts/workspace/presentation/renderer/utils/nodeFrameResize', () => ({
  useNodeFrameResize: () => ({ draftFrame: null, handleResizePointerDown: vi.fn() }),
}))
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/utils/mountAwareFilesystemApi',
  () => ({
    resolveFilesystemApiForMount: () => ({
      stat: async ({ uri }: { uri: string }) => ({ uri, kind: 'file', sizeBytes: 10, mtimeMs: 1 }),
      readFileText: mocks.readFileText,
      writeFileText: vi.fn(),
    }),
  }),
)

const props = {
  nodeId: 'document-1',
  title: 'DECISIONS.md',
  uri: 'file:///repo/docs/DECISIONS.md',
  mountId: null,
  position: { x: 0, y: 0 },
  width: 500,
  height: 400,
  onClose: vi.fn(),
  onResize: vi.fn(),
}

function DocumentNode(nodeProps: React.ComponentProps<typeof BareDocumentNode>): React.JSX.Element {
  return (
    <DocumentMarkdownRendererContext.Provider value={PluginReadme}>
      <BareDocumentNode {...nodeProps} />
    </DocumentMarkdownRendererContext.Provider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { sync: { onStateUpdated: () => () => undefined } },
  })
  mocks.readFileText.mockResolvedValue({
    content: '# Decisions\n\nSee [the plan](../PLAN.md#scope) and [site](https://example.com).\n',
  })
})

describe('DocumentNode markdown preview', () => {
  it('recognises markdown files by extension', () => {
    expect(isMarkdownDocumentUri('file:///repo/README.md')).toBe(true)
    expect(isMarkdownDocumentUri('file:///repo/Notes.MARKDOWN')).toBe(true)
    expect(isMarkdownDocumentUri('file:///repo/readme.md.txt')).toBe(false)
    expect(isMarkdownDocumentUri('file:///repo/main.ts')).toBe(false)
  })

  it('resolves only relative links to other files', () => {
    const uri = 'file:///repo/docs/DECISIONS.md'
    expect(resolveMarkdownDocumentLink(uri, '../PLAN.md#scope')).toBe('file:///repo/PLAN.md')
    expect(resolveMarkdownDocumentLink(uri, 'a%20b.md')).toBe('file:///repo/docs/a%20b.md')
    expect(resolveMarkdownDocumentLink(uri, '#scope')).toBeNull()
    expect(resolveMarkdownDocumentLink(uri, 'DECISIONS.md#scope')).toBeNull()
    expect(resolveMarkdownDocumentLink(uri, 'https://example.com/x.md')).toBeNull()
    expect(resolveMarkdownDocumentLink(uri, '//example.com/x.md')).toBeNull()
    expect(resolveMarkdownDocumentLink(uri, 'javascript:alert(1)')).toBeNull()
  })

  it('renders markdown by default and switches to the source editor', async () => {
    render(<DocumentNode {...props} />)
    expect(await screen.findByRole('heading', { name: 'Decisions' })).toBeVisible()
    expect(screen.queryByTestId('editor')).toBeNull()

    fireEvent.click(screen.getByTestId('document-node-markdown-toggle'))
    expect(screen.getByTestId('editor')).toBeVisible()
    expect(screen.queryByTestId('document-node-markdown-preview')).toBeNull()

    fireEvent.click(screen.getByTestId('document-node-markdown-toggle'))
    expect(screen.getByRole('heading', { name: 'Decisions' })).toBeVisible()
  })

  it('opens relative links through the canvas and leaves external links alone', async () => {
    const onOpenLinkedDocument = vi.fn()
    render(<DocumentNode {...props} onOpenLinkedDocument={onOpenLinkedDocument} />)
    fireEvent.click(await screen.findByRole('link', { name: 'the plan' }))
    expect(onOpenLinkedDocument).toHaveBeenCalledWith('file:///repo/PLAN.md')
    expect(screen.getByRole('link', { name: 'site' })).toHaveAttribute('target', '_blank')
  })

  it('shows the source when a link targets a line, and acknowledges plain opens', async () => {
    const onNavigationApplied = vi.fn()
    const navigation = { requestId: 1, uri: props.uri, mountId: null }
    const { rerender } = render(
      <DocumentNode {...props} navigation={navigation} onNavigationApplied={onNavigationApplied} />,
    )
    await screen.findByRole('heading', { name: 'Decisions' })
    await waitFor(() => expect(onNavigationApplied).toHaveBeenCalledWith(1))

    rerender(
      <DocumentNode
        {...props}
        navigation={{ ...navigation, requestId: 2, line: 3 }}
        onNavigationApplied={onNavigationApplied}
      />,
    )
    expect(await screen.findByTestId('editor')).toBeVisible()
  })

  it('loads no images from a document and shows their alt text instead', async () => {
    mocks.readFileText.mockResolvedValue({
      content:
        '# Report\n\n![tracking pixel](https://example.com/p.png?d=secret)\n\n![local](./a.png)\n',
    })
    render(<DocumentNode {...props} />)
    expect(await screen.findByRole('heading', { name: 'Report' })).toBeVisible()
    expect(document.querySelector('[data-testid="document-node-markdown-preview"] img')).toBeNull()
    expect(screen.getByText('tracking pixel')).toBeVisible()
    expect(screen.getByText('local')).toBeVisible()
  })

  it('gives the renderer the same props while the window moves, and still opens the latest way', async () => {
    const Renderer = vi.fn(PluginReadme)
    const firstOpen = vi.fn()
    const latestOpen = vi.fn()
    const view = (x: number, onOpenLinkedDocument: (uri: string) => void) => (
      <DocumentMarkdownRendererContext.Provider value={Renderer}>
        <BareDocumentNode
          {...props}
          position={{ x, y: 0 }}
          onOpenLinkedDocument={onOpenLinkedDocument}
        />
      </DocumentMarkdownRendererContext.Provider>
    )
    const { rerender } = render(view(0, firstOpen))
    await screen.findByRole('heading', { name: 'Decisions' })
    const before = Renderer.mock.lastCall![0]
    const callCount = Renderer.mock.calls.length
    rerender(view(20, latestOpen))
    expect(Renderer.mock.calls.length).toBeGreaterThan(callCount)
    const after = Renderer.mock.lastCall![0]
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      expect(after[key], key).toBe(before[key])
    }
    fireEvent.click(screen.getByRole('link', { name: 'the plan' }))
    expect(latestOpen).toHaveBeenCalledWith('file:///repo/PLAN.md')
    expect(firstOpen).not.toHaveBeenCalled()
  })

  it('shows HTML as text, without its comments, and never as markup', async () => {
    mocks.readFileText.mockResolvedValue({
      content:
        '# Report\n\n<!-- hidden marker -->\n\n<details>\nInside details\n</details>\n\nUse <img src="https://example.com/p.png"> here\n',
    })
    render(<DocumentNode {...props} />)
    await screen.findByRole('heading', { name: 'Report' })
    const preview = screen.getByTestId('document-node-markdown-preview')
    expect(screen.getByText(/Inside details/)).toBeVisible()
    expect(preview).toHaveTextContent('Use <img src="https://example.com/p.png"> here')
    expect(preview).not.toHaveTextContent('hidden marker')
    expect(preview.querySelector('details, img')).toBeNull()
  })

  it('opens an empty file as source and keeps the editor while the user types', async () => {
    mocks.readFileText.mockResolvedValue({ content: '\n' })
    render(<DocumentNode {...props} />)
    const editor = await screen.findByTestId('editor')
    expect(screen.queryByTestId('document-node-markdown-toggle')).toBeNull()

    fireEvent.change(editor, { target: { value: '# New' } })
    expect(screen.getByTestId('editor')).toBe(editor)
    fireEvent.click(screen.getByTestId('document-node-markdown-toggle'))
    expect(screen.getByRole('heading', { name: 'New' })).toBeVisible()
  })

  it('opens text above the size limit as source', async () => {
    mocks.readFileText.mockResolvedValue({ content: 'a'.repeat(MARKDOWN_PREVIEW_MAX_LENGTH + 1) })
    render(<DocumentNode {...props} />)
    expect(await screen.findByTestId('editor')).toBeVisible()
    expect(screen.queryByTestId('document-node-markdown-toggle')).toBeNull()
  })

  it('names the scroll area and the button, and selects only the document text', async () => {
    render(<DocumentNode {...props} />)
    const preview = await screen.findByRole('region', {
      name: 'documentNode.markdownPreviewRegion',
    })
    expect(preview).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('button', { name: 'documentNode.markdownSource' })).not.toHaveAttribute(
      'aria-pressed',
    )

    preview.focus()
    expect(fireEvent.keyDown(preview, { key: 'a', ctrlKey: true })).toBe(false)
    expect(window.getSelection()?.toString()).toContain('Decisions')
    expect(window.getSelection()?.toString()).not.toContain('documentNode.')
  })

  it('opens markdown in the editor when no renderer is supplied', async () => {
    render(<BareDocumentNode {...props} />)
    expect(await screen.findByTestId('editor')).toBeVisible()
    expect(screen.queryByTestId('document-node-markdown-toggle')).toBeNull()
  })

  it('keeps the editor for other text files', async () => {
    mocks.readFileText.mockResolvedValue({ content: 'const a = 1\n' })
    render(<DocumentNode {...props} title="main.ts" uri="file:///repo/main.ts" />)
    expect(await screen.findByTestId('editor')).toBeVisible()
    expect(screen.queryByTestId('document-node-markdown-toggle')).toBeNull()
  })
})
