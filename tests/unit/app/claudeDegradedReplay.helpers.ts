import fs from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect, vi } from 'vitest'
import { hookChannelFixture } from './claudeHookTranscript.helpers'
import { AgentRunStateRegistry } from '../../../src/contexts/agent/application/AgentRunStateRegistry'
import { AgentRunStateRuntime } from '../../../src/contexts/agent/application/AgentRunStateRuntime'
import { SessionTurnStateWatcher } from '../../../src/contexts/agent/infrastructure/watchers/SessionTurnStateWatcher'
import { createHeadlessPtyRuntime } from '../../../src/app/worker/headlessPtyRuntime'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'
import {
  captureSessionStateObservation,
  createSessionStatePublisher,
} from '../../../src/contexts/terminal/presentation/main-ipc/sessionStateWatcherPublisher'
import type { TerminalSessionStateEvent } from '../../../src/shared/contracts/dto'
import type { ClaudeTranscriptObservation } from '../../../src/shared/runtime/agentHook/claudeTranscript'
import probe from '../../fixtures/claude/lifecycle-2.1.331.json'

export { probe }
export async function degradedReplay() {
  // A clean install has no node_modules/.cache yet; the sharded unit job runs on one.
  await fs.mkdir(resolve('node_modules/.cache'), { recursive: true })
  const root = await fs.mkdtemp(resolve('node_modules/.cache/claude-degraded-'))
  const provider = probe.hooks[0].session_id
  const path = join(root, 'projects', 'p', `${provider}.jsonl`)
  await fs.mkdir(join(root, 'projects', 'p'), { recursive: true })
  await fs.writeFile(path, '{}\n')
  let now = Date.now(),
    relayTime = now,
    turn = 0
  const timers = new Set<{ at: number; run: () => void }>()
  const registry = new AgentRunStateRegistry({
    epoch: 'replay',
    now: () => now,
    createTurnId: () => `t${++turn}`,
    schedule: (run, delay) => {
      const timer = { at: now + delay, run }
      timers.add(timer)
      return () => {
        timers.delete(timer)
      }
    },
  })
  const runtime = new AgentRunStateRuntime(registry, () => now)
  const engine = new FakeTerminalProcessEngine()
  const pty = createHeadlessPtyRuntime({
    processEngine: engine,
    sessionObservation: (
      await import('../../../src/contexts/agent/infrastructure/watchers/createAgentSessionObservation')
    ).createAgentSessionObservation(),
  })
  const records: ClaudeTranscriptObservation[] = []
  const observe = (event: TerminalSessionStateEvent) => {
    event.observedAtMs = ++now
    runtime.observe(event)
  }
  const transcript = (record: ClaudeTranscriptObservation) => {
    records.push(record)
    runtime.observeClaudeTranscript(record)
  }
  runtime.metadata({
    sessionId: 's',
    agentProvider: 'claude-code',
    resumeSessionId: provider,
    agentLaunchKind: 'managed',
    hookCoverage: 'lifecycle',
    hookInstallState: 'installed',
  })
  const f = await hookChannelFixture({ environment: { CLAUDE_CONFIG_DIR: root } })
  f.channel.onState(observe)
  pty.onState(observe)
  pty.onClaudeTranscript?.(transcript)
  f.channel.onClaudeTranscript?.(transcript)
  f.reservation.commit('s')
  const input = {
    sessionId: 's',
    provider: 'claude-code' as const,
    cwd: root,
    launchMode: 'new' as const,
    resumeSessionId: provider,
    startedAtMs: now,
    discovery: null,
  }
  const publisher = createSessionStatePublisher({
    getInput: () => input,
    onState: observe,
    onClaudeTranscript: transcript,
  })
  const coarse = captureSessionStateObservation(input, 1, transcript, publisher)
  const watcher = new SessionTurnStateWatcher({
    sessionId: 's',
    provider: 'claude-code',
    filePath: path,
    onState: coarse.state,
    initialRead: 'live',
  })
  watcher.start()
  const send = async (hook: object) => {
    const code = await f.post(
      { session_id: provider, transcript_path: path, cwd: root, ...hook },
      ++relayTime,
    )
    expect(code).toBe(204)
    return code
  }
  await send({ hook_event_name: 'SessionStart', source: 'startup' })
  await vi.waitFor(() => expect(records.some(r => r.record?.kind === 'checkpoint')).toBe(true))
  const append = async (values: object[]) => {
    const lines = () => records.filter(r => r.origin === 'hook' && r.reading).length
    const before = lines()
    await fs.appendFile(path, values.map(value => JSON.stringify(value)).join('\n') + '\n')
    // A passive authenticated hook requests a fresh validated read without supplying activity.
    await send({ hook_event_name: 'Notification', notification_type: 'auth_success' })
    watcher.refresh()
    await vi.waitFor(() => {
      expect(lines()).toBeGreaterThanOrEqual(before + values.length)
      expect(records.filter(r => r.origin === 'hook').at(-1)?.record?.kind).toBe('checkpoint')
    })
  }
  const tick = (ms: number) => {
    now += ms
    for (const timer of [...timers]) {
      if (timer.at <= now && timers.delete(timer)) {
        timer.run()
      }
    }
  }
  const snapshot = () => registry.get({ sessionId: 's' })!
  const result = () => {
    const snap = snapshot(),
      observation = runtime.project(snap)
    return {
      state: snap.state,
      quality: snap.quality,
      observation: observation.state,
      degraded: observation.degraded,
    }
  }
  const ordinary = async (id = 'next') => {
    await send({ hook_event_name: 'UserPromptSubmit', prompt_id: id })
    await append([
      { type: 'user', promptId: id, promptSource: 'typed', uuid: id, origin: { kind: 'human' } },
      { type: 'assistant', parentUuid: id, message: { stop_reason: 'end_turn' } },
    ])
    await send({ hook_event_name: 'Stop', prompt_id: id })
    tick(5001)
  }
  return {
    send,
    append,
    tick,
    snapshot,
    result,
    ordinary,
    runtime,
    records,
    output: (data: string) => engine.emitData({ sessionId: 's', data }),
    interaction: () => coarse.state('s', 'working'),
    async close() {
      watcher.dispose()
      runtime.dispose()
      await pty.dispose()
      await f.channel.dispose()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}
