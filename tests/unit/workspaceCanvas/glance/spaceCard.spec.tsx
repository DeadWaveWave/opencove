import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { observeTerminalScreen } from '../../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalScreenDigest'
import { SpaceCardView } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/WorkspaceSpaceCards'
import type {
  SpaceCard,
  SpaceCardWindow,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/spaceCards'
import { useWebsiteWindowStore } from '../../../../src/contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../../support/canvasCommandsHarness'
import { fakeTerminalScreen } from '../../../support/fakeTerminalScreen'

vi.mock('@xyflow/react', async importOriginal => ({
  ...(await importOriginal<object>()),
  useReactFlow: () => ({ getZoom: () => 0.1 }),
}))

const window_ = (id: string, data: Partial<TerminalNodeData>, dimmed = false): SpaceCardWindow => ({
  id,
  title: data.title ?? id,
  dimmed,
  data: { title: id, sessionId: '', ...data } as TerminalNodeData,
})

const agent = (id: string, status: TerminalNodeData['status']): SpaceCardWindow =>
  window_(id, { kind: 'agent', status, agent: { provider: 'codex' } as never })

function show(over: Partial<SpaceCard>): HTMLElement {
  const card: SpaceCard = {
    id: 'export',
    name: 'Export',
    labelColor: null,
    rect: { x: 0, y: 0, width: 1000, height: 600 },
    state: 'idle',
    agents: [],
    windows: [],
    terminals: [],
    counts: [],
    tasks: { done: 0, open: 0, toReview: 0 },
    ...over,
  }
  render(
    <CanvasCommandsProvider commands={createCanvasCommandsStub()}>
      <SpaceCardView card={card} branch={null} selected={false} />
    </CanvasCommandsProvider>,
  )
  return screen.getByRole('group', { name: 'Export' })
}

const WAITING = agent('ask', 'waiting')
const AGENTS = [WAITING, agent('ask too', 'waiting'), agent('work', 'running')]

describe('the card of a Space', () => {
  afterEach(() => useWebsiteWindowStore.setState({ runtimeByNodeId: {} }))

  it('says in words what a small card has no room for', () => {
    const card = show({ agents: AGENTS, counts: [{ kind: 'note', count: 2 }] })
    expect(card).toHaveAttribute(
      'aria-description',
      '3 agents, Needs your answer: 2, Working: 1, 2 notes',
    )
  })

  it('tells in its head of the agents that have no row, the most urgent first', () => {
    const others = show({ agents: AGENTS }).querySelector(
      '.canvas-space-card__head > .canvas-space-card__more',
    )
    expect(others?.textContent).toBe('+2')
    expect(
      [...(others?.querySelectorAll<HTMLElement>('[data-state]') ?? [])].map(
        signal => signal.dataset.state,
      ),
    ).toEqual(['waiting', 'working'])
  })

  it('gives the reason for a command of several rows after all of its rows', () => {
    const dialog = [
      '─'.repeat(60),
      ' Bash command',
      '',
      '   cat > list.txt <<EOF',
      '   one',
      '   EOF',
      '   Write the list',
      '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes',
      '   2. No',
    ]
    const terminal = fakeTerminalScreen(dialog, dialog.length)
    const stop = observeTerminalScreen('ask', terminal)
    const lines = [...show({ agents: [WAITING] }).querySelectorAll('.canvas-space-card__line')].map(
      line => line.textContent,
    )
    stop()
    expect(lines).toEqual(['cat > list.txt <<EOF …', 'one EOF Write the list'])
  })

  it('has nobody else to tell of beside its only agent', () => {
    expect(show({ agents: [WAITING] }).querySelector('.canvas-space-card__more')).toBeNull()
  })

  it('calls a window what the card of that window calls it', () => {
    const card = show({
      windows: [
        window_('page', { kind: 'website', website: { url: 'https://example.com/a' } as never }),
        window_('note', { kind: 'note', title: '', note: { text: '# Plan\n\nShip it' } as never }),
        window_('role', { kind: 'role', role: { roleName: 'Reviewer' } as never }, true),
      ],
    })
    const names = () =>
      [...card.querySelectorAll<HTMLElement>('.canvas-space-card__window')].map(name => [
        name.textContent,
        name.hasAttribute('data-dimmed'),
      ])
    expect(names()).toEqual([
      ['page', false],
      ['Plan', false],
      ['Reviewer', true],
    ])
    act(() =>
      useWebsiteWindowStore.setState({ runtimeByNodeId: { page: { title: 'Example' } } } as never),
    )
    expect(names()[0]).toEqual(['Example', false])
  })
})
