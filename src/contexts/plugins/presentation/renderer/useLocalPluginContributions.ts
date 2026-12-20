import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import {
  isPluginContributionEnabled,
  type PluginContribution,
} from '@contexts/settings/domain/pluginSettings'
import { usePluginRegistry } from './usePluginRegistry'

export function useLocalPluginContributions(contribution: PluginContribution) {
  const { plugins } = usePluginRegistry()
  const settings = useAppState(state => state.agentSettings)
  return plugins.filter(
    plugin =>
      plugin.source === 'local' &&
      plugin.enabled !== false &&
      plugin.status === 'ready' &&
      plugin[contribution] &&
      isPluginContributionEnabled(settings, plugin.id, contribution),
  )
}
