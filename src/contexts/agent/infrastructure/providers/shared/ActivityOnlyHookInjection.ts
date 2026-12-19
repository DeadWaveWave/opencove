import type { AgentHookInjectionPlanner } from '../../../application/ports/AgentProviderContribution'

/**
 * For a provider typed into a canvas terminal that OpenCove adopts only to know an agent is running
 * there (its agent control level and run activity): the line runs exactly as typed, with no added
 * arguments, environment or hooks.
 */
export const activityOnlyHookInjection: AgentHookInjectionPlanner = {
  prepareHookInjection: async () => ({ args: [], env: {}, hookInstallState: 'skipped' }),
}
