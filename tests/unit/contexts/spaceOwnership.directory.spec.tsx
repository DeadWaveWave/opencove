import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProjectMountsStore } from '../../../src/contexts/workspace/presentation/renderer/store/useProjectMountsStore'
import {
  DROP_INTO_C,
  FREE_AT,
  FREE_DROP,
  NODE_IN_C,
  OTHER,
  REPO,
  releaseAt,
  setup,
  spaceA,
  spaceC,
  startDrag,
  stopAt,
  taskDoing,
  terminal,
} from './spaceOwnershipDrag.fixtures'

beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0)
})

afterEach(() => {
  vi.restoreAllMocks()
})

// #981: the owning Space gives a window its directory, so only a drop that changes the owner can ask
// about it, refuse it or write it. A window that runs elsewhere may be moved about where it is.
describe('the directory of a window in a node drop', () => {
  const RUNS_ELSEWHERE = { execution: OTHER, expected: null }
  const AT_ROOT = FREE_AT
  const moves = [
    { move: 'within the root canvas', inC: false, from: AT_ROOT, to: { x: 1500, y: 900 } },
    { move: 'within its Space', inC: true, from: { x: 740, y: 60 }, to: NODE_IN_C },
    { move: 'out of a Space', inC: true, from: NODE_IN_C, to: AT_ROOT, changesOwner: true },
    { move: 'into a Space', inC: false, from: AT_ROOT, to: NODE_IN_C, changesOwner: true },
  ]
  const cases = [true, false].flatMap(hidden =>
    moves.map(row => ({ changesOwner: false, ...row, hidden, setting: hidden ? 'off' : 'on' })),
  )

  function dropAcross({ inC, from, to, hidden }: (typeof cases)[number]) {
    const onShowMessage = vi.fn()
    const { harness, view } = setup(
      [terminal('n1', from.x, from.y, RUNS_ELSEWHERE)],
      [spaceA([]), { ...spaceC(REPO), nodeIds: inC ? ['n1'] : [] }],
      { hideWorktreeMismatchDropWarning: hidden, onShowMessage },
    )
    startDrag(view, harness, 'n1')
    const dropped = releaseAt(harness, 'n1', to)
    stopAt(view, dropped, { x: to.x + 40, y: to.y + 20 })
    const [node] = harness.readStoreDocument().nodes
    return {
      warned: view.result.current.readUi().worktreeMismatchDrop !== null,
      refused: onShowMessage.mock.calls.length > 0,
      moved: node.position.x !== from.x,
      expectedDirectory: node.data.expectedDirectory,
    }
  }

  it.each(cases.filter(row => !row.changesOwner))(
    'is left alone by a move $move (warning $setting)',
    row => {
      expect(dropAcross(row)).toEqual({
        warned: false,
        refused: false,
        moved: true,
        expectedDirectory: null,
      })
    },
  )

  it.each(cases.filter(row => row.changesOwner))(
    'is checked by a move $move (warning $setting)',
    row => {
      expect(dropAcross(row)).toEqual({
        warned: !row.hidden,
        refused: row.hidden,
        moved: false,
        expectedDirectory: null,
      })
    },
  )

  it('is asked about and written for the windows of a group that change their Space only', () => {
    const stays = terminal('stays', 740, 60, RUNS_ELSEWHERE)
    const enters = terminal('enters', 1300, 60, RUNS_ELSEWHERE)
    const task = taskDoing('task', 760, 200)
    const { harness, view } = setup(
      [stays, enters, task],
      [spaceA([]), { ...spaceC(REPO), nodeIds: ['stays', 'task'] }],
      { hideWorktreeMismatchDropWarning: false },
    )
    const group = harness.readStoreDocument().nodes
    act(() =>
      view.result.current.ownership.finalizeDraggedNodeDrop({
        draggedNodeIds: group.map(node => node.id),
        draggedNodePositionById: new Map(
          group.map((node, index) => [node.id, { x: 720 + index * 20, y: 40 + index * 20 }]),
        ),
        dragStartNodePositionById: new Map(group.map(node => [node.id, node.position])),
        dropFlowPoint: DROP_INTO_C,
        fallbackNodes: group,
      }),
    )
    expect(view.result.current.readUi().worktreeMismatchDrop?.warning).toMatchObject({
      spaceId: 'space-c',
      terminalCount: 1,
    })

    // The task that stays in the Space is being worked on, which blocks only a change of its Space.
    act(() => view.result.current.ownership.continueSpaceWorktreeMismatchDropWarning())

    const { nodes, spaces } = harness.readStoreDocument()
    expect(spaces[1].nodeIds).toEqual(['stays', 'task', 'enters'])
    expect(nodes.map(node => [node.id, node.data.expectedDirectory])).toEqual([
      ['stays', null],
      ['enters', REPO],
      ['task', task.data.expectedDirectory],
    ])
  })
})

