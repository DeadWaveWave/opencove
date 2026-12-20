import { useAppState } from '@app/renderer/appStatePort/appStatePort'

export function openQuickMenuSettings(): void {
  const store = useAppState.getState()
  store.setSettingsOpenPageId('quick-menu')
  store.setIsSettingsOpen(true)
}
