import React from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { useAppStore } from '../store/useAppStore'

/**
 * Says that changes are not saved while the sidebar, which says it otherwise, is out of sight:
 * collapsed, or a closed drawer in a narrow window. A person must never lose work without a word.
 */
export function PersistNoticeRow({
  isSidebarOpen,
}: {
  isSidebarOpen: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const notice = useAppStore(state => state.persistNotice)
  if (isSidebarOpen || !notice) {
    return null
  }
  return (
    <section
      className={`persist-notice-row persist-notice-row--${notice.tone}`}
      aria-label={t('sidebar.persistence')}
      aria-live="polite"
      data-testid="persist-notice-row"
    >
      <strong>{t('sidebar.persistence')}</strong>
      <span>{notice.message}</span>
    </section>
  )
}
