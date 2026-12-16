import { waitForSessionReadRetry } from '../AgentSessionReadLifetime'
import type { AgentProviderId } from '@shared/contracts/dto'
import { listCodexSessionFiles, resolveCodexSessionTimestampMs } from './CodexSessionFiles'
import {
  findGeminiResumeSessionId,
  findOpenCodeResumeSessionId,
} from './AgentSessionLocatorProviders'
import { selectNearestAgentSessionId } from './AgentSessionCandidateSelector'
import {
  findKimiResumeSessionId,
  findPiResumeSessionId,
} from './AgentSessionLocatorProviders.piKimi'

interface LocateAgentResumeSessionInput {
  provider: AgentProviderId
  cwd: string
  startedAtMs: number
  timeoutMs?: number
  signal?: AbortSignal
}

const POLL_INTERVAL_MS = 200
const DEFAULT_TIMEOUT_MS = 2600
const CODEX_CANDIDATE_WINDOW_MS = 20_000

async function findCodexResumeSessionId(
  cwd: string,
  startedAtMs: number,
  signal?: AbortSignal,
): Promise<string | null> {
  const files = await listCodexSessionFiles({ cwd, startedAtMs, signal })
  return selectNearestAgentSessionId({
    candidates: files.map(meta => ({
      sessionId: meta.sessionId,
      timestampMs: resolveCodexSessionTimestampMs(meta, startedAtMs),
    })),
    startedAtMs,
    maxDistanceMs: CODEX_CANDIDATE_WINDOW_MS,
  })
}

type ResumeSessionLocator = (
  cwd: string,
  startedAtMs: number,
  signal?: AbortSignal,
) => Promise<string | null>

/**
 * Directory-and-time discovery of a provider's resume id. `null` means the provider's
 * conversation identity never comes from discovery (a missing entry is a compile error).
 */
const RESUME_SESSION_LOCATORS: Readonly<Record<AgentProviderId, ResumeSessionLocator | null>> = {
  // A directory and timestamp cannot identify which Claude invocation owns a transcript.
  // Managed launches supply --session-id; SessionStart hooks identify terminal launches.
  'claude-code': null,
  codex: findCodexResumeSessionId,
  opencode: async (cwd, startedAtMs, signal) =>
    await findOpenCodeResumeSessionId(cwd, startedAtMs, signal),
  gemini: async (cwd, startedAtMs) => await findGeminiResumeSessionId(cwd, startedAtMs),
  pi: async (cwd, startedAtMs) => await findPiResumeSessionId(cwd, startedAtMs),
  kimi: async (cwd, startedAtMs) => await findKimiResumeSessionId(cwd, startedAtMs),
  // agy reports its conversation id itself (title command); a directory scan cannot tell which
  // agy window owns a conversation.
  antigravity: null,
}

async function tryFindResumeSessionId(
  locator: ResumeSessionLocator,
  cwd: string,
  startedAtMs: number,
  signal?: AbortSignal,
): Promise<string | null> {
  signal?.throwIfAborted()
  return await locator(cwd, startedAtMs, signal)
}

async function pollResumeSessionId(
  locator: ResumeSessionLocator,
  cwd: string,
  startedAtMs: number,
  deadline: number,
  signal?: AbortSignal,
): Promise<string | null> {
  signal?.throwIfAborted()
  const detected = await tryFindResumeSessionId(locator, cwd, startedAtMs, signal)
  signal?.throwIfAborted()
  if (detected) {
    return detected
  }

  if (Date.now() > deadline) {
    return null
  }

  await waitForSessionReadRetry(POLL_INTERVAL_MS, signal)
  return await pollResumeSessionId(locator, cwd, startedAtMs, deadline, signal)
}

export async function locateAgentResumeSessionId({
  provider,
  cwd,
  startedAtMs,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
}: LocateAgentResumeSessionInput): Promise<string | null> {
  signal?.throwIfAborted()
  const locator = RESUME_SESSION_LOCATORS[provider]
  if (!locator) {
    return null
  }

  if (timeoutMs <= 0) {
    const detected = await tryFindResumeSessionId(locator, cwd, startedAtMs, signal)
    signal?.throwIfAborted()
    return detected
  }

  const deadline = Date.now() + timeoutMs
  return await pollResumeSessionId(locator, cwd, startedAtMs, deadline, signal)
}
