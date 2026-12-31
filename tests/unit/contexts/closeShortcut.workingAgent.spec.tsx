import React from 'react'
import { act, cleanup, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ApplicationShortcutEvent,
  CloseNodeTarget,
} from '../../../src/shared/contracts/applicationShortcut'
import { useCloseSelectedNodeShortcut } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCloseSelectedNodeShortcut'
import { useWorkspaceCanvasNodeDeleteConfirmation } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDeleteConfirmation'
import { NodeDeleteConfirmationWindow } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/NodeDeleteConfirmationWindow'
import {
  useCanvasUi,
  useCanvasUiCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  CANVAS_STORE_TEST_WORKSPACE_ID,
  renderWithCanvasStore,
} from '../../support/canvasStoreTestHarness'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

// The shortcut, the question it asks and the dialog that shows it, wired as the canvas wires them.
function CloseShortcutHarness({
  canvasRef,
  closeNode,
  deleted,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  closeNode: (nodeId: string) => Promise<void>
  /** The window the Delete key is pressed on. */
  deleted: string
}): React.JSX.Element {
  const { confirmNodeDelete, requestNodeDelete, requestShortcutClose } =
    useWorkspaceCanvasNodeDeleteConfirmation({ closeNode })
  useCloseSelectedNodeShortcut({ enabled: true, canvasRef, closeNode: requestShortcutClose })
  const ui = useCanvasUiCommands()
  return (
    <>
      <button type="button" data-testid="delete-key" onClick={() => requestNodeDelete([deleted])} />
      <NodeDeleteConfirmationWindow
        nodeDeleteConfirmation={useCanvasUi(state => state.nodeDeleteConfirmation)}
        close={() => ui.closeDialog('nodeDeleteConfirmation')}
        confirmNodeDelete={confirmNodeDelete}
      />
    </>
  )
}

const node = (id: string, data: Partial<TerminalNodeData>): Node<TerminalNodeData> =>
  ({ id, position: { x: 0, y: 0 }, data: { title: `Title of ${id}`, ...data } }) as never

const observed = (status: 'running' | 'waiting' | 'standby') =>
  ({ status, source: 'hook', hookInstallState: null, degraded: false }) as never

const NODES = [
  node('working', {
    kind: 'agent',
    status: 'standby',
    agentRuntimeObservation: observed('running'),
  }),
  node('waiting', {
    kind: 'agent',
    status: 'running',
    agentRuntimeObservation: observed('waiting'),
  }),
  node('idle', { kind: 'agent', status: 'running', agentRuntimeObservation: observed('standby') }),
  node('ended', { kind: 'agent', status: 'exited' }),
  // The stored title of the next two is the one the launch wrote, which no window shows.
  node('unnamed', {
    kind: 'agent',
    status: 'running',
    title: 'codex · default model',
    agent: { provider: 'codex', model: null, effectiveModel: null, taskId: null } as never,
  }),
  node('of-task', {
    kind: 'agent',
    status: 'running',
    title: 'codex · gpt',
    agent: { provider: 'codex', model: 'gpt', effectiveModel: 'gpt', taskId: 'task' } as never,
  }),
  node('task', { kind: 'task', status: null, title: 'Fix the cart', task: {} as never }),
  node('hosting', {
    kind: 'terminal',
    status: null,
    agentOverlay: { provider: 'codex', status: 'running' } as never,
  }),
  // `node create terminal --title` gave it a name, the person cleared that, then an agent started.
  node('hosting-unnamed', {
    kind: 'terminal',
    status: null,
    title: '',
    titlePinnedByUser: true,
    titleIsLiteral: true,
    agentOverlay: { provider: 'codex', status: 'running' } as never,
  }),
  node('shell', { kind: 'terminal', status: null }),
  node('shell-unnamed', { kind: 'terminal', status: null, title: '' }),
  node('note-unnamed', { kind: 'note', status: null, title: '' }),
  node('task-unnamed', { kind: 'task', status: null, title: '', task: {} as never }),
  node('site', { kind: 'website', status: null }),
  node('doc', { kind: 'document', status: null }),
]

