import React from 'react'
import { classNames } from '@app/renderer/components/ui/classNames'
import { SegmentedControl } from '@app/renderer/components/ui/SegmentedControl'
import type { TranslateFn } from '@app/renderer/i18n'
import { CoveSelect } from '@app/renderer/components/CoveSelect'

export type DefaultLocationKind = 'local' | 'remote'

export function AddProjectWizardDefaultLocationSection({
  t,
  isBusy,
  canBrowseLocal,
  showRemote,
  browseFirst,
  remoteEndpointsCount,
  endpointOptions,
  defaultLocationKind,
  defaultLocalRootPath,
  defaultRemoteEndpointId,
  defaultRemoteRootPath,
  remoteStatusSlot,
  onChangeDefaultLocationKind,
  onChangeDefaultLocalRootPath,
  onBrowseDefaultLocalRootPath,
  onChangeDefaultRemoteEndpointId,
  onChangeDefaultRemoteRootPath,
  onBrowseDefaultRemoteRootPath,
  addRemoteEndpointButtonRef,
  onAddRemoteEndpoint,
}: {
  t: TranslateFn
  isBusy: boolean
  canBrowseLocal: boolean
  showRemote: boolean
  /** Choosing a folder is the next step, so its button leads. */
  browseFirst: boolean
  remoteEndpointsCount: number
  endpointOptions: Array<{ value: string; label: string }>
  defaultLocationKind: DefaultLocationKind
  defaultLocalRootPath: string
  defaultRemoteEndpointId: string
  defaultRemoteRootPath: string
  remoteStatusSlot?: React.ReactNode
  onChangeDefaultLocationKind: (kind: DefaultLocationKind) => void
  onChangeDefaultLocalRootPath: (value: string) => void
  onBrowseDefaultLocalRootPath: () => void
  onChangeDefaultRemoteEndpointId: (value: string) => void
  onChangeDefaultRemoteRootPath: (value: string) => void
  onBrowseDefaultRemoteRootPath: () => void
  addRemoteEndpointButtonRef?: React.RefObject<HTMLButtonElement | null>
  onAddRemoteEndpoint: () => void
}): React.JSX.Element {
  const effectiveDefaultLocationKind: DefaultLocationKind = showRemote
    ? defaultLocationKind
    : 'local'
  const locationLabelId = React.useId()
  const browseClassName = classNames(
    'cove-window__action',
    browseFirst ? 'cove-window__action--primary' : 'cove-window__action--ghost',
  )

  return (
    <div className="cove-window__field-row">
      <div className="cove-window__label-row">
        <label id={locationLabelId}>{t('addProjectWizard.defaultLocationLabel')}</label>
        {showRemote ? (
          <SegmentedControl
            testId="workspace-project-create-default-location"
            labelledBy={locationLabelId}
            value={defaultLocationKind}
            disabled={isBusy}
            options={[
              {
                value: 'local',
                label: t('addProjectWizard.defaultLocationLocal'),
                testId: 'workspace-project-create-default-location-local',
              },
              {
                value: 'remote',
                label: t('addProjectWizard.defaultLocationRemote'),
                testId: 'workspace-project-create-default-location-remote',
              },
            ]}
            onValueChange={onChangeDefaultLocationKind}
          />
        ) : null}
      </div>

      {effectiveDefaultLocationKind === 'local' ? (
        <div className="cove-window__section-card cove-window__section-card--subtle">
          <div className="cove-window__path-row cove-window__path-row--single-action">
            <input
              className="cove-field"
              type="text"
              value={defaultLocalRootPath}
              onChange={event => onChangeDefaultLocalRootPath(event.target.value)}
              disabled={isBusy}
              placeholder={t('addProjectWizard.localPathPlaceholder')}
              data-testid="workspace-project-create-default-local-root"
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className={browseClassName}
              disabled={isBusy || !canBrowseLocal}
              onClick={() => onBrowseDefaultLocalRootPath()}
              data-testid="workspace-project-create-default-local-browse"
            >
              {t('addProjectWizard.browse')}
            </button>
          </div>
        </div>
      ) : (
        <div className="cove-window__section-card">
          {remoteEndpointsCount === 0 ? (
            <div className="cove-window__empty-card">
              <div className="cove-window__section-card-heading">
                <strong>{t('addProjectWizard.noRemoteWorkersTitle')}</strong>
                <span>{t('addProjectWizard.noRemoteWorkersHint')}</span>
              </div>
              <button
                ref={addRemoteEndpointButtonRef}
                type="button"
                className="cove-window__action cove-window__action--primary"
                disabled={isBusy}
                data-testid="workspace-project-create-open-endpoints"
                onClick={() => {
                  onAddRemoteEndpoint()
                }}
              >
                {t('addProjectWizard.openEndpointsAction')}
              </button>
            </div>
          ) : (
            <div className="cove-window__stack cove-window__stack--tight">
              <CoveSelect
                testId="workspace-project-create-default-remote-endpoint"
                value={defaultRemoteEndpointId}
                options={endpointOptions}
                disabled={isBusy || endpointOptions.length === 0}
                showTriggerBadge={false}
                onChange={nextValue => onChangeDefaultRemoteEndpointId(nextValue)}
              />
              {remoteStatusSlot ?? null}
              <div className="cove-window__path-row cove-window__path-row--single-action">
                <input
                  className="cove-field"
                  type="text"
                  value={defaultRemoteRootPath}
                  onChange={event => onChangeDefaultRemoteRootPath(event.target.value)}
                  disabled={isBusy}
                  placeholder={t('addProjectWizard.remotePathPlaceholder')}
                  data-testid="workspace-project-create-default-remote-root"
                />
                <button
                  type="button"
                  className={browseClassName}
                  disabled={isBusy || defaultRemoteEndpointId.trim().length === 0}
                  data-testid="workspace-project-create-default-remote-browse"
                  onClick={() => {
                    onBrowseDefaultRemoteRootPath()
                  }}
                >
                  {t('addProjectWizard.browse')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
