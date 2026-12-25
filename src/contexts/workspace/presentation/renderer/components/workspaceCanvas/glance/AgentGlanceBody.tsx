import type { CSSProperties, JSX, ReactNode } from 'react'
import {
  EditIcon,
  EyeIcon,
  GlobeIcon,
  RobotIcon,
  SearchIcon,
  TerminalIcon,
  ToolsIcon,
} from '@app/renderer/components/ui/pixelIcons'
import type { PixelIconComponent } from '@app/renderer/components/ui/PixelIcon'
import type { TerminalNodeData } from '../../../types'
import {
  isActivityKnown,
  isListItem,
  planSegments,
  readStatements,
  textWidth,
  type AgentAction,
  type AgentPlanStep,
} from './agentActivity'
import type { SessionGlance } from './agentGlance'
import { keepWordsWhole } from './glanceText'

const ACTION_ICONS: Record<AgentAction['kind'], PixelIconComponent> = {
  run: TerminalIcon,
  edit: EditIcon,
  read: EyeIcon,
  search: SearchIcon,
  web: GlobeIcon,
  delegate: RobotIcon,
  tool: ToolsIcon,
}

/** A large card lists this many steps around the current one. */
const STEPS_BEFORE = 2
const STEPS_LISTED = 5

function Plan({ plan }: { plan: readonly AgentPlanStep[] }): JSX.Element {
  const done = plan.filter(step => step.state === 'done').length
  const current = plan.findIndex(step => step.state === 'current')
  const from = Math.max(0, Math.min(current - STEPS_BEFORE, plan.length - STEPS_LISTED))
  return (
    <div className="glance-agent__plan">
      <div className="glance-agent__progress">
        <span className="glance-agent__segments" aria-hidden="true">
          {planSegments(plan).map((state, index) => (
            // A step has no name of its own but its place.
            // eslint-disable-next-line react/no-array-index-key
            <i key={index} data-step={state} />
          ))}
        </span>
        <span className="glance-agent__count">
          {done}/{plan.length}
        </span>
      </div>
      {current < 0 ? null : (
        <div className="glance-agent__steps">
          {plan.slice(from, from + STEPS_LISTED).map(({ state, text }, index) =>
            text ? (
              // eslint-disable-next-line react/no-array-index-key
              <p key={index} data-step={state}>
                {keepWordsWhole(text)}
              </p>
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}

/** Read word by word; of anything else half the words name another thing. */
const READS_BY_WORD = new Set<AgentAction['kind']>(['run', 'delegate'])

/** What a row must have room for to be there: the shortest of these words. */
function firstWord(words: readonly string[]): CSSProperties {
  return { '--agent-first-word': Math.min(...words.map(textWidth)) } as CSSProperties
}

/** One row per tool call, the newest first. */
function Actions({ actions }: { actions: readonly AgentAction[] }): JSX.Element | null {
  if (actions.length === 0) {
    return null
  }
  const rows = actions.map(action => {
    const end = READS_BY_WORD.has(action.kind) ? action.text.indexOf(' ') : -1
    return { ...action, first: end < 0 ? action.text : action.text.slice(0, end) }
  })
  return (
    <div className="glance-agent__actions" style={firstWord(rows.map(({ first }) => first))}>
      {rows.map(({ kind, text, change, first }, index) => {
        const Icon = ACTION_ICONS[kind]
        return (
          <div
            // The list moves down: the same place shows the next call.
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            className="glance-agent__action"
            data-action={kind}
            style={firstWord([first])}
          >
            <span className="glance-agent__first">
              <Icon size={12} />
              {first}
            </span>
            {keepWordsWhole(text.slice(first.length))}
            {change ? (
              <>
                {' '}
                <span className="glance-agent__change">
                  +{change.added} −{change.removed}
                </span>
              </>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** Whole sentences, as many as fit; the first is read as far as there is room. */
function Statements({
  paragraphs,
  tone,
}: {
  paragraphs: readonly string[]
  tone?: 'bright'
}): JSX.Element {
  return (
    <div className="glance-agent__said" data-tone={tone}>
      <div className="glance-agent__statements">
        {paragraphs.flatMap(readStatements).map((statement, index) => (
          // The text is replaced as a whole; its sentences have no identity of their own.
          // eslint-disable-next-line react/no-array-index-key
          <p key={index} data-item={isListItem(statement) || undefined}>
            {keepWordsWhole(statement)}
          </p>
        ))}
      </div>
    </div>
  )
}

/** The question, or the command an agent wants to run with what it says about it, and the choices. */
function Need({
  text,
  need,
  said,
}: {
  text: string
  need: NonNullable<SessionGlance['need']>
  said: readonly string[]
}): JSX.Element {
  const [first = '', ...rest] = text.split('\n')
  const asksToRun = need.reason === 'permission'
  const question = asksToRun ? rest.join(' ') : text
  return (
    <div className="glance-agent">
      {asksToRun ? (
        <div className="glance-agent__command">
          <code>{keepWordsWhole(first)}</code>
        </div>
      ) : null}
      {question ? <p className="glance-agent__question">{keepWordsWhole(question)}</p> : null}
      <div className="glance-agent__context">
        <Statements paragraphs={said} />
        {need.options.length > 0 ? (
          <div className="glance-agent__options">
            {need.options.map((option, index) => (
              <div key={option} className="glance-card__option">
                <span>{index + 1}</span>
                {option}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** What an answer asks you at its end is what it waits for: it stands apart. */
function splitQuestion(reply: string): { paragraphs: readonly string[]; question: string | null } {
  const paragraphs = reply.split('\n')
  const statements = paragraphs.flatMap(readStatements)
  const last = statements.at(-1) ?? ''
  return statements.length > 1 && /[?？]$/u.test(last)
    ? { paragraphs: statements.slice(0, -1), question: last }
    : { paragraphs, question: null }
}

function Answer({ text }: { text: string }): JSX.Element {
  const { paragraphs, question } = splitQuestion(text)
  return (
    <div className="glance-agent">
      <Statements paragraphs={paragraphs} />
      {question ? <p className="glance-agent__asks">{keepWordsWhole(question)}</p> : null}
    </div>
  )
}

/** What an agent is doing, asks, or said last, in parts that show whole or not at all. */
export function AgentGlanceBody({
  data,
  glance,
  fallback,
}: {
  data: TerminalNodeData
  glance: SessionGlance
  /** The lines of its screen, where they make no sense as anything else. */
  fallback: ReactNode
}): JSX.Element {
  const { state, need, activity } = glance
  if (state === 'waiting' && need?.text) {
    return <Need text={need.text} need={need} said={activity?.said ?? []} />
  }
  if (state === 'failed' && data.lastError) {
    return (
      <div className="glance-agent">
        <Statements paragraphs={[data.lastError]} tone="bright" />
      </div>
    )
  }
  if (glance.reply) {
    return <Answer text={glance.reply} />
  }
  if (!activity || !isActivityKnown(activity)) {
    return <>{fallback}</>
  }
  const said = activity.said.length > 0 ? activity.said : activity.asked ? [activity.asked] : []
  if (state !== 'working') {
    return <Answer text={said.join('\n')} />
  }
  return (
    <div className="glance-agent" data-planned={activity.plan !== null || undefined}>
      {activity.plan ? <Plan plan={activity.plan} /> : null}
      <Statements paragraphs={said} tone={activity.plan ? undefined : 'bright'} />
      <Actions actions={activity.actions} />
    </div>
  )
}
