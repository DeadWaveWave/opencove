import { SHORTENED_PATH, type TerminalScreenText } from '../../terminalNode/terminalScreenText'
import { readActionResult } from './actionResult'

/** One of the steps an agent set itself, in its own words. */
export interface AgentPlanStep {
  /** `current`: what it works on now, one step at most. */
  state: 'done' | 'current' | 'open'
  /** Empty where its screen only counts the step. */
  text: string
}

export interface AgentAction {
  kind: 'run' | 'edit' | 'read' | 'search' | 'web' | 'delegate' | 'tool'
  /** The command, the name of the file, or what it looks for. */
  text: string
  /** Lines an edit added and removed. */
  change: { added: number; removed: number } | null
  /** What came out of it, "19 passed" or "96 lines"; null while it runs and where nothing says so. */
  result: string | null
}

/** What an agent's screen says it is doing, without the shape it is printed in. */
export interface AgentActivity {
  /** Null without a plan, and where only the end of one is on the screen. */
  plan: readonly AgentPlanStep[] | null
  /** Newest first, each thing once. */
  actions: readonly AgentAction[]
  /** What it wrote last, by paragraph. */
  said: readonly string[]
  /** The last message somebody sent it. */
  asked: string | null
}

/** As many as the tallest card lists. */
const MAX_ACTIONS = 6
const MAX_TEXT = 200
const MAX_WRAPPED_ROWS = 6

const STEP_ROW = /^\s+([☐◻□◼■☒☑✔])\s+(\S.*)$/u
const STEP_STATE: Record<string, AgentPlanStep['state']> = {
  '☒': 'done',
  '☑': 'done',
  '✔': 'done',
  '◼': 'current',
  '■': 'current',
}
/** The end of a long list, counted: "… +2 pending, 3 completed". */
const MORE_STEPS = /^\s+…\s*\+/u
const PLAN_HEADING = /^updated? (?:todos|plan)$/iu

const MESSAGE = /^[❯›>]\s+(\S.*)$/u
/** Tables, columns and drawings: words with a hole between them are not a sentence. */
const NOT_PROSE = /\S\s{3,}\S|[│┃║█▌▐░▒▓]/u
const LIST_ITEM = /^(?:[-*•·]|\d{1,2}[.)])\s+\S/u

const CALL = /^(\p{Lu}[\w-]*(?: \p{Lu}\w*)?|\S.{0,60} \(MCP\))\((.*)\)$/su
const CALL_KINDS: Record<string, AgentAction['kind']> = {
  bash: 'run',
  shell: 'run',
  update: 'edit',
  edit: 'edit',
  multiedit: 'edit',
  write: 'edit',
  create: 'edit',
  notebookedit: 'edit',
  read: 'read',
  notebookread: 'read',
  list: 'read',
  search: 'search',
  grep: 'search',
  glob: 'search',
  websearch: 'web',
  webfetch: 'web',
  fetch: 'web',
  task: 'delegate',
  agent: 'delegate',
  explore: 'delegate',
}
/** "Ran pnpm test" is a command, "Ran the tests" is a sentence. */
const RAN =
  /^(?:ran|running) (?!(?:the|a|an|all|both|some|into|out|it|its|this|that|my|your)\b)(\S.*)$/iu
