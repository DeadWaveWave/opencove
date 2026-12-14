import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentNode as BareDocumentNode } from '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode'
import { DocumentMarkdownRendererContext } from '../../../src/contexts/workspace/presentation/renderer/components/DocumentNode.markdownRenderer'
import { PluginReadme } from '../../../src/contexts/plugins/presentation/renderer/PluginReadme'
import {
  isMarkdownDocumentUri,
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
    DocumentNodeMonacoEditor: () => <div data-testid="editor" />,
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
