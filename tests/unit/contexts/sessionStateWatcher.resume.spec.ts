import { expect, it } from 'vitest'
import { histories, idleCompaction, normalHistory, resumeFixture } from '../../support/agentResume'

it.each(histories)(
  '$row: managed resume reads history without work or completion',
  async ({ history, provider }) => {
    const f = await resumeFixture(history, provider)
    try {
      expect(f.report()).toEqual({
        state: 'idle',
        quality: 'inferred',
        source: 'session_file',
        lastEndedTurn: null,
        completions: 0,
        cues: 0,
        label: 'standby',
      })
      expect(f.snapshot().turn).toBeNull()
      expect(f.completions()).toEqual([])
      expect(f.cues).toEqual([])
      expect(f.label()).toBe('standby')
      expect(f.projections.some(p => p.agentRunState?.state === 'working')).toBe(false)
    } finally {
      await f.dispose()
    }
  },
)

it.each(histories.slice(0, 4))(
  'R6/$row: live prompt completes exactly once',
  async ({ history, provider }) => {
    const f = await resumeFixture(history, provider)
    try {
      f.hook('UserPromptSubmit')
      expect(f.snapshot().state).toBe('working')
      expect(f.label()).toBe('running')
      expect(f.snapshot().lastEndedTurn).toBeNull()
      f.hook('Stop')
      expect(f.snapshot()).toMatchObject({
        state: 'idle',
        lastEndedTurn: { id: 'turn-1', outcome: 'completed' },
      })
      expect(f.completions()).toHaveLength(1)
      expect(f.cues).toHaveLength(1)
      expect(f.label()).toBe('standby')
    } finally {
      await f.dispose()
    }
  },
)

it('R10: terminal-discovered working history remains working', async () => {
  const f = await resumeFixture(histories[2].history, 'claude-code', { terminal: true })
  try {
    expect(f.snapshot()).toMatchObject({ state: 'working', lastEndedTurn: null })
    expect(f.label()).toBe('running')
  } finally {
    await f.dispose()
  }
})

it('R11: idle compaction with failed hooks keeps the legacy Standby label', async () => {
  const f = await resumeFixture(normalHistory, 'claude-code', { failedHooks: true })
  try {
    expect(f.label()).toBe('standby')
    await f.append(idleCompaction)
    expect(f.snapshot()).toMatchObject({
      state: 'unknown',
      quality: 'degraded',
      lastEndedTurn: null,
    })
    expect(f.runtime.project(f.snapshot()).observationUnavailable).toBe(false)
    expect(f.label()).toBe('standby')
    expect(f.completions()).toEqual([])
    expect(f.cues).toEqual([])
  } finally {
    await f.dispose()
  }
})

it.each([false, true])(
  'R7: idle live compaction preserves lastEndedTurn (previous turn=%s)',
  async completed => {
    const f = await resumeFixture(normalHistory)
    try {
      if (completed) {
        f.hook('UserPromptSubmit')
        f.hook('Stop')
      }
      const previous = f.snapshot().lastEndedTurn
      f.hook('PreCompact')
      await f.append(idleCompaction)
      f.hook('SessionStart')
      f.hook('PostCompact')
      expect(f.snapshot().state).toBe('idle')
      expect(f.snapshot().lastEndedTurn).toEqual(previous)
      expect(f.completions()).toHaveLength(completed ? 1 : 0)
      expect(f.cues).toHaveLength(completed ? 1 : 0)
      expect(f.label()).toBe('standby')
    } finally {
      await f.dispose()
    }
  },
)

it('R8: live turn stays working through compaction and ends only on Stop', async () => {
  const f = await resumeFixture(normalHistory)
  try {
    f.hook('UserPromptSubmit')
    const turn = f.snapshot().turn
    f.hook('PreCompact')
    await f.append(idleCompaction)
    f.hook('SessionStart')
    f.hook('PostCompact')
    expect(f.snapshot()).toMatchObject({ state: 'working', turn, lastEndedTurn: null })
    expect(f.completions()).toEqual([])
    expect(f.cues).toEqual([])
    f.hook('Stop')
    expect(f.snapshot()).toMatchObject({
      state: 'idle',
      lastEndedTurn: { id: turn!.id, outcome: 'completed' },
    })
    expect(f.completions()).toHaveLength(1)
    expect(f.cues).toHaveLength(1)
  } finally {
    await f.dispose()
  }
})

it.each([histories[0], histories[3]])(
  'R6/$row: live file boundaries still start and end a turn',
  async ({ history, provider }) => {
    const f = await resumeFixture(history, provider)
    const start =
      provider === 'codex'
        ? { type: 'event_msg', payload: { type: 'task_started' } }
        : { type: 'user', promptId: 'next', message: { content: 'Next message.' } }
    const end =
      provider === 'codex'
        ? { type: 'event_msg', payload: { type: 'task_complete' } }
        : {
            type: 'assistant',
            promptId: 'next',
            message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] },
          }
    try {
      await f.append(JSON.stringify(start) + '\n')
      expect(f.snapshot()).toMatchObject({ state: 'working', lastEndedTurn: null })
      expect(f.label()).toBe('running')
      await f.append(JSON.stringify(end) + '\n')
      expect(f.snapshot()).toMatchObject({
        state: 'idle',
        lastEndedTurn: { id: 'turn-1', outcome: 'completed' },
      })
      expect(f.completions()).toHaveLength(1)
      expect(f.cues).toHaveLength(1)
    } finally {
      await f.dispose()
    }
  },
)