// #981: the path of a project without a local folder is an allocated metadata directory. Its root
// canvas starts windows in the project's default location, so that is what a drop there means.
describe('a node drop on the root canvas of a project without a local folder', () => {
  const PLACEHOLDER = '/data/projects/workspace-1'
  const LOCATION = '/srv/work'

  function dropOnRoot(options: {
    execution: string
    hidden?: boolean
    mounts?: { rootPath: string }[]
  }) {
    useProjectMountsStore.setState({
      mountsByProjectId: options.mounts ? { 'workspace-1': options.mounts } : {},
    })
    const onShowMessage = vi.fn()
    const { harness, view } = setup(
      [
        terminal('n1', NODE_IN_C.x, NODE_IN_C.y, {
          execution: options.execution,
          expected: options.execution,
        }),
      ],
      [{ ...spaceC(options.execution), nodeIds: ['n1'] }],
      {
        workspacePath: PLACEHOLDER,
        hideWorktreeMismatchDropWarning: options.hidden === true,
        onShowMessage,
      },
    )
    startDrag(view, harness, 'n1')
    stopAt(view, releaseAt(harness, 'n1', FREE_AT), FREE_DROP)
    const { nodes, spaces } = harness.readStoreDocument()
    return {
      warned: view.result.current.readUi().worktreeMismatchDrop !== null,
      refused: onShowMessage.mock.calls.length > 0,
      left: spaces[0].nodeIds.length === 0,
      expectedDirectory: nodes[0].data.expectedDirectory,
    }
  }

  afterEach(() => useProjectMountsStore.setState({ mountsByProjectId: {} }))

  it.each([false, true])(
    'accepts a window that runs in the default location (hidden %s)',
    hidden => {
      expect(
        dropOnRoot({ execution: LOCATION, hidden, mounts: [{ rootPath: `${LOCATION}/` }] }),
      ).toEqual({ warned: false, refused: false, left: true, expectedDirectory: `${LOCATION}/` })
    },
  )

  it('still asks about a window that runs in another directory', () => {
    expect(dropOnRoot({ execution: OTHER, mounts: [{ rootPath: LOCATION }] })).toEqual({
      warned: true,
      refused: false,
      left: false,
      expectedDirectory: OTHER,
    })
  })

  it.each([false, true])(
    'asks, refuses and writes nothing while the locations are not known (hidden %s)',
    hidden => {
      expect(dropOnRoot({ execution: OTHER, hidden })).toEqual({
        warned: false,
        refused: false,
        left: true,
        expectedDirectory: OTHER,
      })
    },
  )

  it('records the default location for a window without a recorded directory', () => {
    useProjectMountsStore.setState({
      mountsByProjectId: { 'workspace-1': [{ rootPath: LOCATION }] },
    })
    const unrecorded = terminal('n1', FREE_AT.x, FREE_AT.y, { execution: '', expected: null })
    const { harness, view } = setup([unrecorded], [spaceC(LOCATION)], {
      workspacePath: PLACEHOLDER,
    })
    startDrag(view, harness, 'n1')
    stopAt(view, releaseAt(harness, 'n1', NODE_IN_C), DROP_INTO_C)

    expect(harness.readStoreDocument().nodes[0].data).toMatchObject({
      executionDirectory: LOCATION,
      expectedDirectory: LOCATION,
    })
  })
})
