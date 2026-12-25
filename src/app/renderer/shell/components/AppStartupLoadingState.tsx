import { Button } from '@app/renderer/components/ui/Button'
import { useAppStore } from '../store/useAppStore'
import { toErrorMessage } from '../utils/format'
import { WORKER_CONNECTION_RETRY_EVENT } from '../hooks/workerSync/workerConnectionState'
import React from 'react'
import { useTranslation } from '@app/renderer/i18n'

/**
 * The window while the saved state loads: the plain ground the first-run scene and the canvas also
 * start from. The name only appears when loading takes long enough to notice.
 */
export function AppStartupLoadingState(): React.JSX.Element {
  const { t } = useTranslation()
  const connectionError = useAppStore(state => state.workerConnectionError)

  return (
    <div
      className={`app-startup-state${connectionError ? ' app-startup-state--failed' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="first-run__content">
        <h1 className="first-run__wordmark">OpenCove</h1>
        {connectionError ? (
          <>
            <p className="first-run__line" role="alert">
              {toErrorMessage(connectionError)}
            </p>
            <Button
              className="first-run__add"
              onClick={() => window.dispatchEvent(new Event(WORKER_CONNECTION_RETRY_EVENT))}
            >
              {t('messages.workerConnectionRetry')}
            </Button>
          </>
        ) : (
          <p className="first-run__line">{t('appStartupState.title')}</p>
        )}
      </div>
    </div>
  )
}
