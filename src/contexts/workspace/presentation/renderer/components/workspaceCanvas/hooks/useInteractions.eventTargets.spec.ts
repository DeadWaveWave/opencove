import { expect, it } from 'vitest'
import {
  resolveHeaderDoubleClickNodeId,
  shouldFocusNodeFromClickTarget,
} from './useInteractions.eventTargets'

it('reads a double-click on the bar of a window, not on its title, its controls or its body', () => {
  const window = document.createElement('div')
  window.className = 'react-flow__node'
  window.dataset.id = 'n-1'
  window.innerHTML = `
    <header data-node-drag-handle="true">
      <i id="tile"></i>
      <span data-cove-title-gesture="move"><i id="title"></i></span>
      <div class="nodrag"><i id="action"></i></div>
    </header>
    <i id="body"></i>`
  const at = (id: string) => resolveHeaderDoubleClickNodeId(window.querySelector(`#${id}`))
  expect(at('tile')).toBe('n-1')
  expect(at('title')).toBeNull()
  expect(at('action')).toBeNull()
  expect(at('body')).toBeNull()
  expect(resolveHeaderDoubleClickNodeId(null)).toBeNull()
})

it('takes no click for the window at the corners its shape leaves out', () => {
  const box = document.createElement('div')
  box.className = 'cove-node-presentation__runtime'
  const frame = box.appendChild(document.createElement('div'))
  expect(shouldFocusNodeFromClickTarget(frame)).toBe(true)
  expect(shouldFocusNodeFromClickTarget(box)).toBe(false)
})
