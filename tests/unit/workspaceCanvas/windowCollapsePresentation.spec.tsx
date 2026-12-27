import React, { useEffect } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeData } from '@contexts/workspace/presentation/renderer/types'
import { WindowCollapsePresentation } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WindowCollapsePresentation'
import {
  WorkspaceCollapseContext,
  type WorkspaceCollapseValue,
} from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseContext'
import { WindowCollapseButton } from '@contexts/workspace/presentation/renderer/components/shared/WindowCollapseButton'
import { CollapsedCard } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/CollapsedCard'
import { getCollapsedNodeSize } from '@contexts/workspace/domain/collapsedNodeGeometry'
import { WindowNodeContextMenuContext } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WindowNodeContextMenuContext'
import '@app/renderer/shell/store/useAppStore'

const nodeData = (overrides: Partial<TerminalNodeData> = {}): TerminalNodeData => ({
  sessionId: 'pty-1',
  title: 'Editor',
  width: 800,
  height: 600,
  kind: 'document',
  status: null,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  scrollback: null,
  agent: null,
  task: null,
  note: null,
  image: null,
  document: null,
  website: null,
  ...overrides,
})

const CARD = getCollapsedNodeSize()
const cardSize = { width: `${CARD.width}px`, height: `${CARD.height}px` }

const context = (): WorkspaceCollapseValue => ({
  workspaceId: 'project',
  nodes: [],
  spaces: [],
  collapsedNodeIds: {},
  collapsedSpaceIds: {},
  toggleNode: vi.fn(),
  revealNode: vi.fn(),
  collapseAndArrange: vi.fn(),
  undoArrange: vi.fn(),
  canUndoArrange: () => false,
})

afterEach(() => {
  vi.useRealTimers()
})

