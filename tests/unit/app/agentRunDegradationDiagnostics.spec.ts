// @vitest-environment node
import fs from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createWorkerAgentRunState } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamAgentRunState'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
it('logs each transition into degraded once with only reason, provider and sanitized session prefix', async () => {
  // A clean install has no node_modules/.cache yet; the sharded unit job runs on one.
  await fs.mkdir(resolve('node_modules/.cache'), { recursive: true })
  const root = await fs.mkdtemp(resolve('node_modules/.cache/agent-degraded-log-'))
  vi.stubEnv('OPENCOVE_USER_DATA_DIR', root)
  vi.stubEnv('OPENCOVE_DEBUG_AGENT_CONTINUATION', '0')
  vi.useFakeTimers()
  const run = createWorkerAgentRunState()
  const sessionId = 'abcd12/4-private-session'
  const observe = (state: 'working' | 'standby', partial = false) =>
    run.observe({
      sessionId,
      source: 'claude_hook',
      state,
      hookEventName: state === 'working' ? 'UserPromptSubmit' : 'Stop',
      hookInstallState: partial ? 'partial' : 'installed',
    })
  try {
    observe('working')
    await vi.advanceTimersByTimeAsync(180001)
    expect(run.registry.get({ sessionId })).toMatchObject({ quality: 'degraded' })
    run.observe({ sessionId, source: 'session_file', state: 'working', degraded: true })
    const path = join(root, 'logs', 'runtime-diagnostics.log')
    const read = async () =>
      (await fs.readFile(path, 'utf8'))
        .trim()
        .split('\n')
        .map(line => JSON.parse(line))
    const first = await read()
    expect(first).toHaveLength(1)
    expect(first[0]).toEqual({
      ts: expect.any(String),
      source: 'agent-run-state',
      level: 'info',
      event: 'agent-run-degraded',
      details: { reason: 'hook_stale', provider: 'claude-code', sessionId: 'abcd12?4' },
    })
    observe('standby')
    observe('working', true)
    observe('working', true)
    const all = await read()
    expect(all).toHaveLength(2)
    expect(all[1].details.reason).toBe('hook_install_partial')
    expect(JSON.stringify(all)).not.toMatch(/private-session|prompt|transcript|error|\.jsonl/)
  } finally {
    run.dispose()
    await fs.rm(root, { recursive: true, force: true })
  }
})
