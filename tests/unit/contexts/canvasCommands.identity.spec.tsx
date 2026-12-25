import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  controls,
  extraProbes,
  installCanvasHarnessHooks,
  mount,
  observe,
  A,
  B,
  noteNode,
} from '../../support/canvasNodeCommandsHarness'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useCanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands.context'
import type { CanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands'
import { setDocumentNodes } from '../../support/documentNodes'
import { terminalCalibration } from '../../support/terminalCalibration'

// S9 of #647, Decision 3 (PR 5): the chrome of the canvas (menus, windows, action bar, top
// overlays, the Space overlay and the shortcuts) reads one command object from context, composed
// in `WorkspaceCanvasInner` from the functions of its feature hooks, per family, by function
// identity (S7's pattern). A leaf that reads a family renders again only when one of its commands
// is made again. So the object and each family keep their identity across a document write, a
// select batch, a drag frame, an equal-props Inner render and a settings tick outside the
// configuration, and they change with the workspace, its path, its environment and the language.
//
// The harness is the S7 one (`canvasNodeCommandsHarness.tsx`): the real canvas on a faithful React
// Flow mock. The probe below records the object on every render of the mocked flow, which renders
// whenever the canvas does, whether or not the context value changed.

installCanvasHarnessHooks()

const FAMILIES = [
  'create',
  'agents',
  'roles',
  'arrange',
  'spaces',
  'worktrees',
  'explorer',
  'selection',
  'tasks',
  'drops',
  'shell',
  'camera',
] as const satisfies readonly (keyof CanvasCommands)[]

const seenCommands: CanvasCommands[] = []

function CommandsProbe(): null {
  seenCommands.push(useCanvasCommands())
  return null
}

beforeEach(() => {
  seenCommands.length = 0
  extraProbes.push(CommandsProbe)
})

const commandsNow = (): CanvasCommands => seenCommands[seenCommands.length - 1]!

/** Runs `action` and returns the objects the probe saw on the renders it caused. */
async function observeCommands(action: () => void | Promise<void>): Promise<CanvasCommands[]> {
  const mark = seenCommands.length
  await observe(action)
  return seenCommands.slice(mark)
}

describe('the identity of the canvas commands (S9 Decision 3)', () => {
  it('has exactly the families of the spec', async () => {
    await mount()

    expect(Object.keys(commandsNow()).sort()).toEqual([...FAMILIES].sort())
  })

  const unchangedRows: Array<[string, () => void | Promise<void>]> = [
    [
      'a document write',
      () => {
        setDocumentNodes(A, [noteNode('a', 'a-text', 40), noteNode('b', 'b-text', 600)])
      },
    ],
    ['a select batch', () => void fireEvent.click(screen.getByTestId('select-a'))],
    ['a drag frame', () => void fireEvent.click(screen.getByTestId('drag-frame'))],
    [
      // An Inner render whose props are equal to the last ones: the shell passes a new settings
      // object with the same content.
      'an Inner render with equal props (a new, equal settings object)',
      () => {
        useAppStore.setState(state => ({ agentSettings: { ...state.agentSettings } }))
      },
    ],
    [
      // A settings tick outside the configuration: a preference of the far view that no command
      // reads.
      'a settings tick outside the configuration (canvasFarViewEnabled)',
      () => {
        useAppStore.setState(state => ({
          agentSettings: {
            ...state.agentSettings,
            canvasFarViewEnabled: !state.agentSettings.canvasFarViewEnabled,
          },
        }))
      },
    ],
  ]

  it.each(unchangedRows)('keeps the object and every family across %s', async (_name, change) => {
    await mount()
    const before = commandsNow()

    const renders = await observeCommands(change)

    expect(renders.length).toBeGreaterThan(0)
    for (const snapshot of renders) {
      expect(snapshot).toBe(before)
      for (const family of FAMILIES) {
        expect(snapshot[family], family).toBe(before[family])
      }
    }
  })

  // The calibration is configuration: the geometry of a window created from the menus is computed
  // with it, so the create family follows it. No other family does.
  it('renews only the create family with the terminal display calibration', async () => {
    await mount()
    const before = commandsNow()

    await observeCommands(() => controls.setCalibration(terminalCalibration(9)))

    const after = commandsNow()
    expect(after).not.toBe(before)
    expect(after.create).not.toBe(before.create)
    for (const other of FAMILIES.filter(candidate => candidate !== 'create')) {
      expect(after[other], other).toBe(before[other])
    }
  })

  it('changes the object and every family with the workspace', async () => {
    await mount()
    const before = commandsNow()

    const renders = await observeCommands(() => controls.showWorkspace(B))

    expect(renders.length).toBeGreaterThan(0)
    const after = commandsNow()
    expect(after).not.toBe(before)
    for (const family of FAMILIES) {
      // The shell's message callback is one function across workspaces, and nothing else is in
      // its family.
      if (family === 'shell') {
        continue
      }
      expect(after[family], family).not.toBe(before[family])
    }
  })

  it('changes the object with the path of the workspace, and the families that bind it', async () => {
    await mount()
    const before = commandsNow()

    await observeCommands(() => controls.setPath('/tmp/moved'))

    const after = commandsNow()
    expect(after).not.toBe(before)
    expect(after.spaces).not.toBe(before.spaces)
    // Commands that read neither the path nor the workspace keep their family.
    expect(after.arrange).toBe(before.arrange)
    expect(after.selection).toBe(before.selection)
    expect(after.shell).toBe(before.shell)
  })

  // A family is renewed when any member is, so a member that lost its dependency hides behind its
  // siblings in the rows above. These members read the path and the environment of the workspace
  // when they run: a stale capture of either is a command that acts on the previous path.
  it('renews the members that read the path of the workspace, one by one', async () => {
    await mount()
    const before = commandsNow()

    await observeCommands(() => controls.setPath('/tmp/moved'))

    const after = commandsNow()
    expect(after.worktrees.updateDirectory).not.toBe(before.worktrees.updateDirectory)
    expect(after.spaces.copyPath).not.toBe(before.spaces.copyPath)
    expect(after.spaces.openPath).not.toBe(before.spaces.openPath)
    expect(after.spaces.createFromDirectory).not.toBe(before.spaces.createFromDirectory)
    expect(after.create.terminalFromMenu).not.toBe(before.create.terminalFromMenu)
    expect(after.agents.openLauncher).not.toBe(before.agents.openLauncher)
  })

  it('renews the members that launch with the environment, one by one', async () => {
    await mount()
    const before = commandsNow()

    await observeCommands(() => controls.setEnv({ EDITED: '1' }))

    const after = commandsNow()
    expect(after.create.terminalFromMenu).not.toBe(before.create.terminalFromMenu)
    expect(after.agents.openLauncher).not.toBe(before.agents.openLauncher)
    expect(after.agents.launchAtFlowPosition).not.toBe(before.agents.launchAtFlowPosition)
  })

  it('changes the object with the environment, and the families that launch with it (create, agents)', async () => {
    await mount()
    const before = commandsNow()

    await observeCommands(() => controls.setEnv({ EDITED: '1' }))

    const after = commandsNow()
    expect(after).not.toBe(before)
    expect(after.create).not.toBe(before.create)
    expect(after.agents).not.toBe(before.agents)
    expect(after.arrange).toBe(before.arrange)
    expect(after.selection).toBe(before.selection)
    expect(after.shell).toBe(before.shell)
  })

  it('changes the object with the language', async () => {
    await mount()
    const before = commandsNow()

    try {
      await observeCommands(async () => {
        await act(async () => {
          await applyUiLanguage('zh-CN')
        })
      })

      expect(commandsNow()).not.toBe(before)
    } finally {
      await act(async () => {
        await applyUiLanguage('en')
      })
    }
  })
})
