import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GlanceCard } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/GlanceCard'
import { useDocumentPreviewStore } from '../../../../src/contexts/workspace/presentation/renderer/store/useDocumentPreviewStore'
import { useWebsiteWindowStore } from '../../../../src/contexts/workspace/presentation/renderer/store/useWebsiteWindowStore'
import type { GlanceCardProps } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/GlanceCardFrame'
import type { SessionGlance } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/agentGlance'
import { useWorkspaceCanvasLabelColorFilter } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useLabelColorFilter'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../../contexts/workspacePixelLayer.fixtures'

const { glance, canReply } = vi.hoisted(() => ({
  glance: { value: {} as Partial<SessionGlance> },
  canReply: { value: false },
}))
vi.mock(
  '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/agentGlance',
  () => ({
    useSessionGlance: () => ({
      state: 'idle',
      since: null,
      need: null,
      reply: null,
      lines: [],
      ...glance.value,
    }),
  }),
)
vi.mock(
  '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/sessionReply',
  async importOriginal => ({
    ...(await importOriginal<object>()),
    canReplyInPlace: () => canReply.value,
  }),
)

function card(data: Partial<TerminalNodeData>, over: Partial<GlanceCardProps> = {}) {
  return (
    <GlanceCard
      id="n1"
      family="ai"
      title="Fix the flicker"
      labelColor={null}
      selected={false}
      dimmed={false}
      provider={null}
      x={0}
      y={0}
      width={460}
      height={300}
      detailed
      reached={false}
      data={{ kind: 'note', title: 'Fix the flicker', ...data } as TerminalNodeData}
      {...over}
    />
  )
}
const agent = { kind: 'agent' } as const
const tile = () => screen.getByTestId('workspace-far-tile-n1')

beforeEach(() => {
  glance.value = {}
  canReply.value = false
})
afterEach(() => {
  vi.useRealTimers()
  useDocumentPreviewStore.setState({ previewByNodeId: {} })
  useWebsiteWindowStore.setState({ runtimeByNodeId: {} })
})

