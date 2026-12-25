import { fireEvent, render } from '@testing-library/react'
import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useCardSelectionClick } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCardSelectionClick'

function Canvas({
  lod,
  toggleWindow,
  onNodeClick,
}: {
  lod: string
  toggleWindow: (nodeId: string) => void
  onNodeClick: () => void
}) {
  const canvasRef = React.useRef<HTMLDivElement | null>(null)
  const onClickCapture = useCardSelectionClick(canvasRef, toggleWindow)
  return (
    <div ref={canvasRef} data-cove-window-lod={lod} onClickCapture={onClickCapture}>
      <div className="react-flow__node" data-id="agent" onClick={onNodeClick}>
        <span>window</span>
      </div>
      <div className="react-flow__node" data-id="note" onClick={onNodeClick}>
        <span className="cove-collapsed-card">collapsed</span>
      </div>
      <p onClick={onNodeClick}>pane</p>
    </div>
  )
}

function renderCanvas(lod: string) {
  const toggleWindow = vi.fn()
  const onNodeClick = vi.fn()
  const view = render(<Canvas lod={lod} toggleWindow={toggleWindow} onNodeClick={onNodeClick} />)
  return { ...view, toggleWindow, onNodeClick }
}

describe('a modified click on a window card', () => {
  it.each([{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }])(
    'toggles the window in the selection and keeps React Flow out of it (%o)',
    modifier => {
      const { getByText, toggleWindow, onNodeClick } = renderCanvas('glance')
      fireEvent.click(getByText('window'), modifier)
      expect(toggleWindow.mock.calls).toEqual([['agent']])
      expect(onNodeClick).not.toHaveBeenCalled()
    },
  )

  it('leaves plain clicks, live windows, collapsed cards and the canvas alone', () => {
    const cards = renderCanvas('space')
    fireEvent.click(cards.getByText('window'))
    fireEvent.click(cards.getByText('collapsed'), { shiftKey: true })
    fireEvent.click(cards.getByText('pane'), { shiftKey: true })
    expect(cards.onNodeClick).toHaveBeenCalledTimes(3)
    cards.unmount()

    const live = renderCanvas('live')
    fireEvent.click(live.getByText('window'), { shiftKey: true })
    expect(live.onNodeClick).toHaveBeenCalledTimes(1)
    expect(cards.toggleWindow).not.toHaveBeenCalled()
    expect(live.toggleWindow).not.toHaveBeenCalled()
  })
})
