import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../../src/app/renderer/i18n'
import { AppShellPopups } from '../../../src/app/renderer/shell/components/AppShellPopups'
import { EndpointOverviewProvider } from '../../../src/app/renderer/shell/components/EndpointOverviewProvider'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

const project = {
  id: 'a',
  name: 'Alpha',
  iconId: null,
  path: '/tmp/a',
  worktreesRoot: '',
  environmentVariables: {},
  nodes: [],
  spaces: [],
  activeSpaceId: null,
  spaceArchiveRecords: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  isMinimapVisible: true,
} as unknown as WorkspaceState
const noop = (): void => undefined
const originalApi = window.opencoveApi

function popups(
  isCommandCenterOpen: boolean,
  props: Partial<React.ComponentProps<typeof AppShellPopups>> = {},
): React.JSX.Element {
  return (
    <I18nProvider>
      <AppShellPopups
        isCommandCenterOpen={isCommandCenterOpen}
        isPrimarySidebarCollapsed={false}
        remoteWorkersEnabled
        onCloseCommandCenter={noop}
        onOpenSettings={noop}
        onOpenWorkspaceSearch={noop}
        onRequestOpenEndpoints={noop}
        onOpenSpaceArchives={noop}
        onTogglePrimarySidebar={noop}
        onAddWorkspace={noop}
        onSelectWorkspace={noop}
        onSelectSpace={noop}
        onSelectNode={noop}
        onNextAttention={noop}
        onReportIssue={noop}
        isSpaceArchivesOpen={false}
        canvasInputModeSetting="auto"
        canvasWheelBehaviorSetting="zoom"
        canvasWheelZoomModifierSetting="ctrl"
        onDeleteSpaceArchiveRecord={noop}
        onCloseSpaceArchives={noop}
        isAddProjectWizardOpen={false}
        addProjectWizardAnchor={{ x: 0, y: 0 }}
        addProjectWizardLocalPath={null}
        onCloseAddProjectWizard={noop}
        projectContextMenu={null}
        projectMountManager={null}
        onCloseProjectMountManager={noop}
        onRequestManageProjectMounts={noop}
        onRequestOpenProjectInFileManager={noop}
        onRequestRemoveProject={noop}
        projectDeleteConfirmation={null}
        onCancelProjectDelete={noop}
        onConfirmProjectDelete={noop}
        {...props}
      />
    </I18nProvider>
  )
}

describe('the command center and the projects it shows', () => {
  beforeEach(() => {
    useAppStore.setState({ workspaces: [project], activeWorkspaceId: 'a' })
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { platform: 'linux' },
        controlSurface: {
          invoke: vi.fn(async (request: { id: string }) => {
            if (request.id === 'endpoint.list') {
              return { endpoints: [{ endpointId: 'remote1', displayName: 'RemoteBox' }] }
            }
            if (request.id === 'mount.list') {
              return {
                projectId: 'a',
                mounts: [
                  {
                    mountId: 'm1',
                    projectId: 'a',
                    endpointId: 'remote1',
                    rootPath: '/r/a',
                    name: 'a',
                  },
                ],
              }
            }
            return null
          }),
        },
      },
    })
  })
  afterEach(() => {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: originalApi,
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('shows the badge of a remote project in the tick it opens, without asking for the mounts again', async () => {
    const view = render(popups(false))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })
    const mountListCalls = (): number =>
      vi
        .mocked(window.opencoveApi.controlSurface.invoke)
        .mock.calls.filter(call => call[0].id === 'mount.list').length
    const loadedWhileClosed = mountListCalls()
    expect(loadedWhileClosed).toBeGreaterThan(0)

    view.rerender(popups(true))

    expect(screen.queryAllByLabelText(/RemoteBox/).length).toBeGreaterThan(0)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })
    expect(mountListCalls()).toBe(loadedWhileClosed)
  })
})

describe('a dropped folder', () => {
  const createdRoots = (): unknown[] =>
    vi
      .mocked(window.opencoveApi.controlSurface.invoke)
      .mock.calls.filter(call => call[0].id === 'mount.create')
      .map(call => (call[0].payload as { rootPath: string }).rootPath)

  beforeEach(() => {
    window.opencoveApi = {
      meta: { platform: 'linux', runtime: 'electron' },
      workerClient: { getConfig: async () => ({ mode: 'standalone' }) },
      controlSurface: {
        invoke: vi.fn(async (request: { id: string }) => {
          if (request.id === 'mount.create') {
            throw new Error('No access to this folder')
          }
          return { endpoints: [] }
        }),
      },
    } as unknown as typeof window.opencoveApi
  })
  afterEach(() => {
    window.opencoveApi = originalApi
  })

  it('is added even while the window still says why the one before it failed', async () => {
    const wizard = (path: string) => (
      <EndpointOverviewProvider>
        {popups(false, { isAddProjectWizardOpen: true, addProjectWizardLocalPath: path })}
      </EndpointOverviewProvider>
    )
    const view = render(wizard('/home/me/locked'))
    expect(await screen.findByTestId('workspace-project-create-error')).toBeTruthy()
    expect(createdRoots()).toEqual(['/home/me/locked'])

    view.rerender(wizard('/home/me/lumen'))

    await waitFor(() => expect(createdRoots()).toEqual(['/home/me/locked', '/home/me/lumen']))
  })
})