function mount(selected: string[] = [], deleted = 'idle') {
  let listener: (event: ApplicationShortcutEvent) => void = () => undefined
  vi.stubGlobal('opencoveApi', {
    lifecycle: {
      onApplicationShortcut: (handler: typeof listener) => {
        listener = handler
        return () => undefined
      },
    },
  })
  const canvas = document.createElement('div')
  canvas.innerHTML = NODES.map(
    ({ id }) =>
      `<div class="react-flow__node" data-id="${id}"><input /><button class="document-node__close"></button></div>`,
  ).join('')
  document.body.append(canvas)
  seedWorkspaceCanvasStore({ workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID, nodes: NODES })
  const closeNode = vi.fn(async (_nodeId: string) => undefined)
  const view = renderWithCanvasStore(
    <CloseShortcutHarness
      canvasRef={{ current: canvas }}
      closeNode={closeNode}
      deleted={deleted}
    />,
  )
  act(() => view.selection.setNodeIds(selected))
  return {
    canvas,
    closeNode,
    focus: (id: string) =>
      canvas.querySelector<HTMLInputElement>(`[data-id="${id}"] input`)!.focus(),
    press: async (target: CloseNodeTarget = { kind: 'canvas-focus' }) =>
      await act(async () => listener({ type: 'close-node', target })),
  }
}

const question = () => screen.queryByTestId('workspace-node-delete-confirmation')
const click = async (testId: string) => await act(async () => screen.getByTestId(testId).click())

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('the close shortcut on a window with an agent', () => {
  it.each(['working', 'waiting', 'hosting'])(
    'asks before it closes a window that is %s',
    async id => {
      const f = mount()
      f.focus(id)

      await f.press()

      expect(f.closeNode).not.toHaveBeenCalled()
      expect(question()).not.toBeNull()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep open' }))

      await click('workspace-node-delete-confirm')

      expect(f.closeNode).toHaveBeenCalledExactlyOnceWith(id)
      expect(question()).toBeNull()
    },
  )

  it('says what the agent does and what closing stops', async () => {
    const f = mount(['working'])
    await f.press()

    expect(question()?.textContent).toContain(
      '“Title of working” is still working. Closing the window stops it.',
    )
    expect(screen.getByRole('button', { name: 'Close window' })).toBeTruthy()
    await click('workspace-node-delete-cancel')
    expect(f.closeNode).not.toHaveBeenCalled()

    await f.press({ kind: 'node', nodeId: 'waiting' })
    expect(question()?.textContent).toContain(
      '“Title of waiting” is waiting for your answer. Closing the window stops it.',
    )
  })

  it.each([
    { id: 'unnamed', name: 'New session' },
    { id: 'of-task', name: 'Fix the cart' },
    { id: 'hosting-unnamed', name: 'New session' },
  ])('names the window as its header does: $name', async ({ id, name }) => {
    const f = mount([id])
    await f.press()

    expect(question()?.textContent).toContain(`Close Window?“${name}” is still working.`)
  })

  it.each([
    { id: 'shell-unnamed', name: 'Untitled terminal' },
    { id: 'note-unnamed', name: 'Untitled note' },
    { id: 'task-unnamed', name: 'Untitled task' },
  ])('names a window without a title when it is deleted: $name', async ({ id, name }) => {
    mount([], id)
    await click('delete-key')

    expect(question()?.querySelector('strong')?.textContent).toBe(name)
  })

  it.each(['idle', 'ended', 'shell', 'site'])('closes a window that is %s at once', async id => {
    const f = mount()
    f.focus(id)

    await f.press()

    expect(f.closeNode).toHaveBeenCalledExactlyOnceWith(id)
    expect(question()).toBeNull()
  })

  // The page of a website is a native view: main names its window, whatever the canvas has focused.
  it('follows the window main names, by the same rule', async () => {
    const f = mount(['working'])
    f.focus('working')

    await f.press({ kind: 'node', nodeId: 'site' })
    expect(f.closeNode).toHaveBeenCalledExactlyOnceWith('site')

    await f.press({ kind: 'node', nodeId: 'waiting' })
    expect(f.closeNode).toHaveBeenCalledOnce()
    expect(question()).not.toBeNull()
  })

  it.each([
    { by: 'the same window', selected: ['working'], target: { kind: 'canvas-focus' } },
    { by: 'the page of a website', selected: [], target: { kind: 'node', nodeId: 'site' } },
    { by: 'another selected window', selected: ['shell'], target: { kind: 'canvas-focus' } },
    { by: 'a selected document', selected: ['doc'], target: { kind: 'canvas-focus' } },
  ] as const)('ignores a second press by $by while the question is open', async row => {
    const f = mount([...row.selected])
    const closeDocument = vi.fn()
    f.canvas
      .querySelector('[data-id="doc"] .document-node__close')!
      .addEventListener('click', closeDocument)
    f.focus('working')
    await f.press()

    await f.press(row.target)

    expect(f.closeNode).not.toHaveBeenCalled()
    expect(closeDocument).not.toHaveBeenCalled()
    expect(question()?.textContent).toContain('Title of working')
  })

  it('closes nothing behind the question of the Delete key either', async () => {
    const f = mount(['shell'])
    await click('delete-key')

    await f.press()

    expect(f.closeNode).not.toHaveBeenCalled()
    expect(question()).not.toBeNull()
  })
})
