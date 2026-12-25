import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TerminalNodeData } from '../../../types'
import { observeTerminalScreen } from '../../terminalNode/terminalScreenDigest'
import type { AgentActivity } from './agentActivity'
import { AgentGlanceBody } from './AgentGlanceBody'
import { useSessionGlance, type SessionGlance } from './agentGlance'

const NO_ACTIVITY: AgentActivity = { plan: null, actions: [], said: [], asked: null }

function show(glance: Partial<SessionGlance>, data: Partial<TerminalNodeData> = {}): HTMLElement {
  return render(
    <AgentGlanceBody
      data={{ kind: 'agent', ...data } as TerminalNodeData}
      glance={{
        state: 'working',
        since: null,
        need: null,
        reply: null,
        lines: [],
        isFullScreen: false,
        activity: null,
        ...glance,
      }}
      fallback={<output>the screen</output>}
    />,
  ).container
}

/** Without the joiners that keep a word on one line. */
const texts = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].map(element => element.textContent?.replaceAll('\u2060', ''))

describe('the card of an agent', () => {
  it('says the step it is at, what it said, and what it does now before what it did', () => {
    const root = show({
      activity: {
        ...NO_ACTIVITY,
        plan: [
          { state: 'done', text: 'Find the empty frame' },
          { state: 'current', text: 'Add a regression test' },
          { state: 'open', text: 'Check it at half size' },
        ],
        said: ['The test catches it. Next I run it at half size.'],
        actions: [
          { kind: 'edit', text: 'handoff.spec.ts', change: { added: 4, removed: 0 } },
          { kind: 'run', text: 'pnpm test handoff', change: null },
        ],
      },
    })
    expect(texts(root, '.glance-agent__count')).toEqual(['1/3'])
    expect(texts(root, '.glance-agent__steps > [data-step="current"]')).toEqual([
      'Add a regression test',
    ])
    expect(root.querySelectorAll('.glance-agent__segments > i')).toHaveLength(3)
    expect(texts(root, '.glance-agent__statements > p')).toEqual([
      'The test catches it.',
      'Next I run it at half size.',
    ])
    expect(texts(root, '.glance-agent__action')).toEqual([
      'handoff.spec.ts +4 −0',
      'pnpm test handoff',
    ])
  })

  it('a row needs room for its first word, a file for its whole name', () => {
    const root = show({
      activity: {
        ...NO_ACTIVITY,
        actions: [
          { kind: 'read', text: 'app/index.ts', change: null },
          { kind: 'run', text: 'pnpm test handoff', change: null },
        ],
      },
    })
    const words = (selector: string) =>
      [...root.querySelectorAll<HTMLElement>(selector)].map(element =>
        element.style.getPropertyValue('--agent-first-word'),
      )
    expect(words('.glance-agent__action')).toEqual(['12', '4'])
    expect(words('.glance-agent__actions')).toEqual(['4'])
  })

  it('shows the command it waits with, then why, then every choice', () => {
    const root = show({
      state: 'waiting',
      need: {
        reason: 'permission',
        text: 'pnpm release --dry-run\nPackages all three platforms',
        options: ['Yes', 'No'],
      },
      activity: { ...NO_ACTIVITY, said: ['Five of six are done.'] },
    })
    expect(texts(root, 'code')).toEqual(['pnpm release --dry-run'])
    expect(texts(root, '.glance-agent__question')).toEqual(['Packages all three platforms'])
    expect(texts(root, '.glance-agent__statements > p')).toEqual(['Five of six are done.'])
    expect(texts(root, '.glance-card__option')).toEqual(['1Yes', '2No'])
  })

  it('sets the question at the end of an answer apart', () => {
    const root = show({
      state: 'finished',
      reply: 'Plan B is done.\nIt stops sooner.\nShall I remove the code of plan A?',
    })
    expect(texts(root, '.glance-agent__statements > p')).toEqual([
      'Plan B is done.',
      'It stops sooner.',
    ])
    expect(texts(root, '.glance-agent__asks')).toEqual(['Shall I remove the code of plan A?'])
  })

  it('says why it failed', () => {
    const root = show({ state: 'failed' }, { lastError: 'The session could not be resumed.' })
    expect(root.textContent).toBe('The session could not be resumed.')
  })

  it('falls back to what you asked, then to the lines of the screen', () => {
    const asked = show({ activity: { ...NO_ACTIVITY, asked: 'Fix the flicker' } })
    expect(asked.textContent).toBe('Fix the flicker')
    expect(show({ activity: NO_ACTIVITY }).textContent).toBe('the screen')
    expect(show({}).textContent).toBe('the screen')
  })
})

describe('an agent whose screen scrolls', () => {
  beforeEach(() => {
    const none = () => () => undefined
    Object.assign(window, {
      opencoveApi: { pty: { onData: none, onExit: none, onState: none } },
    })
  })

  function Said({ data }: { data: TerminalNodeData }) {
    const { activity } = useSessionGlance('n1', data, { lines: 24, reply: false })
    return <output>{JSON.stringify(activity)}</output>
  }
  const said = (): AgentActivity => JSON.parse(screen.getByRole('status').textContent ?? '')

  function print(rows: readonly string[]): void {
    observeTerminalScreen('n1', {
      rows: rows.length,
      buffer: {
        active: {
          type: 'normal',
          baseY: 0,
          cursorY: rows.length - 1,
          getLine: (row: number) => ({ isWrapped: false, translateToString: () => rows[row]! }),
        },
      },
    } as unknown as Parameters<typeof observeTerminalScreen>[1])
  }

  it('keeps its plan until another session takes the window', () => {
    const agent = { kind: 'agent', sessionId: 's1' } as TerminalNodeData
    print(['⏺ Update Todos', '  ⎿  ☒ One', '     ☐ Two', '', '⏺ Read(src/a.ts)'])
    const first = render(<Said data={agent} />)
    expect(said().plan).toHaveLength(2)
    first.unmount()

    print(['⏺ Read(src/a.ts)', '', '⏺ Bash(pnpm test)'])
    const { rerender } = render(<Said data={agent} />)
    expect(said().plan).toHaveLength(2)
    expect(said().actions[0]?.text).toBe('pnpm test')

    rerender(<Said data={{ ...agent, sessionId: 's2' }} />)
    expect(said().plan).toBeNull()
  })
})
