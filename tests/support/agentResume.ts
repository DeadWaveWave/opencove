import fs from 'node:fs/promises'
import { AgentCompletionTracker } from '../../src/app/renderer/shell/utils/agentCompletionTracker'
import type { ClaudeTranscriptObservation } from '../../src/shared/runtime/agentHook/claudeTranscript'
import { normalizeClaudeHookEnvelope } from '../../src/app/main/controlSurface/agentHook/claudeHookProtocol'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { AgentRunStateRegistry } from '../../src/contexts/agent/application/AgentRunStateRegistry'
import { AgentRunStateRuntime } from '../../src/contexts/agent/application/AgentRunStateRuntime'
import { createSessionStateWatcherController } from '../../src/contexts/terminal/presentation/main-ipc/sessionStateWatcher'
import { createAgentSessionObservation } from '../../src/contexts/agent/infrastructure/watchers/createAgentSessionObservation'
import { projectAgentRuntimeObservation } from '../../src/contexts/workspace/presentation/renderer/utils/agentRuntimeObservation'
import { resolveAgentPresentation } from '../../src/contexts/workspace/presentation/renderer/utils/agentPresentation'
import type { TerminalNodeData } from '../../src/contexts/workspace/presentation/renderer/types'
import type { AgentRunEvent } from '../../src/shared/contracts/dto/agentRunState'
import type { AgentProviderId, TerminalSessionStateEvent } from '../../src/shared/contracts/dto'
import { setPromptSubmissionEvidence } from '../../src/shared/runtime/agentHook/claudePromptEvidence'

export const probe = readFileSync('tests/fixtures/claude/resume/probe-transcript.jsonl', 'utf8')
  .trim()
  .split('\n')
export const jsonl = (records: unknown[]) => records.map(r => JSON.stringify(r)).join('\n') + '\n'
export const normalHistory = probe.slice(0, 42).join('\n') + '\n'
export const idleCompaction = jsonl([
  { type: 'system', subtype: 'away_summary' },
  { type: 'last-prompt' },
  { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } },
  {
    type: 'user',
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    promptId: 'summary',
    uuid: 'summary-record',
    message: { content: 'Summary.' },
  },
  { type: 'attachment' },
  { type: 'system', subtype: 'informational', message: 'Compacted while idle.' },
  { type: 'mode' },
])
export const histories = [
  { row: 'R1', provider: 'claude-code', history: normalHistory + idleCompaction },
  { row: 'R2', provider: 'claude-code', history: probe.join('\n') + '\n' },
  { row: 'R3', provider: 'claude-code', history: probe.slice(0, 30).join('\n') + '\n' },
  {
    row: 'R4',
    provider: 'codex',
    history: jsonl([{ type: 'event_msg', payload: { type: 'task_started' } }]),
  },
  { row: 'R5', provider: 'claude-code', history: normalHistory },
] as const

