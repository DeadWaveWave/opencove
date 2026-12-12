// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  AGENT_PROMPT_TITLE_MAX,
  agentPromptTitle,
  buildAgentNodeTitle,
} from '../../../src/contexts/workspace/domain/agentNodeTitle'

describe('agentPromptTitle: the title of an agent started with only a prompt', () => {
  it('keeps a short one-line prompt as written', () => {
    expect(agentPromptTitle('  Review the tests  ')).toBe('Review the tests')
  })

  it('takes the first non-empty line', () => {
    expect(agentPromptTitle('\n\nUpdate the docs.\nThen run the tests.')).toBe('Update the docs.')
  })

  it('cuts a long line at a word boundary and marks the cut', () => {
    const prompt =
      'Read the release notes of every dependency and update the lockfile. Then run the tests. Report what broke.'
    const title = agentPromptTitle(prompt)
    expect(title).toBe('Read the release notes of every dependency and update the…')
    expect(title.length).toBeLessThanOrEqual(AGENT_PROMPT_TITLE_MAX)
    expect(AGENT_PROMPT_TITLE_MAX).toBe(60)
  })

  it('cuts a line with no space inside the limit at the limit', () => {
    const title = agentPromptTitle('x'.repeat(100))
    expect(title).toBe(`${'x'.repeat(AGENT_PROMPT_TITLE_MAX - 1)}…`)
  })

  it('keeps a line of exactly the limit whole', () => {
    expect(agentPromptTitle('y'.repeat(AGENT_PROMPT_TITLE_MAX))).toBe('y'.repeat(60))
  })

  it('does not split a surrogate pair', () => {
    const title = agentPromptTitle('😀'.repeat(70))
    expect(title.endsWith('…')).toBe(true)
    expect(title.isWellFormed()).toBe(true)
  })

  it('answers an empty prompt with an empty label', () => {
    expect(agentPromptTitle('  \n ')).toBe('')
  })

  it('leaves the task agent title alone: provider, then the task title', () => {
    expect(buildAgentNodeTitle('codex', 'Update deps')).toBe('codex · Update deps')
  })
})
