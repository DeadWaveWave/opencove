import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WindowHeader } from './WindowHeader'
import { WindowCollapseContext, type WindowCollapseControls } from './WindowCollapseButton'

vi.mock('@app/renderer/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function collapseControls(): WindowCollapseControls {
  return {
    nodeId: 'note-1',
    collapsed: false,
    hidden: false,
    toggle: () => {},
    registerCloseHandler: () => () => {},
  }
}

describe('WindowHeader', () => {
  it('lays out label, kind tile, title, actions, collapse and close in order', () => {
    const onClose = vi.fn()
    const controls = collapseControls()
    const { container } = render(
      <WindowCollapseContext.Provider value={controls}>
        <WindowHeader
          className="note-node__header"
          kind="shell"
          labelColor="red"
          icon={<svg data-testid="kind-icon" />}
          title={<span data-testid="title">Notes</span>}
          dragSurfaceTestId="note-node-header-drag-surface"
          actions={<button type="button">More</button>}
          close={{ label: 'Delete note', className: 'note-node__close', onClose }}
        />
      </WindowCollapseContext.Provider>,
    )

    const header = container.firstElementChild as HTMLElement
    expect(header.tagName).toBe('HEADER')
    expect(header).toHaveClass('cove-window-header', 'note-node__header')
    expect(header).toHaveAttribute('data-cove-part', 'window-header')
    expect(header).toHaveAttribute('data-node-drag-handle', 'true')

    const parts = [
      ...header.querySelectorAll<HTMLElement>(
        ':scope > *, :scope > .cove-window-header__trailing > *',
      ),
    ]
      .filter(element => !element.classList.contains('cove-window-header__trailing'))
      .map(element =>
        element.dataset.covePart === 'kind-tile'
          ? 'tile'
          : element.classList.contains('cove-label-dot')
            ? 'label'
            : element.dataset.testid === 'title'
              ? 'title'
              : element.dataset.testid === 'node-collapse'
                ? 'collapse'
                : (element.getAttribute('aria-label') ?? element.textContent),
      )
    expect(parts).toEqual(['label', 'tile', 'title', 'More', 'collapse', 'Delete note'])

    const tile = header.querySelector('[data-cove-part="kind-tile"]')
    // The tile wears the window's kind; the label stays on the dot and the frame.
    expect(tile).toHaveAttribute('data-kind', 'shell')
    expect(header).toHaveAttribute('data-cove-kind', 'shell')
    expect(tile).toContainElement(screen.getByTestId('kind-icon'))

    fireEvent.click(screen.getByRole('button', { name: 'Delete note' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('places a status after the kind actions, beside the shared controls, none of it draggable', () => {
    const { container } = render(
      <WindowHeader
        className="terminal-node__header"
        kind="shell"
        icon={<svg />}
        title={<span>zsh</span>}
        status={<span data-testid="status">Working</span>}
        actions={<button type="button">Copy</button>}
        trailingClassName="terminal-node__header-trailing"
        close={{ label: 'Close window', onClose: () => {} }}
      />,
    )

    const header = container.firstElementChild as HTMLElement
    const status = screen.getByTestId('status').parentElement as HTMLElement
    expect(status).toHaveClass('cove-window-header__status')
    expect(status.previousElementSibling).toHaveTextContent('Copy')
    const trailing = header.querySelector('.cove-window-header__trailing')
    expect(status.parentElement).toBe(trailing)
    expect(trailing).toHaveClass('nodrag', 'terminal-node__header-trailing')
    expect(screen.queryByTestId('node-collapse')).toBeNull()
    expect(screen.getByRole('button', { name: 'Close window' }).parentElement).toBe(trailing)
  })

  it('keeps no drag space: the bar is the drag surface, and the tile the one spot that only grabs', () => {
    const { container } = render(
      <WindowHeader
        className="website-node__header"
        kind="media"
        icon={<svg />}
        title={<span data-testid="title">Release notes</span>}
        dragSurfaceTestId="website-node-header-drag-surface"
        close={{ label: 'Close window', onClose: () => {} }}
      />,
    )

    const header = container.firstElementChild as HTMLElement
    expect(header.querySelector('.cove-window-header__drag')).toBeNull()
    expect(screen.getByTestId('website-node-header-drag-surface')).toHaveAttribute(
      'data-cove-part',
      'kind-tile',
    )
    // The title runs to the controls, whatever it is: an editable title or plain words.
    expect(screen.getByTestId('title').nextElementSibling).toHaveClass(
      'cove-window-header__trailing',
    )
  })
})
