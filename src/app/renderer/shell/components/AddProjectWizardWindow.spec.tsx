import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@app/renderer/i18n'
import { AddProjectWizardWindow } from './AddProjectWizardWindow'
import { EndpointOverviewProvider } from './EndpointOverviewProvider'

const { createProject } = vi.hoisted(() => ({ createProject: vi.fn(async () => undefined) }))
vi.mock('./addProjectWizard/useAddProjectWizardCreateProject', () => ({
  useAddProjectWizardCreateProject: () => createProject,
}))

vi.mock('./addProjectWizard/useAddProjectWizardRemoteEndpoints', () => ({
  useAddProjectWizardRemoteEndpoints: () => ({ remoteOverviews: [], endpointOptions: [] }),
}))

const originalApi = window.opencoveApi
const selectDirectory = vi.fn<() => Promise<{ path: string; name: string } | null>>()

describe('AddProjectWizardWindow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectDirectory.mockResolvedValue(null)
    window.opencoveApi = {
      meta: { runtime: 'electron' },
      workspace: { selectDirectory },
      workerClient: { getConfig: async () => ({ mode: 'standalone' }) },
      controlSurface: { invoke: async () => ({ endpoints: [] }) },
    } as unknown as typeof window.opencoveApi
  })

  afterEach(() => {
    window.opencoveApi = originalApi
  })

  it.each([false, true])(
    'adds a dropped folder once, without asking anything (remote workers: %s)',
    async remoteWorkersEnabled => {
      render(
        <StrictMode>
          <I18nProvider>
            <AddProjectWizardWindow
              initialLocalPath="/home/me/lumen"
              existingWorkspaces={[]}
              remoteWorkersEnabled={remoteWorkersEnabled}
              onClose={() => undefined}
            />
          </I18nProvider>
        </StrictMode>,
      )
      await waitFor(() => expect(createProject).toHaveBeenCalled())
      expect(createProject).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          defaultLocationKind: 'local',
          defaultLocalRootPath: '/home/me/lumen',
          derivedProjectName: 'lumen',
        }),
      )
      expect(selectDirectory).not.toHaveBeenCalled()
      expect(screen.queryByTestId('workspace-project-create-window')).toBeNull()
    },
  )

  it('picks the first project in the system dialog, and shows the form only if none was picked', async () => {
    let answer: (folder: { path: string; name: string } | null) => void = () => undefined
    selectDirectory.mockImplementation(() => new Promise(resolve => (answer = resolve)))
    const form = () => screen.queryByTestId('workspace-project-create-window')
    const open = () =>
      render(
        <StrictMode>
          <I18nProvider>
            <EndpointOverviewProvider>
              <AddProjectWizardWindow
                existingWorkspaces={[]}
                remoteWorkersEnabled
                onClose={() => undefined}
              />
            </EndpointOverviewProvider>
          </I18nProvider>
        </StrictMode>,
      )

    const first = open()
    await waitFor(() => expect(selectDirectory).toHaveBeenCalledOnce())
    expect(form()).toBeNull()
    await act(async () => answer(null))
    expect(form()).not.toBeNull()
    expect(screen.getByTestId('workspace-project-create-default-location-remote')).toBeVisible()
    expect(createProject).not.toHaveBeenCalled()
    first.unmount()

    open()
    await waitFor(() => expect(selectDirectory).toHaveBeenCalledTimes(2))
    await act(async () => answer({ path: '/home/me/lumen', name: 'lumen' }))
    expect(createProject).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ defaultLocalRootPath: '/home/me/lumen' }),
    )
    expect(form()).toBeNull()
  })
})