const CHANGED_FILES = /^(?:edited|added|deleted|created) (\S.*?) \(?\+(\d+) [-−](\d+)\)?$/iu
const CHANGED_FILE = /^(\S+) \(?\+\d+ [-−]\d+\)?$/u
const EXPLORED = /^explor(?:ed|ing)$/iu
/** With its pattern in quotes, or with a count of results below. Else it is a sentence. */
const SEARCHED = /^searched( the web)?(?: for)? (?:["“]([^"”]+)["”]|(\S.*))$/iu
const FOUND_RESULTS = /^(?:found )?\d+ results?\b/iu

const CJK = /[\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff]/u
const CJK_MARK = /[\u3000-\u303f\uff00-\uffef]/u

/** Puts a wrapped line back together. Chinese is wrapped anywhere, other words at a space. */
function joinWrapped(start: string, rest: string): string {
  const before = start.at(-1) ?? ''
  const after = rest[0] ?? ''
  const touches =
    CJK_MARK.test(before) || CJK_MARK.test(after) || (CJK.test(before) && CJK.test(after))
  return `${start}${touches ? '' : ' '}${rest}`
}

/** The file's name, with its folder where every folder has one of that name. */
function fileName(path: string): string {
  const clean = path.replace(/^["'`]|["'`]$/gu, '').replace(/ · .*$/u, '')
  if (clean.startsWith(SHORTENED_PATH)) {
    return clean.slice(SHORTENED_PATH.length)
  }
  const parts = clean.split(/[\\/]/u)
  const name = parts.at(-1) ?? ''
  return /^(?:index|mod|page|route|layout|package|readme|__init__)\./iu.test(name)
    ? parts.slice(-2).join('/')
    : name || clean
}

/** What a command does, without where it runs, what it sets and where its output goes. */
function commandWords(command: string): string {
  return command
    .replace(/\s+/gu, ' ')
    .replace(/^(?:cd \S+ && )+/u, '')
    .replace(/^(?:\w+=\S* )+(?=\S)/u, '')
    .replace(/ (?:\d?>|\| (?:tail|head|cat|tee|less|wc)\b).*$/u, '')
    .replace(/ ?\S*…$/u, '')
    .trim()
}

/** What stands in quotes, where a call names its arguments. */
const quoted = (text: string): string => /["“]([^"”]+)["”]/u.exec(text)?.[1] ?? text

function webWords(text: string): string {
  const host = /^https?:\/\/(?:www\.)?([^/\s]+)/iu.exec(text)
  return host ? host[1] : quoted(text)
}

/** A bracket in quotes is what the call looks for. */
function openBrackets(text: string): number {
  const bare = text.replace(/"(?:\\.|[^"\\])*"|'[^']*'/gu, '')
  return bare.split('(').length - bare.split(')').length
}

/** A block starts at the edge of the screen; what belongs to it is indented. */
interface Block {
  head: string
  rows: readonly string[]
}

function readChange(rows: readonly string[]): AgentAction['change'] {
  for (const row of rows) {
    const added = /\b(?:added|wrote) (\d+) lines?\b/iu.exec(row)
    const removed = /\bremoved (\d+) lines?\b/iu.exec(row)
    if (added || removed) {
      return { added: Number(added?.[1] ?? 0), removed: Number(removed?.[1] ?? 0) }
    }
  }
  return null
}

function readCall({ head, rows }: Block): AgentAction | null {
  let call = head
  let row = 0
  // A long argument is wrapped onto rows that look like the output below it.
  while (openBrackets(call) > 0 && row < Math.min(rows.length, MAX_WRAPPED_ROWS)) {
    call = `${call} ${rows[row]}`
    row += 1
  }
  const match = CALL.exec(call)
  if (!match) {
    return null
  }
  const [, name = '', argument = ''] = match
  const kind = CALL_KINDS[name.toLowerCase().replaceAll(/[ _-]/gu, '')]
  const result = readActionResult(rows.slice(row))
  switch (kind) {
    case 'run':
      return { kind, text: commandWords(argument), change: null, result }
    case 'edit':
      return { kind, text: fileName(argument), change: readChange(rows), result: null }
    case 'read':
      return { kind, text: fileName(argument), change: null, result }
    case 'search':
      return { kind, text: quoted(argument), change: null, result }
    case 'web':
      return { kind, text: webWords(argument), change: null, result }
    case 'delegate':
      return { kind, text: argument, change: null, result }
    default:
      return { kind: 'tool', text: name.replace(/ \(MCP\)$/u, ''), change: null, result }
  }
}

function readReport({ head, rows }: Block): AgentAction | null {
  const ran = /[.。!！:：]$/u.test(head) ? null : RAN.exec(head)
  if (ran) {
    return {
      kind: 'run',
      text: commandWords(ran[1]),
      change: null,
      result: readActionResult(rows),
    }
  }
  const changed = CHANGED_FILES.exec(head)
  if (changed) {
    const files = rows.flatMap(row => CHANGED_FILE.exec(row)?.[1] ?? [])
    return {
      kind: 'edit',
      text: (/^\d+ files$/iu.test(changed[1]) ? files : [changed[1]]).map(fileName).join(', '),
      change: { added: Number(changed[2]), removed: Number(changed[3]) },
      result: null,
    }
  }
  if (EXPLORED.test(head)) {
    const step = /^(read|search|list) (.+?)(?: in \S+)?$/iu.exec(rows.at(-1) ?? '')
    return step
      ? {
          kind: step[1].toLowerCase() === 'search' ? 'search' : 'read',
          text: step[2],
          change: null,
          result: null,
        }
      : null
  }
  const [, web, pattern, words] = SEARCHED.exec(head) ?? []
  const text = pattern ?? (rows.some(row => FOUND_RESULTS.test(row)) ? words : undefined)
  return text ? { kind: web ? 'web' : 'search', text, change: null, result: null } : null
}

/** A paragraph and the items of a list under it, each back on one line. */
function readParagraphs({ head, rows }: Block): string[] {
  const paragraphs = [head]
  for (const row of rows) {
    if (isListItem(row)) {
      paragraphs.push(row)
    } else {
      paragraphs[paragraphs.length - 1] = joinWrapped(paragraphs.at(-1)!, row)
    }
  }
  return paragraphs
}

/** Where nothing is marked as under way, the first open step is. */
function toPlan(rows: readonly AgentPlanStep[]): AgentPlanStep[] {
  const marked = rows.findIndex(row => row.state === 'current')
  const current = marked >= 0 ? marked : rows.findIndex(row => row.state === 'open')
  return rows.map(({ state, text }, index) => ({
    state: index === current ? 'current' : state === 'done' ? 'done' : 'open',
    text: text.slice(0, MAX_TEXT),
  }))
}

/** Takes the last to-do list out of the lines; the other lines keep their order. */
function takePlan(lines: readonly string[]): {
  plan: AgentPlanStep[] | null
  /** Where in `rest` the list stood. */
  planAt: number
  rest: string[]
} {
  let plan: AgentPlanStep[] | null = null
  let planAt = 0
  const rest: string[] = []
  for (let index = 0; index < lines.length; ) {
    if (!STEP_ROW.test(lines[index])) {
      rest.push(lines[index])
      index += 1
      continue
    }
    const rows: AgentPlanStep[] = []
    const start = index
    for (; index < lines.length && /^\s/u.test(lines[index]); index += 1) {
      const step = STEP_ROW.exec(lines[index])
      if (step) {
        rows.push({ state: STEP_STATE[step[1]] ?? 'open', text: step[2] })
      } else if (MORE_STEPS.test(lines[index])) {
        for (const [, count, word] of lines[index].matchAll(
          /(\d+) (in progress|pending|completed)/gu,
        )) {
          const state = word === 'completed' ? 'done' : 'open'
          rows.push(...Array.from({ length: Number(count) }, () => ({ state, text: '' }) as const))
        }
      } else {
        const last = rows.at(-1)!
        rows[rows.length - 1] = { ...last, text: joinWrapped(last.text, lines[index].trim()) }
      }
    }
    // Test runners tick their lines too: a list of ticks alone is a plan only under its heading.
    if (
      rows.some(row => row.state !== 'done') ||
      lines.slice(start, index).some(line => /[☒☑]/u.test(line)) ||
      PLAN_HEADING.test(rest.at(-1) ?? '')
    ) {
      // Without a line that it belongs to, the list may have begun above the screen: its steps
      // cannot be counted.
      plan = lines.slice(0, start).every(line => /^\s/u.test(line)) ? null : toPlan(rows)
      planAt = rest.length
    } else {
      rest.push(...lines.slice(start, index))
    }
  }
  return { plan, planAt, rest }
}

/**
 * Reads what an agent is doing from the lines of its screen (`summarizeTerminalScreen`): its plan,
 * the tools it called and what it wrote. Claude Code prints calls as `Bash(pnpm test)`, Codex
 * reports them as `Ran pnpm test`. What fits neither shape is left out rather than guessed.
 */
export function readAgentActivity({
  lines,
  dialogAt,
}: Pick<TerminalScreenText, 'lines' | 'dialogAt'>): AgentActivity {
  // What stands in a question is not something the agent did or said.
  const { plan, planAt, rest } = takePlan(lines.slice(0, dialogAt))
  let isPlanCurrent = true
  const actions: AgentAction[] = []
  let said: string[] = []
  let asked: string | null = null
  let isTalking = false
  for (let index = 0; index < rest.length; ) {
    let end = index + 1
    while (end < rest.length && /^\s/u.test(rest[end])) {
      end += 1
    }
    const start = index
    const block = { head: rest[start], rows: rest.slice(start + 1, end).map(row => row.trim()) }
    index = end
    // The rows of a block whose start has scrolled away.
    if (/^\s/u.test(block.head) || PLAN_HEADING.test(block.head)) {
      isTalking = false
      continue
    }
    const message = MESSAGE.exec(block.head)
    if (message) {
      asked = readParagraphs({ head: message[1], rows: block.rows }).join('\n')
      // It has neither planned this yet nor said anything about it.
      isPlanCurrent = start < planAt
      said = []
      isTalking = false
      continue
    }
    const action = readCall(block) ?? readReport(block)
    if (action) {
      if (action.text) {
        actions.push(action)
      }
      isTalking = false
      continue
    }
    if (NOT_PROSE.test(block.head) || !/\p{L}{2}/u.test(block.head)) {
      isTalking = false
      continue
    }
    said = isTalking ? [...said, ...readParagraphs(block)] : readParagraphs(block)
    isTalking = true
  }
  return { plan: isPlanCurrent ? plan : null, actions: newestFirst(actions), said, asked }
}

function newestFirst(actions: readonly AgentAction[]): AgentAction[] {
  const newest: AgentAction[] = []
  for (const action of actions.toReversed()) {
    if (newest.length === MAX_ACTIONS) {
      break
    }
    if (!newest.some(seen => seen.kind === action.kind && seen.text === action.text)) {
      newest.push({ ...action, text: action.text.slice(0, MAX_TEXT) })
    }
  }
  return newest
}

const NOTHING_KNOWN: AgentActivity = { plan: null, actions: [], said: [], asked: null }

export function isActivityKnown(activity: AgentActivity | null | undefined): boolean {
  return Boolean(
    activity &&
    (activity.plan || activity.actions.length > 0 || activity.said.length > 0 || activity.asked),
  )
}

/**
 * What scrolled off the screen since the last look is still the newest of its kind, as long as
 * nothing was missed in between and nobody has asked for something else.
 */
export function followAgentActivity(
  previous: AgentActivity | null,
  next: AgentActivity,
  sawEverything: boolean,
): AgentActivity {
  const isSameTask = next.asked === null || next.asked === previous?.asked
  const before = sawEverything && isSameTask && previous ? previous : NOTHING_KNOWN
  return {
    plan: next.plan ?? before.plan,
    actions: next.actions.length > 0 ? next.actions : before.actions,
    said: next.said.length > 0 ? next.said : before.said,
    asked: next.asked ?? before.asked,
  }
}

export const isListItem = (text: string): boolean => LIST_ITEM.test(text)

/** How wide a text is, in Latin letters of a terminal. */
export function textWidth(text: string): number {
  let width = 0
  for (const letter of text) {
    width += CJK.test(letter) || CJK_MARK.test(letter) ? 2 : 1
  }
  return width
}

const SHORT_STATEMENT = 30

/**
 * Splits a paragraph into its sentences, so that a card can leave out a whole one instead of
 * cutting it. Short ones that follow each other stay on one line.
 */
export function readStatements(paragraph: string): string[] {
  if (isListItem(paragraph)) {
    return [paragraph]
  }
  const sentences = paragraph
    .split(/(?<=[。！？])(?=[^。！？”」）])|(?<=[.!?]["”)]?)\s+(?=["“(]?[\p{Lu}\p{N}])/u)
    .map(sentence => sentence.trim())
    .filter(Boolean)
  const statements: string[] = []
  for (const sentence of sentences) {
    const last = statements.at(-1)
    if (last !== undefined && textWidth(last) + textWidth(sentence) <= SHORT_STATEMENT) {
      statements[statements.length - 1] = joinWrapped(last, sentence)
    } else {
      statements.push(sentence)
    }
  }
  return statements
}

/** More segments than this are too thin to count. */
const MAX_SEGMENTS = 16

/** One segment per step; a very long plan is drawn to scale. */
export function planSegments(plan: readonly AgentPlanStep[]): AgentPlanStep['state'][] {
  if (plan.length <= MAX_SEGMENTS) {
    return plan.map(step => step.state)
  }
  const done = plan.filter(step => step.state === 'done').length
  const filled = Math.floor((done / plan.length) * MAX_SEGMENTS)
  return Array.from({ length: MAX_SEGMENTS }, (_, index) =>
    index < filled ? 'done' : index === filled ? 'current' : 'open',
  )
}
