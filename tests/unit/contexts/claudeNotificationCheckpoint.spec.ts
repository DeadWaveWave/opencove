import { expect, it } from 'vitest'
import { continuationFixture } from './claudeTurnContinuation.helpers'
import { ClaudeTranscriptCheckpoint } from '../../../src/contexts/agent/infrastructure/watchers/ClaudeTranscriptCheckpoint'
import { parseClaudeTranscript } from '../../../src/contexts/agent/infrastructure/watchers/ClaudeTranscriptParser'
import probe from '../../fixtures/claude/lifecycle-2.1.331.json'

it('S2 Stop during a transcript batch accepts the recorded final reply through queued-command attachments', () => {
  const f = continuationFixture()
  const fold = new ClaudeTranscriptCheckpoint()
  const id = probe.hooks[7].prompt_id!
  const start = probe.transcript.findIndex(r => r.type === 'user' && r.promptId === id)
  const end = probe.transcript.findIndex(r => r.subtype === 'compact_boundary')
  f.hook('UserPromptSubmit', id)
  for (const raw of probe.transcript.slice(start, end)) {
    const line = JSON.stringify(raw)
    const record = parseClaudeTranscript(line)
    fold.observe(record, line)
    f.record(record, { reading: true })
    if (record?.kind === 'queue' && record.operation === 'enqueue') {
      f.hook('UserPromptSubmit', id)
    }
  }
  f.hook('Stop', id)
  expect(f.snapshot().state).toBe('working')
  f.record(fold.read(true))
  f.tick(5001)
  expect(f.snapshot()).toMatchObject({
    state: 'idle',
    quality: 'authoritative',
    turnOutcome: 'completed',
  })
  f.runtime.dispose()
})