describe('window collapse presentation', () => {
  it.each([
    {
      kind: 'document' as const,
      title: 'package.json',
      document: { uri: 'file:///project/config/package.json' },
    },
    {
      kind: 'folder' as const,
      title: 'design',
      folder: {
        uri: 'file:///project/docs/design',
        rootUri: 'file:///project',
        viewMode: 'list' as const,
        expandedDirectoryUris: [],
      },
    },
  ])('shows a $kind card with its name and where it lives', entry => {
    const onExpand = vi.fn()
    const { container } = render(
      <CollapsedCard id="file-entry" data={nodeData(entry)} onExpand={onExpand} />,
    )
    const card = screen.getByTestId('collapsed-node-file-entry')
    expect(card).toHaveStyle(cardSize)
    expect(card.querySelector('[data-cove-node-kind-icon]')).toHaveAttribute(
      'data-cove-pixel-glyph',
      entry.kind,
    )
    expect(container.querySelector('.cove-collapsed-card__title')).toHaveTextContent(entry.title)
    expect(container.querySelector('.cove-collapsed-card__second')).toHaveTextContent(
      entry.kind === 'document' ? '/project/config' : '/project/docs/design',
    )
    expect(screen.getByTestId('node-expand')).toHaveAccessibleName(`Expand window: ${entry.title}`)
    expect(container.querySelector('button[aria-label*="Close"]')).toBeNull()
    fireEvent.click(screen.getByTestId('node-expand'))
    expect(onExpand).toHaveBeenCalledOnce()
  })

  it('retains runtime mount, editor state and full geometry across node and Space collapse', () => {
    const mounted = vi.fn()
    const disposed = vi.fn()
    function Runtime() {
      useEffect(() => {
        mounted()
        return disposed
      }, [])
      return <textarea aria-label="Draft" defaultValue="unsaved content" />
    }
    const value = context()
    const view = (collapsed: boolean, spaceHidden = false) => (
      <WorkspaceCollapseContext.Provider value={value}>
        <WindowCollapsePresentation
          id="document"
          data={nodeData({ collapsePresentation: { collapsed, spaceHidden } })}
        >
          <Runtime />
        </WindowCollapsePresentation>
      </WorkspaceCollapseContext.Provider>
    )
    const { container, rerender } = render(view(false))
    const editor = screen.getByRole('textbox')
    fireEvent.change(editor, { target: { value: 'keep my changes' } })
    rerender(view(true))
    const runtime = container.querySelector('.cove-node-presentation__runtime')
    expect(runtime).toHaveStyle({ width: '800px', height: '600px' })
    expect(runtime).toHaveAttribute('inert')
    expect(runtime).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('collapsed-node-document')).toBeInTheDocument()
    rerender(view(true, true))
    expect(screen.queryByTestId('collapsed-node-document')).not.toBeInTheDocument()
    expect(runtime).toHaveStyle({ width: '800px', height: '600px' })
    rerender(view(false))
    expect(screen.getByRole('textbox')).toBe(editor)
    expect(editor).toHaveValue('keep my changes')
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(disposed).not.toHaveBeenCalled()
  })

  it('uses the original close guard and reveals a dirty document before its prompt', () => {
    const order: string[] = []
    const value = context()
    vi.mocked(value.toggleNode).mockImplementation(() => {
      order.push('expand')
    })
    const guardedClose = vi.fn(() => order.push('prompt'))
    const openMenu = vi.fn()
    render(
      <WorkspaceCollapseContext.Provider value={value}>
        <WindowNodeContextMenuContext.Provider value={openMenu}>
          <WindowCollapsePresentation
            id="document"
            data={nodeData({ collapsePresentation: { collapsed: true, spaceHidden: false } })}
          >
            <WindowCollapseButton onClose={guardedClose} revealBeforeClose />
          </WindowCollapsePresentation>
        </WindowNodeContextMenuContext.Provider>
      </WorkspaceCollapseContext.Provider>,
    )
    fireEvent.contextMenu(screen.getByTestId('node-expand'))
    expect(openMenu).toHaveBeenCalledOnce()
    expect(openMenu.mock.calls[0][0]).toMatchObject({ nodeId: 'document' })
    act(() => openMenu.mock.calls[0][0].closeWindow())
    expect(order).toEqual(['expand', 'prompt'])
    expect(guardedClose).toHaveBeenCalledTimes(1)
    // The card toolbar's close takes the same guarded path.
    fireEvent.click(screen.getByRole('button', { name: 'Close window' }))
    expect(order).toEqual(['expand', 'prompt', 'expand', 'prompt'])
    expect(guardedClose).toHaveBeenCalledTimes(2)
  })

  it('opens a card with one click or keyboard but does not open after dragging or shift selection', () => {
    const value = context()
    const toggleSelection = vi.fn()
    render(
      <WorkspaceCollapseContext.Provider value={value}>
        <WindowCollapsePresentation
          id="document"
          onToggleSelection={toggleSelection}
          data={nodeData({ collapsePresentation: { collapsed: true, spaceHidden: false } })}
        >
          <textarea aria-label="Draft" />
        </WindowCollapsePresentation>
      </WorkspaceCollapseContext.Provider>,
    )
    const icon = screen.getByTestId('node-expand')
    expect(icon).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(icon)
    fireEvent.keyDown(icon, { key: 'Enter' })
    fireEvent.keyDown(icon, { key: ' ' })
    expect(value.toggleNode).toHaveBeenCalledTimes(3)
    fireEvent.click(icon, { shiftKey: true })
    expect(toggleSelection).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(icon, { clientX: 10, clientY: 10 })
    fireEvent.click(icon, { clientX: 60, clientY: 10 })
    expect(value.toggleNode).toHaveBeenCalledTimes(3)
  })

  it('stops pixel work animation for degraded and restoring Agent observations', () => {
    const data = nodeData({
      kind: 'agent',
      status: 'running',
      agentRuntimeObservation: {
        status: 'running',
        source: 'codex_hook',
        hookInstallState: 'installed',
        degraded: false,
      },
      agent: {
        provider: 'codex',
        prompt: '',
        model: null,
        effectiveModel: null,
        launchMode: 'new',
        resumeSessionId: 'verified',
        executionDirectory: '/project',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: null,
        expectedDirectory: null,
      },
    })
    const view = (value: TerminalNodeData) => (
      <CollapsedCard id="agent" data={value} onExpand={vi.fn()} />
    )
    const { rerender } = render(view(data))
    const icon = screen.getByTestId('collapsed-node-agent')
    expect(icon).toHaveAttribute('data-animated', 'true')
    expect(icon).toHaveAttribute('data-status', 'working')
    expect(icon.querySelector('[data-card-motion="think"]')).not.toBeNull()
    expect(icon.querySelector('.cove-collapsed-card__status')).toHaveTextContent('Working')
    expect(screen.getByTestId('node-expand')).toHaveAttribute('aria-description', 'Working')
    const mark = icon.querySelector('[data-cove-node-kind-icon="agent"]')
    expect(mark).toHaveAttribute('data-agent-provider', 'codex')
    expect(mark).not.toHaveAttribute('data-cove-pixel-glyph')
    rerender(
      view({
        ...data,
        agentRuntimeObservation: { ...data.agentRuntimeObservation!, degraded: true },
      }),
    )
    expect(icon).not.toHaveAttribute('data-animated')
    expect(icon.querySelector('canvas')).toBeNull()
    rerender(view({ ...data, status: 'restoring' }))
    expect(icon).not.toHaveAttribute('data-animated')
  })

  it('keeps inactive compact chrome mounted without exposing a drag handle or active controls', () => {
    const onExpand = vi.fn()
    const view = (active: boolean) => (
      <CollapsedCard
        id="inactive"
        data={nodeData()}
        active={active}
        onExpand={onExpand}
        onClose={vi.fn()}
      />
    )
    const { container, rerender } = render(view(false))
    const launch = screen.getByTestId('node-expand')
    const icon = container.querySelector('.cove-collapsed-card__slot')
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close window' })).toBeNull()
    expect(container.querySelectorAll('[data-node-drag-handle=true]')).toHaveLength(0)
    expect(launch).toHaveAttribute('tabindex', '-1')
    expect(launch).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(launch)
    fireEvent.keyDown(launch, { key: 'Enter' })
    expect(onExpand).not.toHaveBeenCalled()

    rerender(view(true))
    expect(container.querySelector('.cove-collapsed-card__slot')).toBe(icon)
    expect(container.querySelectorAll('[data-node-drag-handle=true]')).toHaveLength(1)
    expect(launch).toHaveAttribute('tabindex', '0')
    expect(launch).not.toHaveAttribute('aria-disabled')
    // The toolbar is there for a card selected alone; CSS shows it, it never starts a drag.
    const close = screen.getByRole('button', { name: 'Close window' })
    expect(close.closest('[data-node-drag-handle]')).toBeNull()
    expect(close).toHaveClass('nodrag')
    fireEvent.click(launch)
    expect(onExpand).toHaveBeenCalledOnce()

    rerender(view(false))
    expect(container.querySelectorAll('[data-node-drag-handle=true]')).toHaveLength(0)
  })
})

