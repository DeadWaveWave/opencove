import { expect, it } from 'vitest'
import { resumeFixture, normalHistory, idleCompaction } from '../../support/agentResume'
import { promptAdmission } from '../../../src/contexts/agent/application/promptAdmission'
import { ClaudeTranscriptCheckpoint } from '../../../src/contexts/agent/infrastructure/watchers/ClaudeTranscriptCheckpoint'
import { parseClaudeTranscript } from '../../../src/contexts/agent/infrastructure/watchers/ClaudeTranscriptParser'

it('R9: resumed compaction grants exactly the same prompt admission as a normal history', async () => {
  const normal = await resumeFixture(normalHistory)
  const compact = await resumeFixture(normalHistory + idleCompaction)
  try {
    const capability = () => ({ supported: true as const, submitDelayMs: 0 })
    const admission = (f: typeof normal) =>
      promptAdmission(f.registry.readFence({ sessionId: 's' }), capability)
    expect(admission(normal)).toEqual({
      code: 'agent.state_unknown',
      reason: 'readiness_unobserved',
    })
    expect(admission(compact)).toEqual(admission(normal))
    expect(compact.registry.readFence({ sessionId: 's' })?.lastTurnEnd).toBeNull()
    expect(compact.snapshot().lastEndedTurn).toBeNull()
  } finally {
    await normal.dispose()
    await compact.dispose()
  }
})

it('compaction cannot replace the last real prompt in the transcript checkpoint', () => {
  const checkpoint = new ClaudeTranscriptCheckpoint()
  try {
    for (const line of normalHistory.trim().split('\n')) {
      checkpoint.observe(parseClaudeTranscript(line), line)
    }
    const before = checkpoint.read(true)
    expect(before).toMatchObject({ kind: 'checkpoint', final: true, queueEmpty: true })
    for (const line of idleCompaction.trim().split('\n')) {
      checkpoint.observe(parseClaudeTranscript(line), line)
    }
    expect(checkpoint.read(true)).toEqual(before)
  } finally {
    checkpoint.dispose()
  }
})
