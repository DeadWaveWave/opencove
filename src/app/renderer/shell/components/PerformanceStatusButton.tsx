import React from 'react'
import { ActivityIcon } from '@app/renderer/components/ui/pixelIcons'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { useTranslation } from '@app/renderer/i18n'
import { useRendererDiagnostics } from '@app/renderer/performanceDiagnostics/useRendererDiagnostics'

/** The only header element that shows a sample: it selects the status string, so it re-renders on a change. */
export function PerformanceStatusButton({
  isOpen,
  onToggle,
}: {
  isOpen: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const status = useRendererDiagnostics(state => state.status)
  const statusLabel = t(`performanceMonitor.status.${status}`)

  return (
    <IconButton
      className={`app-header__icon-button app-header__performance-button app-header__performance-button--${status}${
        isOpen ? ' app-header__icon-button--active' : ''
      }`}
      data-testid="app-header-performance-monitor"
      label={t('performanceMonitor.open')}
      aria-pressed={isOpen}
      title={t('performanceMonitor.statusButtonTitle', {
        status: statusLabel,
      })}
      onClick={() => {
        onToggle()
      }}
    >
      <ActivityIcon />
      <span className="app-header__performance-dot" aria-hidden="true" />
    </IconButton>
  )
}