describe('collapsed Agent presentation', () => {
  const agent = nodeData({
    kind: 'agent',
    status: 'running',
    startedAt: '2026-09-19T00:00:00.000Z',
    agent: {
      provider: 'codex',
      prompt: '',
      model: null,
      effectiveModel: null,
      launchMode: 'new',
      resumeSessionId: 'codex-1',
      executionDirectory: '/project',
      expectedDirectory: null,
      directoryMode: 'workspace',
      customDirectory: null,
      shouldCreateDirectory: false,
      taskId: null,
    },
  })

  it('shows the Agent card from its observation without polling Agent messages', async () => {
    vi.useFakeTimers()
    const readLastMessage = vi.fn(async () => ({ message: 'Latest runtime progress' }))
    window.opencoveApi = { agent: { readLastMessage } } as never
    const value = context()
    render(
      <WorkspaceCollapseContext.Provider value={value}>
        <WindowCollapsePresentation
          id="agent"
          data={{ ...agent, collapsePresentation: { collapsed: true, spaceHidden: false } }}
        >
          <textarea aria-label="Agent runtime" defaultValue="Runtime stays mounted" />
        </WindowCollapsePresentation>
      </WorkspaceCollapseContext.Provider>,
    )
    const icon = screen.getByTestId('collapsed-node-agent')
    expect(icon).toHaveStyle(cardSize)
    expect(icon).not.toHaveTextContent('Latest runtime progress')
    expect(icon).toHaveAttribute('data-status', 'working')
    expect(icon.querySelector('.cove-collapsed-card__second')).toHaveTextContent('/project')
    expect(screen.getByTestId('node-expand')).toHaveAttribute('aria-description', 'Working')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(readLastMessage).not.toHaveBeenCalled()
  })
})
