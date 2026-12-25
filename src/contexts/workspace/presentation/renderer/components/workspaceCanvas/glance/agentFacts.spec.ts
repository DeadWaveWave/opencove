import { describe, expect, it } from 'vitest'
import type { AgentNodeData } from '../../../types'
import { readAgentFacts, readMission, shortModelName } from './agentFacts'

describe('the name of a model', () => {
  it.each([
    ['claude-opus-4-6', 'Opus 4.6'],
    ['claude-opus-4-6[1m]', 'Opus 4.6'],
    ['claude-sonnet-4-5-20250929', 'Sonnet 4.5'],
    ['claude-3-5-haiku-latest', 'Haiku 3.5'],
    ['us.anthropic.claude-opus-4-1-20250805-v1:0', 'Opus 4.1'],
    ['claude-sonnet-4-5@20250929', 'Sonnet 4.5'],
    ['anthropic/claude-sonnet-4-5', 'Sonnet 4.5'],
    ['opus', 'Opus'],
    ['sonnet[1m]', 'Sonnet'],
    // As the header of Claude Code writes it.
    ['Opus 4.6 (1M context)', 'Opus 4.6'],
    ['Opus 4.6 with high effort', 'Opus 4.6'],
    ['gpt-5.6-codex', 'GPT-5.6 Codex'],
    ['gpt-5-codex-mini', 'GPT-5 Codex Mini'],
    ['openai/gpt-5.6', 'GPT-5.6'],
    ['gemini-3-pro-preview', 'Gemini 3 Pro Preview'],
    // Nobody here knows how these are written, so they keep their name.
    ['o3', 'o3'],
    ['z-ai/glm-4.6', 'glm-4.6'],
  ])('%s is %s', (model, name) => {
    expect(shortModelName(model)).toBe(name)
  })

  it.each([null, undefined, '', '  ', 'default', 'loading'])('%s is no name', model => {
    expect(shortModelName(model)).toBeNull()
  })
})

describe('the mission of an agent', () => {
  it('is the first sentence of what was asked last, else of the prompt it began with', () => {
    expect(readMission('Fix the export. Then run the tests again.', 'Look around')).toBe(
      'Fix the export.',
    )
    expect(readMission(null, '重启后终端会闪一下再出现内容，修掉它。不要重建 PTY。')).toBe(
      '重启后终端会闪一下再出现内容，修掉它。',
    )
    expect(readMission(null, '')).toBeNull()
  })

  it('reads a long prompt as text, not as Markdown', () => {
    expect(readMission(null, '---\nid: 4\n---\n\n## **Export** as SVG\n\nText stays text.')).toBe(
      'Export as SVG',
    )
  })

  it('is neither a command to the program nor what only stands for a paste', () => {
    expect(readMission('/compact', 'Fix the export')).toBe('Fix the export')
    expect(readMission('[Pasted text #1 +34 lines]', 'Fix the export')).toBe('Fix the export')
    expect(readMission('[Image #1] 按这张图改标题栏', null)).toBe('按这张图改标题栏')
    expect(readMission('/review the export', null)).toBe('/review the export')
  })
})

describe('the facts of an agent', () => {
  const agent = {
    provider: 'codex',
    prompt: 'Export as SVG',
    model: 'gpt-5',
    effectiveModel: 'gpt-5.6-codex',
  } as AgentNodeData
  const chrome = { model: 'Opus 4.6', tokens: '2.1k', contextLeft: 37 }

  it('come from its screen first, and from its window where the screen does not say', () => {
    expect(readAgentFacts(agent, null, null)).toEqual({
      model: 'GPT-5.6 Codex',
      mission: 'Export as SVG',
      tokens: null,
      contextLeft: null,
    })
    // The model can change while it runs, and the window only knows the one it began with.
    expect(readAgentFacts(agent, 'Now as PDF', chrome)).toEqual({
      model: 'Opus 4.6',
      mission: 'Now as PDF',
      tokens: '2.1k',
      contextLeft: 37,
    })
    expect(readAgentFacts(agent, null, { ...chrome, model: null }).model).toBe('GPT-5.6 Codex')
    // A shell that runs an agent has a screen and nothing else.
    expect(readAgentFacts(null, null, chrome).model).toBe('Opus 4.6')
  })
})