describe('GlanceCard', () => {
  it('shows a note as prose, and names it by its first line when it has no title', () => {
    const task = { text: '# Plan\n\n**Ship** it' } as never
    const { rerender } = render(card({ note: task }))
    expect(tile().textContent).toBe('Fix the flickerPlanShip it')
    rerender(card({ note: task }, { title: '' }))
    expect(tile().querySelector('.workspace-far-tile__title')?.textContent).toBe('Plan')
    expect(tile().textContent).toBe('PlanShip it')
  })

  // The window's own content is out of the accessibility tree while its card is drawn.
  it('names the window it stands for, with its state but not the running clock', () => {
    glance.value = { state: 'working', since: Date.now() - 65_000 }
    const { result } = renderHook(() =>
      useWorkspaceCanvasLabelColorFilter({
        nodes: [{ ...pixelNode({ kind: 'agent' }), id: 'n1' }],
        edges: [],
        spaces: [],
      }),
    )
    render(
      <>
        <div role="group" {...result.current.filteredNodes[0].domAttributes} />
        {card(agent)}
      </>,
    )
    expect(tile().querySelector('time')?.textContent).toBe('1:05')
    expect(screen.getByRole('group', { name: 'Fix the flicker Working' })).toBeInTheDocument()
    expect(tile().querySelector('[aria-hidden="true"] .workspace-far-tile__title')).toBeNull()
  })

  it('is dimmed with its window by the colour filter', () => {
    const { rerender } = render(card({}))
    expect(tile()).not.toHaveAttribute('data-dimmed')
    rerender(card({}, { dimmed: true }))
    expect(tile()).toHaveAttribute('data-dimmed')
  })

  it('keeps only the head where a card is a tile', () => {
    render(card({ note: { text: 'body' } as never }, { detailed: false }))
    expect(tile().textContent).toBe('Fix the flicker')
    expect(tile()).toHaveAttribute('data-emblem')
  })

  it('draws every window but an agent as a quiet one', () => {
    const { rerender } = render(card(agent, { detailed: false }))
    expect(tile()).not.toHaveAttribute('data-quiet')
    expect(tile()).not.toHaveAttribute('data-emblem')
    for (const kind of ['terminal', 'note', 'task', 'role', 'document', 'website'] as const) {
      rerender(card({ kind }))
      expect(tile()).toHaveAttribute('data-quiet')
      expect(tile()).toHaveAttribute('data-window-kind', kind)
    }
  })

  it('lets a task step back once it is done', () => {
    const task = (status: string) => card({ kind: 'task', task: { status } } as never)
    const { rerender } = render(task('doing'))
    expect(tile()).not.toHaveAttribute('data-done')
    rerender(task('done'))
    expect(tile()).toHaveAttribute('data-done')
  })

  it('tells each word of a name the widest word up to it, so a name only ever loses its end', () => {
    const { rerender } = render(card({}, { title: 'Fix the flickering tab' }))
    const title = () => tile().querySelector<HTMLElement>('.workspace-far-tile__title')!
    const cells = () =>
      [...title().children].map(word => (word as HTMLElement).style.getPropertyValue('--cells'))
    expect(title().textContent).toBe('Fix the flickering tab')
    expect(cells()).toEqual(['3', '3', '10', '10'])
    expect(title().style.getPropertyValue('--cells')).toBe('3')
    rerender(card({}, { title: '更新日志' }))
    expect(title().textContent).toBe('更新日志')
    expect(title().style.getPropertyValue('--cells')).toBe('2')
  })

  it('shows what an agent asks, the command first, then the choices', () => {
    glance.value = {
      state: 'waiting',
      need: { reason: 'permission', text: 'pnpm test\nRun the tests', options: ['Yes', 'No'] },
    }
    render(card(agent))
    expect(tile().getAttribute('data-glance-state')).toBe('waiting')
    expect(tile().querySelector('code')?.textContent).toBe('pnpm test')
    expect(tile().querySelector('p')?.textContent).toBe('Run the tests')
    expect([...tile().querySelectorAll('.glance-card__option')].map(e => e.textContent)).toEqual([
      '1Yes',
      '2No',
    ])
  })

  it('shows the newest line of a running session first in the DOM, so older ones give way', () => {
    glance.value = { state: 'working', since: Date.now(), lines: ['old', 'new'] }
    render(card(agent))
    expect(tile().querySelector('.glance-card__screen')?.textContent).toBe('newold')
  })

  it('writes the last lines of a screen and draws all of them as a texture', () => {
    glance.value = { lines: ['one', 'two', 'three', '1 passed', 'done in 2s', '━━━━'] }
    render(card({ kind: 'terminal' }))
    const written = [...tile().querySelectorAll('.glance-card__screen > [data-tone]')]
    // A rule under the last line says nothing.
    expect(written.map(line => line.textContent)).toEqual(['done in 2s', '1 passed', 'three'])
    expect(written.map(line => line.getAttribute('data-tone'))).toEqual(['text', 'pass', 'text'])
    const texture = tile().querySelector('.glance-card__past > svg')
    expect(texture).toHaveAttribute('aria-hidden', 'true')
    expect(texture).toHaveAttribute('viewBox', '0 0 10 5')
  })

  it('draws a full-screen program from its top, where no row is the newest', () => {
    glance.value = { lines: ['CPU 38%', 'PID COMMAND'], isFullScreen: true }
    render(card({ kind: 'terminal' }))
    const drawn = tile().querySelector('.glance-card__screen')
    expect(drawn).toHaveAttribute('data-full-screen')
    expect(drawn?.textContent).toBe('')
    expect(drawn?.querySelectorAll('path')).toHaveLength(1)
  })

  it('names a file without the way to it, and marks a word that may be wider than the card', () => {
    glance.value = { lines: ['Edited …/svg.ts +4 -0', 'Edited workspaceCanvas.tsx'] }
    render(card({ kind: 'terminal' }))
    const [newest, older] = tile().querySelectorAll('.glance-card__screen > [data-tone]')
    expect(older.textContent).toBe('Edited svg.ts +4 -\u20600')
    expect(older.querySelector('span')).toBeNull()
    expect(newest.querySelector('span')?.textContent).toBe(' workspaceCanvas.tsx')
    expect(newest.querySelector('span')?.style.getPropertyValue('--cells')).toBe('19')
  })

  it('never lets a command to approve break inside a word', () => {
    glance.value = {
      state: 'waiting',
      need: {
        reason: 'permission',
        text: 'curl a.io/v1?all - --compare\nCompare with --base',
        options: [],
      },
    }
    render(card(agent))
    expect(tile().querySelector('code')?.textContent).toBe(
      'curl a.io/v1?\u2060all - -\u2060-\u2060compare',
    )
    expect(tile().querySelector('p')?.textContent).toBe('Compare with -\u2060-\u2060base')
  })

  it('never lets a title that is a command break inside an option', () => {
    render(card({ kind: 'terminal' }, { title: 'pnpm test --watch' }))
    expect(tile().querySelector('.workspace-far-tile__title')?.textContent).toBe(
      'pnpm test -\u2060-\u2060watch',
    )
  })

  it('never lets the newest line of a screen break inside an option', () => {
    glance.value = { state: 'working', lines: ['Bash(pnpm test --run)'] }
    render(card(agent))
    expect(tile().querySelector('.glance-card__screen')?.textContent).toBe(
      'Bash(pnpm test -\u2060-\u2060run)',
    )
  })

  it('shows the start of the last answer, and the error of an agent that failed', () => {
    glance.value = { state: 'finished', reply: '**Done.**', lines: ['prompt'] }
    const { rerender } = render(card(agent))
    expect(tile().textContent).toContain('Done.')
    expect(tile().textContent).not.toContain('prompt')
    glance.value = { state: 'failed', lines: ['prompt'] }
    rerender(card({ ...agent, lastError: 'claude not found' }))
    expect(tile().textContent).toContain('claude not found')
  })

  it('counts the seconds of a turn without rendering the card again', () => {
    vi.useFakeTimers()
    glance.value = { state: 'working', since: Date.now() - 62_000 }
    render(card(agent))
    const head = tile().querySelector('.glance-card__head')
    const changes = vi.fn()
    const observer = new MutationObserver(changes)
    observer.observe(tile(), { attributes: true, childList: true, subtree: true })
    expect(tile().querySelector('time')?.textContent).toBe('1:02')
    act(() => vi.advanceTimersByTime(1000))
    expect(tile().querySelector('time')?.textContent).toBe('1:03')
    expect(observer.takeRecords().filter(record => record.target === head)).toEqual([])
    observer.disconnect()
  })

  it('says how long an agent has waited once its own first minute is over', () => {
    // The clock itself is still in the same minute 31 seconds from here.
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1, 12, 0, 0) })
    glance.value = { state: 'waiting', since: Date.now() - 30_000 }
    render(card(agent))
    expect(tile().querySelector('time')).toBeNull()
    act(() => vi.advanceTimersByTime(31_000))
    expect(tile().querySelector('time')?.textContent).toMatch(/1/)
  })

  it('offers an answer while you reach for the card and keeps it while you type', () => {
    canReply.value = true
    const data = { ...agent, agent: { provider: 'claude-code' }, status: 'standby' } as never
    const { rerender } = render(card(data))
    expect(screen.queryByTestId('session-reply')).toBeNull()
    rerender(card(data, { reached: true }))
    const input = screen.getByTestId('session-reply-input')
    act(() => input.focus())
    rerender(card(data, { reached: false }))
    expect(screen.getByTestId('session-reply')).toBeTruthy()
    // Tab leads from the field to its button.
    fireEvent.blur(input, { relatedTarget: screen.getByTestId('session-reply-send') })
    expect(screen.getByTestId('session-reply')).toBeTruthy()
    // Another app came to the front: the field still has the focus when the window returns.
    fireEvent.blur(input)
    expect(screen.getByTestId('session-reply')).toBeTruthy()
    act(() => input.blur())
    expect(screen.queryByTestId('session-reply')).toBeNull()
  })

  it('lets go of the answer when the agent starts to wait and nothing was typed', () => {
    canReply.value = true
    const data = {
      ...agent,
      agent: { provider: 'claude-code' },
      status: 'standby',
    } as TerminalNodeData
    const { rerender } = render(card(data, { reached: true }))
    act(() => screen.getByTestId('session-reply-input').focus())
    rerender(
      card({ ...data, agentRuntimeObservation: { status: 'waiting' } } as TerminalNodeData, {
        reached: false,
      }),
    )
    expect(screen.queryByTestId('session-reply')).toBeNull()
  })

  it('shows how a document begins, with its outline for a card too small to read', () => {
    useDocumentPreviewStore
      .getState()
      .setPreview('n1', { start: '# Export\n\nwrapped\nline', picture: null })
    render(card({ kind: 'document', document: { uri: 'file:///repo/docs/export.md' } }))
    expect(tile().querySelector('.glance-card__prose')?.textContent).toBe('Exportwrapped line')
    expect(tile().querySelector('.glance-card__outline path')).not.toBeNull()
  })

  it('shows a source file as its outline', () => {
    useDocumentPreviewStore
      .getState()
      .setPreview('n1', { start: 'const a = 1\n\n  a()', picture: null })
    render(card({ kind: 'document', document: { uri: 'file:///repo/src/a.ts' } }))
    expect(tile().textContent).toBe('Fix the flicker')
    expect(tile().querySelector('.glance-card__outline path')?.getAttribute('d')).toBe(
      'M0 0.5h5M6 0.5h1M8 0.5h1M10 0.5h1M2 1.5h3',
    )
  })

  it('shows an image or a video file as its picture', () => {
    const show = (kind: 'image' | 'video', url: string) =>
      act(() =>
        useDocumentPreviewStore.getState().setPreview('n1', { start: '', picture: { kind, url } }),
      )
    show('image', 'blob:picture')
    render(card({ kind: 'document', document: { uri: 'file:///repo/docs/shot.png' } }))
    expect(tile().querySelector('.glance-card__picture img')?.getAttribute('src')).toBe(
      'blob:picture',
    )
    expect(tile()).toHaveAttribute('data-pictured')
    show('video', 'blob:clip')
    expect(tile().querySelector('.glance-card__picture video')?.getAttribute('src')).toBe(
      'blob:clip',
    )
  })

  it('shows a website as its last picture, or else where it lives', () => {
    const data = { kind: 'website', website: { url: 'https://example.com/a' } } as never
    render(card(data))
    expect(tile().querySelector('.glance-card__host')?.textContent).toBe('example.com')
    expect(tile()).toHaveAttribute('data-emblem')
    act(() =>
      useWebsiteWindowStore.setState({
        runtimeByNodeId: { n1: { title: 'Example', snapshotDataUrl: 'data:image/png;base64,AA' } },
      } as never),
    )
    expect(tile().querySelector('.glance-card__picture img')?.getAttribute('src')).toContain(
      'data:',
    )
    expect(tile().textContent).toBe('Example')
    expect(tile()).not.toHaveAttribute('data-emblem')
  })

  it('leaves a picture to its own window', () => {
    render(card({ kind: 'image' }))
    expect(tile().hasAttribute('data-bare')).toBe(true)
    expect(tile().textContent).toBe('')
  })
})
