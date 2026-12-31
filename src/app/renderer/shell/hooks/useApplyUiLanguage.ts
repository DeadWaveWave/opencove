import { useEffect } from 'react'
import type { UiLanguage } from '@contexts/settings/domain/agentSettings'
import { applyUiLanguage } from '@app/renderer/i18n'

export function useApplyUiLanguage(language: UiLanguage): void {
  useEffect(() => {
    void applyUiLanguage(language)
  }, [language])
}
