import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { createAppError } from '../../../src/shared/errors/appError'
import {
  CanvasStoreProvider,
  useCanvasUiCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'

const menu = vi.hoisted(() => ({
  last: null as null | { onOpenPath: (openerId: string) => unknown },
}))

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceContextMenu',
  () => ({ WorkspaceContextMenu: () => null }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceActionMenu',
  () => ({
    WorkspaceSpaceActionMenu: (props: { onOpenPath: (openerId: string) => unknown }) => {
      menu.last = props
      return null
    },
  }),
)

import { WorkspaceCanvasMenus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasMenus'

const SPACE = {
  id: 'space-1',
  name: 'Space 1',
  directoryPath: '/work/app',
  targetMountId: null,
  labelColor: null,
  nodeIds: [],
  rect: null,
}

let ui: ReturnType<typeof useCanvasUiCommands>
function Probe(): null {
  ui = useCanvasUiCommands()
  return null
}

function mount(commands: ReturnType<typeof createCanvasCommandsStub>, spaces = [SPACE]) {
  const props = {
    nodes: [],
    spaces,
    workspaceId: 'workspace-1',
    workspacePath: '/work',
    agentSettings: DEFAULT_AGENT_SETTINGS,
  } as unknown as React.ComponentProps<typeof WorkspaceCanvasMenus>
  render(
    <CanvasStoreProvider workspaceId="workspace-1">
      <Probe />
      <CanvasCommandsProvider commands={commands}>
        <WorkspaceCanvasMenus {...props} />
      </CanvasCommandsProvider>
    </CanvasStoreProvider>,
  )
  act(() => ui.openSpaceActionMenu({ spaceId: 'space-1', x: 1, y: 1 }))
}

function installOpeners(openers: unknown[]) {
  const listPathOpeners = vi.fn(async () => ({ openers }))
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { workspace: { listPathOpeners } },
  })
  return listPathOpeners
}

describe('the Space menu and a custom target that cannot start', () => {
  afterEach(async () => {
    delete (window as { opencoveApi?: unknown }).opencoveApi
    await applyUiLanguage('en')
  })

  it.each([
    ['program_not_found', 'Rider could not be started: program not found'],
    ['permission_denied', 'Rider could not be started: permission denied'],
    ['unsupported_program', "Rider could not be started: use the program's .exe"],
    ['relative_program', 'Rider could not be started: use a full path or a command name'],
    ['no_match', 'Rider could not be started: no matching file'],
    ['start_failed', 'Rider could not be started: it could not start'],
  ])('shows a toast for %s', async (reason, message) => {
    await applyUiLanguage('en')
    installOpeners([{ id: 'custom:rider', label: 'Rider', kind: 'custom' }])
    const commands = createCanvasCommandsStub()
    commands.spaces.openPath.mockRejectedValueOnce(
      createAppError('workspace.open_target_failed', { params: { reason } }),
    )
    mount(commands)
    await act(async () => undefined)

    await act(async () => {
      await menu.last?.onOpenPath('custom:rider')
    })

    expect(commands.spaces.openPath).toHaveBeenCalledWith('space-1', 'custom:rider')
    expect(commands.shell.showMessage).toHaveBeenCalledWith(message, 'error')
  })

  it('asks the main process for the folder of the Space', async () => {
    const listPathOpeners = installOpeners([])
    mount(createCanvasCommandsStub())
    await act(async () => undefined)

    expect(listPathOpeners).toHaveBeenCalledWith({
      path: '/work/app',
      projectRoot: '/work',
      mountId: null,
    })
  })

  it('sends the mount of the Space: Main decides whether it is on this computer', async () => {
    const listPathOpeners = installOpeners([])
    mount(createCanvasCommandsStub(), [{ ...SPACE, targetMountId: 'mount-1' }])
    await act(async () => undefined)

    expect(listPathOpeners).toHaveBeenCalledWith({
      path: '/work/app',
      projectRoot: '/work',
      mountId: 'mount-1',
    })
  })

  it('says "could not start" when a custom target fails with an error that is not its own', async () => {
    await applyUiLanguage('en')
    installOpeners([{ id: 'custom:rider', label: 'Rider', kind: 'custom' }])
    const commands = createCanvasCommandsStub()
    commands.spaces.openPath.mockRejectedValueOnce(new Error('Worker went away'))
    mount(commands)
    await act(async () => undefined)

    await act(async () => {
      await menu.last?.onOpenPath('custom:rider')
    })

    expect(commands.shell.showMessage).toHaveBeenCalledWith(
      'Rider could not be started: it could not start',
      'error',
    )
  })

  it.each([
    ['program_not_found', '无法启动 Rider：找不到程序'],
    ['permission_denied', '无法启动 Rider：没有权限'],
    ['unsupported_program', '无法启动 Rider：请改用程序的 .exe 文件'],
    ['relative_program', '无法启动 Rider：请使用完整路径或命令名'],
    ['no_match', '无法启动 Rider：没有匹配的文件'],
    ['start_failed', '无法启动 Rider：启动失败'],
  ])('words %s in Chinese too', async (reason, message) => {
    await applyUiLanguage('zh-CN')
    installOpeners([{ id: 'custom:rider', label: 'Rider', kind: 'custom' }])
    const commands = createCanvasCommandsStub()
    commands.spaces.openPath.mockRejectedValueOnce(
      createAppError('workspace.open_target_failed', { params: { reason } }),
    )
    mount(commands)
    await act(async () => undefined)

    await act(async () => {
      await menu.last?.onOpenPath('custom:rider')
    })

    expect(commands.shell.showMessage).toHaveBeenCalledWith(message, 'error')
  })

  it('does not toast when a built-in opener fails: that failure is unchanged', async () => {
    installOpeners([])
    const commands = createCanvasCommandsStub()
    commands.spaces.openPath.mockRejectedValueOnce(new Error('nope'))
    mount(commands)
    await act(async () => undefined)

    await act(async () => {
      await Promise.resolve(menu.last?.onOpenPath('finder')).catch(() => undefined)
    })

    expect(commands.shell.showMessage).not.toHaveBeenCalled()
  })
})
