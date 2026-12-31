import type {
  AgentHookInstallState,
  AgentHookStateSource,
  AgentLaunchKind,
  TerminalSessionState,
} from '../../../shared/contracts/dto'

// Measured against a real 59,993-record Codex session (186 compactions): compaction itself is
// effectively instantaneous (median 1.6s to the next write, and the record following a compaction
// always lands in the same second). The only silences that exceeded the old 120s lease came from
// long model generation, reaching 169.5s. A 120s lease therefore expired while the agent was still
// genuinely working. 180s covers the observed worst case with headroom.
export const AGENT_HOOK_FRESHNESS_MS = 180_000

export interface AgentRunStateSignal {
  state: TerminalSessionState
  observedAtMs: number
  source?: AgentHookStateSource
  degraded?: boolean
  baseline?: boolean
  launchKind?: AgentLaunchKind
}

export interface AgentRunStateAuthorityInput {
  hookInstallState: AgentHookInstallState | null
  lastHookSignal: AgentRunStateSignal | null
  lastSessionFileSignal: AgentRunStateSignal | null
  lastLaunchSignal?: AgentRunStateSignal | null
  nowMs: number
  hookFreshnessMs?: number
}

export interface AgentRunStateAuthorityDecision {
  source: AgentHookStateSource | 'session_file' | 'launch' | null
  state: TerminalSessionState | null
  degraded: boolean
  hookHealth: 'pending' | 'fresh' | 'stale' | 'unavailable' | 'not_applicable'
  nextTransitionAtMs: number | null
}

function selectSessionFile(
  signal: AgentRunStateSignal | null,
  launchSignal: AgentRunStateSignal | null,
  options: {
    degraded: boolean
    hookHealth: AgentRunStateAuthorityDecision['hookHealth']
  },
): AgentRunStateAuthorityDecision {
  const launchFallback = !signal && launchSignal?.degraded === true ? launchSignal : null
  const selectedSignal = signal ?? launchFallback
  // History belongs to the previous process. Only an idle managed launch can bound
  // its non-idle baseline; missing/degraded evidence retains its existing meaning.
  const idleManagedBaseline =
    signal?.baseline === true &&
    signal.state !== 'standby' &&
    launchSignal?.launchKind === 'managed' &&
    launchSignal.state === 'standby' &&
    !options.degraded &&
    !signal.degraded
  return {
    source: signal ? 'session_file' : launchFallback ? 'launch' : null,
    state: idleManagedBaseline ? 'standby' : (selectedSignal?.state ?? null),
    degraded: options.degraded || selectedSignal?.degraded === true,
    hookHealth: launchFallback ? 'unavailable' : options.hookHealth,
    nextTransitionAtMs: null,
  }
}

export function resolveAgentRunStateAuthority(
  input: AgentRunStateAuthorityInput,
): AgentRunStateAuthorityDecision {
  if (input.hookInstallState === null || input.hookInstallState === 'not_required') {
    return selectSessionFile(input.lastSessionFileSignal, input.lastLaunchSignal ?? null, {
      degraded: false,
      hookHealth: 'not_applicable',
    })
  }

  if (input.hookInstallState !== 'installed') {
    return selectSessionFile(input.lastSessionFileSignal, input.lastLaunchSignal ?? null, {
      degraded: true,
      hookHealth: 'unavailable',
    })
  }

  const hookSignal = input.lastHookSignal
  if (!hookSignal) {
    // Installation is not an observation. Before the first signal there is no working lease
    // to expire (a notify bridge without hooks can stay silent for an entire turn).
    return selectSessionFile(input.lastSessionFileSignal, input.lastLaunchSignal ?? null, {
      degraded: false,
      hookHealth: 'pending',
    })
  }

  // Waiting and standby are quiet by definition. Only working is a renewable lease: silence while
  // blocked on a person or while idle is not evidence that the hook channel failed.
  if (hookSignal.state !== 'working') {
    return {
      source: hookSignal.source ?? 'claude_hook',
      state: hookSignal.state,
      degraded: false,
      hookHealth: 'fresh',
      nextTransitionAtMs: null,
    }
  }

  const freshnessMs = input.hookFreshnessMs ?? AGENT_HOOK_FRESHNESS_MS
  const deadline = hookSignal.observedAtMs + freshnessMs
  if (input.nowMs < deadline) {
    return {
      source: hookSignal.source ?? 'claude_hook',
      state: hookSignal.state,
      degraded: false,
      hookHealth: 'fresh',
      nextTransitionAtMs: deadline,
    }
  }

  return selectSessionFile(input.lastSessionFileSignal, input.lastLaunchSignal ?? null, {
    degraded: true,
    hookHealth: 'stale',
  })
}
