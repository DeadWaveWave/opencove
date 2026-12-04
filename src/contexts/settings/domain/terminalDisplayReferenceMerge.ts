import { canonicalContent, mergeValue } from '../../../shared/sync/mergeValue'
import type { AgentSettings } from './agentSettings.types'
import {
  isTerminalDisplayReferenceCurrent,
  isTerminalDisplayReferenceForProfile,
  type TerminalDisplayReference,
} from './terminalDisplayCalibration'

type Profile = Pick<AgentSettings, 'terminalFontSize' | 'terminalFontFamily'>

function isCurrentForProfile(reference: TerminalDisplayReference | null, profile: Profile) {
  return (
    isTerminalDisplayReferenceForProfile(reference, profile) &&
    isTerminalDisplayReferenceCurrent(reference)
  )
}

/**
 * The display baseline is set once per (profile, algorithm version) and merged as ONE value,
 * never field by field (a mixed measurement describes no real display).
 * - The ancestor had no current baseline for the merged profile but latest does: another client
 *   saved the first baseline, so it wins whatever local captured meanwhile.
 * - Otherwise a change on top of a current baseline is deliberate: last writer wins.
 */
export function mergeTerminalDisplayReference(
  latest: TerminalDisplayReference | null,
  local: TerminalDisplayReference | null,
  ancestor: TerminalDisplayReference | null,
  profile: Profile,
): TerminalDisplayReference | null {
  if (!isCurrentForProfile(ancestor, profile) && isCurrentForProfile(latest, profile)) {
    return latest
  }
  return canonicalContent(local) === canonicalContent(ancestor) ? latest : local
}

export function mergeAgentSettings(
  latest: AgentSettings,
  local: AgentSettings,
  ancestor: AgentSettings | null,
): AgentSettings {
  const merged = ancestor ? mergeValue(latest, local, ancestor) : { ...latest, ...local }
  return {
    ...merged,
    terminalDisplayReference: mergeTerminalDisplayReference(
      latest.terminalDisplayReference,
      local.terminalDisplayReference,
      ancestor?.terminalDisplayReference ?? null,
      merged,
    ),
  }
}
