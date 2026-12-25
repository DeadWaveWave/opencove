import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { classNames } from '@app/renderer/components/ui/classNames'
import { FolderPlusIcon } from '@app/renderer/components/ui/pixelIcons'
import {
  AnchoredOperationPopover,
  type AnchoredOperationPopoverAnchor,
} from '@app/renderer/components/AnchoredOperationPopover'
import { useTranslation } from '@app/renderer/i18n'
import { EndpointRegistrationDialog } from '@contexts/settings/presentation/renderer/settingsPanel/EndpointRegistrationDialog'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import { basename } from '../utils/pathHelpers'
import { RemoteDirectoryPickerWindow } from './RemoteDirectoryPickerWindow'
import { RemoteEndpointStatusSlot } from './RemoteEndpointStatusSlot'
import {
  AddProjectWizardDefaultLocationSection,
  type DefaultLocationKind,
} from './addProjectWizard/AddProjectWizardDefaultLocationSection'
import type { RemotePickerState } from './addProjectWizard/helpers'
import { useAddProjectWizardCreateProject } from './addProjectWizard/useAddProjectWizardCreateProject'
import { useAddProjectWizardRemoteEndpoints } from './addProjectWizard/useAddProjectWizardRemoteEndpoints'

export function AddProjectWizardWindow({
  anchor = { x: 24, y: 64 },
  initialLocalPath = null,
  existingWorkspaces,
  remoteWorkersEnabled,
  onClose,
}: {
  anchor?: AnchoredOperationPopoverAnchor
  /** A folder of this computer to add at once; the form only opens if that fails. */
  initialLocalPath?: string | null
  existingWorkspaces: WorkspaceState[]
  remoteWorkersEnabled: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const [defaultLocationKind, setDefaultLocationKind] = useState<DefaultLocationKind>('local')
  const [defaultLocalRootPath, setDefaultLocalRootPath] = useState('')
  const [defaultLocalMountName, setDefaultLocalMountName] = useState('')
  const [defaultRemoteEndpointId, setDefaultRemoteEndpointId] = useState('')
  const [defaultRemoteRootPath, setDefaultRemoteRootPath] = useState('')
  const [defaultRemoteMountName, setDefaultRemoteMountName] = useState('')
  const [unusedExtraRemoteEndpointId, setUnusedExtraRemoteEndpointId] = useState('')
  const [remotePicker, setRemotePicker] = useState<RemotePickerState | null>(null)
  const [isEndpointRegistrationOpen, setIsEndpointRegistrationOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [homeWorkerMode, setHomeWorkerMode] = useState<'standalone' | 'local' | 'remote' | null>(
    null,
  )
  const [isWorkerModeResolved, setIsWorkerModeResolved] = useState(false)
  const didStartAtOnceRef = useRef(false)
  // The first project needs no form either: it is a folder to pick, and the form is what is left
  // when nothing was picked.
  const [isAddingAtOnce, setIsAddingAtOnce] = useState(
    initialLocalPath !== null || existingWorkspaces.length === 0,
  )
  if (isAddingAtOnce && error !== null) {
    setIsAddingAtOnce(false)
  }
  const addRemoteEndpointButtonRef = useRef<HTMLButtonElement | null>(null)

  const {
    remoteOverviews,
    endpointOptions,
    defaultRemoteOverview,
    endpointError,
    busyByEndpointId,
    reloadRemoteOverviews,
    runRemoteEndpointAction,
    reconnectRemoteEndpoint,
  } = useAddProjectWizardRemoteEndpoints({
    remoteWorkersEnabled,
    t,
    defaultRemoteEndpointId,
    setDefaultRemoteEndpointId,
    extraRemoteEndpointId: unusedExtraRemoteEndpointId,
    setExtraRemoteEndpointId: setUnusedExtraRemoteEndpointId,
    setError,
  })

  const canBrowseLocal =
    typeof window !== 'undefined' &&
    window.opencoveApi?.meta?.runtime === 'electron' &&
    homeWorkerMode !== 'remote'

  useEffect(() => {
    let cancelled = false
    void window.opencoveApi.workerClient
      .getConfig()
      .then(config => {
        if (!cancelled) {
          setHomeWorkerMode(config.mode)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHomeWorkerMode(null)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsWorkerModeResolved(true)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const derivedProjectName = useMemo(() => {
    const rootPath = defaultLocationKind === 'local' ? defaultLocalRootPath : defaultRemoteRootPath
    return basename(rootPath).trim()
  }, [defaultLocalRootPath, defaultLocationKind, defaultRemoteRootPath])

  const createProject = useAddProjectWizardCreateProject({
    t,
    existingWorkspaces,
    onClose,
    isBusy,
    setIsBusy,
    setError,
    derivedProjectName,
    defaultLocationKind,
    defaultLocalRootPath,
    defaultLocalMountName,
    defaultRemoteEndpointId,
    defaultRemoteRootPath,
    defaultRemoteMountName,
    extraMounts: [],
  })

  const addLocalFolder = useCallback(
    async (path: string, name: string) => {
      setDefaultLocationKind('local')
      setDefaultLocalRootPath(path)
      setDefaultLocalMountName(name)
      await createProject({
        derivedProjectName: name || basename(path),
        defaultLocationKind: 'local',
        defaultLocalRootPath: path,
        defaultLocalMountName: name,
        extraMounts: [],
      })
    },
    [createProject],
  )

  const chooseLocalFolder = useCallback(async () => {
    if (!canBrowseLocal || isBusy) {
      return
    }

    const selected = await window.opencoveApi.workspace.selectDirectory().catch(() => null)
    if (!selected) {
      if (remoteWorkersEnabled) {
        setIsAddingAtOnce(false)
      } else {
        onClose()
      }
      return
    }

    await addLocalFolder(selected.path, selected.name)
  }, [addLocalFolder, canBrowseLocal, isBusy, onClose, remoteWorkersEnabled])

  useEffect(() => {
    if (!isWorkerModeResolved || !canBrowseLocal || didStartAtOnceRef.current) {
      return
    }
    if (initialLocalPath !== null) {
      didStartAtOnceRef.current = true
      void addLocalFolder(initialLocalPath, basename(initialLocalPath))
    } else if (isAddingAtOnce || !remoteWorkersEnabled) {
      didStartAtOnceRef.current = true
      void chooseLocalFolder()
    }
  }, [
    addLocalFolder,
    canBrowseLocal,
    chooseLocalFolder,
    initialLocalPath,
    isAddingAtOnce,
    isWorkerModeResolved,
    remoteWorkersEnabled,
  ])

  const openRemotePicker = useCallback(() => {
    const endpointId = defaultRemoteEndpointId.trim()
    if (endpointId.length === 0) {
      return
    }

    const endpointLabel =
      endpointOptions.find(option => option.value === endpointId)?.label ?? endpointId
    setRemotePicker({
      endpointId,
      endpointLabel,
      initialPath: defaultRemoteRootPath.trim() || null,
    })
  }, [defaultRemoteEndpointId, defaultRemoteRootPath, endpointOptions])

  if ((isAddingAtOnce || !remoteWorkersEnabled) && canBrowseLocal && !error) {
    return null
  }

  const displayError = error ?? endpointError
  const needsFolder =
    defaultLocationKind === 'local'
      ? canBrowseLocal && defaultLocalRootPath.trim().length === 0
      : defaultRemoteRootPath.trim().length === 0

  return (
    <>
      {remotePicker === null ? (
        <AnchoredOperationPopover
          anchor={anchor}
          ariaLabel={t('addProjectWizard.title')}
          className={classNames(
            'workspace-project-create-popover',
            isEndpointRegistrationOpen && 'workspace-project-create-popover--behind-dialog',
          )}
          dismissDisabled={isBusy}
          estimatedHeight={defaultLocationKind === 'remote' ? 430 : 280}
          estimatedWidth={360}
          onDismiss={onClose}
          testId="workspace-project-create-window"
        >
          <section className="workspace-project-create">
            <header className="workspace-project-create__header">
              <span className="workspace-project-create__icon" aria-hidden="true">
                <FolderPlusIcon size={18} />
              </span>
              <div>
                <h3>{t('addProjectWizard.title')}</h3>
                <p>{t('addProjectWizard.description')}</p>
              </div>
            </header>

            {displayError ? (
              <p className="cove-window__error" data-testid="workspace-project-create-error">
                {displayError}
              </p>
            ) : null}

            <AddProjectWizardDefaultLocationSection
              t={t}
              isBusy={isBusy}
              canBrowseLocal={canBrowseLocal}
              showRemote={remoteWorkersEnabled}
              browseFirst={needsFolder}
              remoteEndpointsCount={remoteOverviews.length}
              endpointOptions={endpointOptions}
              defaultLocationKind={defaultLocationKind}
              defaultLocalRootPath={defaultLocalRootPath}
              defaultRemoteEndpointId={defaultRemoteEndpointId}
              defaultRemoteRootPath={defaultRemoteRootPath}
              remoteStatusSlot={
                <RemoteEndpointStatusSlot
                  t={t}
                  overview={defaultRemoteOverview}
                  busyByEndpointId={busyByEndpointId}
                  compact
                  showIdentity={false}
                  testIdPrefix="workspace-project-create-default-remote-status"
                  onRunAction={endpointId => {
                    void runRemoteEndpointAction(endpointId)
                  }}
                  onReconnect={endpointId => {
                    void reconnectRemoteEndpoint(endpointId)
                  }}
                />
              }
              onChangeDefaultLocationKind={setDefaultLocationKind}
              onChangeDefaultLocalRootPath={value => {
                setDefaultLocalRootPath(value)
                setDefaultLocalMountName(basename(value))
              }}
              onBrowseDefaultLocalRootPath={() => {
                void chooseLocalFolder()
              }}
              onChangeDefaultRemoteEndpointId={setDefaultRemoteEndpointId}
              onChangeDefaultRemoteRootPath={value => {
                setDefaultRemoteRootPath(value)
                setDefaultRemoteMountName(basename(value))
              }}
              onBrowseDefaultRemoteRootPath={openRemotePicker}
              addRemoteEndpointButtonRef={addRemoteEndpointButtonRef}
              onAddRemoteEndpoint={() => {
                setError(null)
                setIsEndpointRegistrationOpen(true)
              }}
            />

            <div className="workspace-project-create__actions">
              <button
                type="button"
                className="cove-window__action cove-window__action--ghost"
                disabled={isBusy}
                onClick={onClose}
                data-testid="workspace-project-create-cancel"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className={classNames(
                  'cove-window__action',
                  needsFolder ? 'cove-window__action--ghost' : 'cove-window__action--primary',
                )}
                disabled={isBusy}
                onClick={() => {
                  void createProject()
                }}
                data-testid="workspace-project-create-confirm"
              >
                {isBusy ? t('common.loading') : t('common.add')}
              </button>
            </div>
          </section>

          <EndpointRegistrationDialog
            isOpen={isEndpointRegistrationOpen}
            returnFocus={addRemoteEndpointButtonRef}
            onCancel={() => {
              setIsEndpointRegistrationOpen(false)
            }}
            onRegistered={async endpointId => {
              const refreshedOverviews = await reloadRemoteOverviews()
              if (
                !refreshedOverviews?.some(overview => overview.endpoint.endpointId === endpointId)
              ) {
                throw new Error(t('settingsPanel.endpoints.register.refreshFailed'))
              }

              setDefaultRemoteEndpointId(endpointId)
              setIsEndpointRegistrationOpen(false)
            }}
          />
        </AnchoredOperationPopover>
      ) : null}

      <RemoteDirectoryPickerWindow
        isOpen={remotePicker !== null}
        endpointId={remotePicker?.endpointId ?? ''}
        endpointLabel={remotePicker?.endpointLabel ?? ''}
        initialPath={remotePicker?.initialPath ?? null}
        onCancel={() => {
          setRemotePicker(null)
        }}
        onSelect={path => {
          setRemotePicker(null)
          setDefaultRemoteRootPath(path)
          setDefaultRemoteMountName(basename(path))
        }}
      />
    </>
  )
}
