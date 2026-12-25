import type { AgentNodeData } from '../../../types'
import type { AgentScreenChrome } from '../../terminalNode/agentScreenChrome'
import { readStatements } from './agentActivity'
import { readGlanceLines } from './glanceText'

/** What a card can say about an agent beyond what it does right now. */
export interface AgentFacts {
  /** "Opus 4.6", "GPT-5.6 Codex"; null where neither the screen nor the window names one. */
  model: string | null
  /** What it is there for: the first sentence of its last request, else of its first prompt. */
  mission: string | null
  /** What the running turn has written so far, as its screen counts it: "2.1k". */
  tokens: string | null
  /** Percent of its context that is left, while its screen says so. */
  contextLeft: number | null
}

const UNNAMED = new Set(['', 'default', 'loading'])
/** A date, a version of the deployment, or "latest" behind the name itself. */
const RELEASE = /(?:[-@]\d{8}|-\d{4}-\d{2}-\d{2}|-latest)?(?:-v\d+(?::\d+)?)?$/u
const CLAUDE = /^(?:[\w.]*\bclaude-)?((?:[a-z]+|\d{1,2})(?:-(?:[a-z]+|\d{1,2}))*)$/u
const CLAUDE_FAMILIES = /(?:^|-)(?:opus|sonnet|haiku|fable|instant)(?:-|$)/u

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/** "claude-opus-4-6" is Opus 4.6. A family nobody here knows how to write keeps its own name. */
export function shortModelName(model: string | null | undefined): string | null {
  const id = (model ?? '')
    .trim()
    .replace(/^.*\//u, '')
    .replace(/\s*(?:\[[^\]]*\]|\([^)]*\)| with \S+ effort)\s*$/u, '')
    .replace(RELEASE, '')
  if (UNNAMED.has(id.toLowerCase())) {
    return null
  }
  const claude = CLAUDE.exec(id)?.[1]
  if (claude && (id.includes('claude-') || CLAUDE_FAMILIES.test(claude))) {
    const parts = claude.split('-')
    const version = parts.filter(part => /^\d/u.test(part)).join('.')
    return [...parts.filter(part => !/^\d/u.test(part)).map(capital), version]
      .filter(Boolean)
      .join(' ')
  }
  const known = /^(gpt|gemini)-(\S+)$/u.exec(id)
  if (known) {
    const [version = '', ...words] = known[2]!.split('-')
    const name = known[1] === 'gpt' ? `GPT-${version}` : `Gemini ${capital(version)}`
    return [name, ...words.map(capital)].join(' ')
  }
  return id
}

/** Stands in a message for what was pasted into it. */
const PASTED = /\[(?:Pasted text|Image) #\d+[^\]]*\]/gu
/** "/compact" is meant for the program, not for the agent. */
const PROGRAM_COMMAND = /^\/[\w:-]+$/u

export function readMission(...requests: readonly (string | null | undefined)[]): string | null {
  for (const request of requests) {
    const line = readGlanceLines((request ?? '').replace(PASTED, ' '), { joinWrapped: true }).find(
      ({ text }) => /\p{L}/u.test(text) && !PROGRAM_COMMAND.test(text),
    )
    const mission = line ? readStatements(line.text)[0] : undefined
    if (mission) {
      return mission
    }
  }
  return null
}

/** The window knows how the agent was started, the screen which model it has now and what was asked. */
export function readAgentFacts(
  agent: Pick<AgentNodeData, 'model' | 'effectiveModel' | 'prompt'> | null,
  asked: string | null,
  chrome: AgentScreenChrome | null,
): AgentFacts {
  return {
    model:
      shortModelName(chrome?.model) ??
      shortModelName(agent?.effectiveModel) ??
      shortModelName(agent?.model),
    mission: readMission(asked, agent?.prompt),
    tokens: chrome?.tokens ?? null,
    contextLeft: chrome?.contextLeft ?? null,
  }
}