export async function resumeFixture(
  history: string,
  provider: AgentProviderId = 'claude-code',
  options: { terminal?: boolean; failedHooks?: boolean } = {},
) {
  await fs.mkdir('test-results', { recursive: true })
  const directory = await fs.mkdtemp(join(process.cwd(), 'test-results/resume-'))
  const filePath = join(directory, 'session.jsonl')
  await fs.writeFile(filePath, history)
  let id = 0
  const registry = new AgentRunStateRegistry({
    epoch: 'worker',
    now: Date.now,
    createTurnId: () => `turn-${++id}`,
    schedule: (run, delay) => {
      const timer = setTimeout(run, delay)
      return () => clearTimeout(timer)
    },
  })
  const runtime = new AgentRunStateRuntime(registry, Date.now)
  runtime.captureLaunchIdentity('s', 'node')
  runtime.metadata({
    sessionId: 's',
    resumeSessionId: 'provider',
    agentProvider: provider,
    agentLaunchKind: options.terminal ? 'terminal' : 'managed',
    hookCoverage: 'lifecycle',
    hookInstallState: options.failedHooks ? 'error' : 'installed',
  })
  const events: AgentRunEvent[] = []
  const cursor = registry.list()
  registry.subscribe({ epoch: cursor.epoch, afterSeq: cursor.seq }, {}, e => events.push(e))
  const projections: TerminalSessionStateEvent[] = []
  const tracker = new AgentCompletionTracker(0)
  const cues: string[] = []
  let data = { kind: 'agent', sessionId: 's', status: 'standby' } as TerminalNodeData
  runtime.subscribeProjections(event => {
    projections.push(event)
    if (event.agentRunState && tracker.consume(event.agentRunState, false)) {
      cues.push(event.sessionId)
    }
    data = projectAgentRuntimeObservation(data, event)?.data ?? data
  })
  if (!options.terminal) {
    runtime.observe({ sessionId: 's', source: 'launch', state: 'standby' })
  }
  const raw: TerminalSessionStateEvent[] = []
  const records: ClaudeTranscriptObservation[] = []
  const errors: string[] = []
  const controller = createSessionStateWatcherController({
    sessionObservation: createAgentSessionObservation(),
    sendToAllWindows: () => {},
    reportIssue: e => errors.push(e),
    onState: e => {
      raw.push(e)
      runtime.observe(e)
    },
    onMetadata: e => runtime.metadata(e),
    onClaudeTranscript: r => {
      records.push(r)
      runtime.observeClaudeTranscript(r)
    },
    sessionDiscovery: {
      capture: () => ({
        isCurrent: () => true,
        resolve: async () => ({ resumeSessionId: 'provider', filePath }),
      }),
    },
  })
  const snapshot = () => registry.get({ sessionId: 's' })!
  const completions = () => events.filter(e => e.type === 'agent.turn_completed')
  const label = () => resolveAgentPresentation(data).status
  const report = () => ({
    state: snapshot().state,
    quality: snapshot().quality,
    source: snapshot().source,
    lastEndedTurn: snapshot().lastEndedTurn,
    completions: completions().length,
    cues: cues.length,
    label: label(),
  })
  const dispose = async () => {
    controller.dispose()
    runtime.dispose()
    await fs.rm(directory, { recursive: true, force: true })
  }
  controller.start({
    sessionId: 's',
    provider,
    cwd: directory,
    launchMode: 'resume',
    resumeSessionId: 'provider',
    startedAtMs: Date.now(),
  })
  try {
    await vi.waitFor(() => {
      expect(errors).toEqual([])
      expect(raw.some(e => e.baseline)).toBe(true)
    })
  } catch (e) {
    await dispose()
    throw e
  }
  return {
    runtime,
    registry,
    raw,
    records,
    snapshot,
    completions,
    projections,
    cues,
    label,
    report,
    dispose,
    append: async (content: string) => {
      const readLines = () =>
        records.filter(r => r.position > 0 && r.record?.kind !== 'checkpoint').length
      const expected = readLines() + content.trimEnd().split('\n').length
      const states = raw.length
      await fs.appendFile(filePath, content)
      await vi.waitFor(() => {
        expect(errors).toEqual([])
        if (provider === 'claude-code') {
          expect(readLines()).toBe(expected)
        } else {
          expect(raw.length).toBeGreaterThan(states)
        }
      })
    },
    hook: (name: string) => {
      if (provider === 'claude-code') {
        const envelope = normalizeClaudeHookEnvelope({
          hook_event_name: name,
          session_id: 'provider',
          transcript_path: filePath,
          cwd: directory,
          source: 'compact',
        })!
        if (envelope.state === null) {
          return
        }
      }
      const e: TerminalSessionStateEvent = {
        sessionId: 's',
        source: provider === 'codex' ? 'codex_hook' : 'claude_hook',
        hookEventName: name,
        state: ['Stop', 'PostCompact'].includes(name) ? 'standby' : 'working',
      }
      setPromptSubmissionEvidence(e, { providerSessionId: 'provider', promptId: 'live-prompt' })
      runtime.observe(e)
    },
  }
}
