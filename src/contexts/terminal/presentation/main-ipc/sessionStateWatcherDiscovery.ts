import { locateAgentResumeSessionId } from '../../../agent/infrastructure/cli/AgentSessionLocator'
import { findOpenCodeSessionId } from '../../../agent/infrastructure/watchers/OpenCodeSessionApi'
import type { SessionStateWatcherStartInput } from './sessionStateWatcher'

export async function resolveDiscoveredSessionId({
  input,
  startedAtHints,
  locateTimeoutMs,
}: {
  input: SessionStateWatcherStartInput
  startedAtHints: number[]
  locateTimeoutMs: number
}): Promise<string | null> {
  if (input.provider === 'opencode') {
    for (const startedAtMs of startedAtHints) {
      // Prefer filesystem/DB discovery so we can bind the resume session id even if the
      // embedded OpenCode server is still starting up.
      const resolvedFromLocator = await locateAgentResumeSessionId({
        provider: input.provider,
        cwd: input.cwd,
        startedAtMs,
        timeoutMs: locateTimeoutMs,
      })

      if (resolvedFromLocator) {
        return resolvedFromLocator
      }

      if (!input.opencodeBaseUrl) {
        continue
      }

      const resolved = await findOpenCodeSessionId({
        baseUrl: input.opencodeBaseUrl,
        cwd: input.cwd,
        startedAtMs,
      })

      if (resolved) {
        return resolved
      }
    }

    return null
  }

  for (const startedAtMs of startedAtHints) {
    const resolved = await locateAgentResumeSessionId({
      provider: input.provider,
      cwd: input.cwd,
      startedAtMs,
      timeoutMs: locateTimeoutMs,
    })

    if (resolved) {
      return resolved
    }
  }

  return null
}
