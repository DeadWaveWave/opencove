import { useMemo } from 'react'
import type { AgentSettings } from '@contexts/settings/domain/agentSettings'
import { formatKeyChord, resolveCommandCenterChord } from '@contexts/settings/domain/keybindings'

/** The key that opens the Command Center wherever the focus is, a terminal included. */
export function useCommandCenterShortcutHint(keybindings: AgentSettings['keybindings']): string {
  const platform =
    typeof window !== 'undefined' && window.opencoveApi?.meta?.platform
      ? window.opencoveApi.meta.platform
      : undefined

  const chord = useMemo(
    () => resolveCommandCenterChord({ overrides: keybindings, platform }),
    [keybindings, platform],
  )

  return formatKeyChord(platform, chord) || '—'
}
