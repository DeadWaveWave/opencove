import { expect, it } from 'vitest'
import { isClaudeCompactionSummary } from '../../../src/shared/runtime/agentHook/claudeTranscriptSemantics'
import { detectTurnStateFromSessionRecord } from '../../../src/contexts/agent/infrastructure/watchers/SessionTurnStateDetector'
import { parseClaudeTranscript } from '../../../src/contexts/agent/infrastructure/watchers/ClaudeTranscriptParser'
import { getClaudeTranscriptInput } from '../../../src/shared/runtime/agentHook/claudeTranscript'

it.each([undefined, true, false])(
  'compaction output is neither state nor input, visibility=%s',
  isVisibleInTranscriptOnly => {
    const record = {
      type: 'user',
      isCompactSummary: true,
      isVisibleInTranscriptOnly,
      promptId: 'summary',
      message: { content: 'Summary.' },
    }
    expect(isClaudeCompactionSummary(record)).toBe(true)
    expect(detectTurnStateFromSessionRecord('claude-code', record)).toBeNull()
    expect(parseClaudeTranscript(JSON.stringify(record))).toBeUndefined()
  },
)

it.each([undefined, false, 'true'])(
  'summary text and visibility alone do not suppress real input: %s',
  isCompactSummary => {
    const record = {
      type: 'user',
      isCompactSummary,
      isVisibleInTranscriptOnly: true,
      promptId: 'prompt',
      message: { content: 'Summary.' },
    }
    expect(isClaudeCompactionSummary(record)).toBe(false)
    expect(detectTurnStateFromSessionRecord('claude-code', record)).toBe('working')
    expect(getClaudeTranscriptInput(parseClaudeTranscript(JSON.stringify(record))!)).toBeUndefined()
  },
)
