import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GlanceCard } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/GlanceCard'
import {
  useDocumentPreviewStore,
  usePublishDocumentPreview,
} from '../../../../src/contexts/workspace/presentation/renderer/store/useDocumentPreviewStore'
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
  async importOriginal => ({
    ...(await importOriginal<object>()),
    useSessionGlance: () => ({
      state: 'idle',
      since: null,
      need: null,
      reply: null,
      lines: [],
      ...glance.value,
    }),
    useSessionState: () => ({ state: 'idle', since: null, run: null, ...glance.value }),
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
    const { rerender } = render(card({ note: { text: 'body' } as never }, { detailed: false }))
    expect(tile().textContent).toBe('Fix the flicker')
    const website = { kind: 'website', website: { url: 'https://example.com/a' } } as never
    rerender(card(website, { detailed: false }))
    expect(tile().textContent).toBe('Fix the flicker')
  })

  it('draws every window but an agent as a quiet one', () => {
    const { rerender } = render(card(agent, { detailed: false }))
    expect(tile()).not.toHaveAttribute('data-quiet')
    for (const kind of ['terminal', 'note', 'task', 'role', 'document', 'website'] as const) {
      rerender(card({ kind }))
      expect(tile()).toHaveAttribute('data-quiet')
      expect(tile()).toHaveAttribute('data-window-kind', kind)
    }
  })

  it('says where a task is and how much it matters, until it is done and steps back', () => {
    const task = (status: string, priority: string | null) =>
      card({ kind: 'task', task: { status, priority, requirement: 'No empty frame.' } } as never)
    const { rerender } = render(task('doing', 'high'))
    expect(tile().textContent).toBe('Fix the flickerDoingNo empty frame.')
    expect(tile()).not.toHaveAttribute('data-done')
    expect(screen.getByRole('img', { name: 'High' }).querySelectorAll('[data-lit]')).toHaveLength(3)
    rerender(task('doing', null))
    expect(screen.queryByRole('img')).toBeNull()
    rerender(task('done', 'urgent'))
    expect(tile()).toHaveAttribute('data-done')
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('shows who works on a task beside its tags', () => {
    const task = { status: 'doing', tags: ['canvas', '0.8'], linkedAgentNodeId: 'a1' }
    const { rerender } = render(card({ kind: 'task', task } as never))
    const foot = () => tile().querySelector('.glance-card__foot')
    expect(foot()?.textContent).toBe('canvas0.8')
    expect(foot()?.querySelector('.agent-picture')).toBeNull()
    glance.value = { state: 'waiting', since: Date.now() - 5 * 60_000 }
    rerender(card({ kind: 'task', task } as never, { linkedAgent: agent as TerminalNodeData }))
    expect(foot()?.querySelector('.agent-picture')).not.toBeNull()
    expect(foot()?.querySelector('[data-state="waiting"] time')?.textContent).toBe('5m')
    // Its picture and its mark are only to be seen; a screen reader gets the word.
    expect(foot()?.textContent).toBe('Needs your answer5mcanvas0.8')
  })

  it('shows what a role is there for, then what it tells its agent', () => {
    const role = { roleName: 'Reviewer', roleDescription: 'Finds real bugs.', promptTemplate: '' }
    const { rerender } = render(card({ kind: 'role', role } as never))
    expect(tile().textContent).toBe('ReviewerFinds real bugs.')
    // A run fills in the input; a card has none to show.
    const promptTemplate = 'Read\nit all.\n\nReview: {{input}}\n\n{{ input }}'
    rerender(card({ kind: 'role', role: { ...role, promptTemplate } } as never))
    expect([...tile().querySelectorAll('p')].map(line => line.textContent)).toEqual([
      'Finds real bugs.',
      'Read it all.',
      'Review: …',
    ])
  })

  it('says where a folder lies, from its project or else on the disk', () => {
    const folder = (uri: string, rootUri: string) =>
      card({ kind: 'folder', folder: { uri, rootUri } } as never)
    const path = () => tile().querySelector('p')?.textContent?.replaceAll('\u200b', '')
    const { rerender } = render(folder('file:///code/app/src/a%20b', 'file:///code/app'))
    expect(path()).toBe('app/src/')
    rerender(folder('file:///code/app', 'file:///code/app'))
    expect(path()).toBe('/code/')
  })

  it('lets a name of one word break at its seams without changing it', () => {
    render(card({}, { title: 'workspaceCanvas.tsx' }))
    const title = tile().querySelector('.workspace-far-tile__title')
    expect(title?.textContent).toBe('workspaceCanvas.tsx')
    expect(title?.innerHTML).toBe('workspace<wbr>Canvas<wbr>.tsx')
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

  it('shows the newest line of a running session, and names a file without the way to it', () => {
    glance.value = { state: 'working', since: Date.now(), lines: ['old', 'Edited …/svg.ts +4 -0'] }
    render(card(agent))
    expect(tile().querySelector('.glance-card__written')?.textContent).toBe('Edited svg.ts +4 -0')
  })

  const output = () => [...tile().querySelectorAll('.glance-card__output > p')]

  it('shows what a terminal printed, up to its last line that says something', () => {
    glance.value = { lines: ['one', '  two', '', '1 passed', 'done in 2s', '━━━━'] }
    render(card({ kind: 'terminal' }))
    expect(output().map(line => line.textContent)).toEqual([
      'one',
      '  two',
      '',
      '1 passed',
      'done in 2s',
    ])
    expect(output()[3]).toHaveAttribute('data-tone', 'pass')
    expect(output()[4]).toHaveAttribute('data-tone', 'text')
  })

  it('shows a full-screen program from its top, where no row is the newest', () => {
    glance.value = { lines: ['CPU 38%', 'PID COMMAND', '━━━━'], isFullScreen: true }
    render(card({ kind: 'terminal' }))
    expect(tile().querySelector('.glance-card__screen')).toHaveAttribute('data-full-screen')
    expect(output()).toHaveLength(3)
  })

  it('has one large number at most, and says it instead of the state', () => {
    glance.value = { state: 'finished', lines: ['ok'], stat: { text: '128 passed', tone: 'pass' } }
    const { rerender } = render(card({ kind: 'terminal' }))
    expect(tile().querySelectorAll('.card-number')).toHaveLength(1)
    expect(tile().querySelector('.glance-card__stat')).toHaveAttribute('data-tone', 'pass')
    expect(tile()).toHaveAttribute('data-told')
    glance.value = { state: 'finished', lines: ['ok'], stat: null }
    rerender(card({ kind: 'terminal' }))
    expect(tile().querySelector('.card-number')).toBeNull()
    expect(tile()).not.toHaveAttribute('data-told')
  })

  it('has no empty window: a tile shows the number of a terminal, or only its name', () => {
    glance.value = { lines: ['ok'], stat: { text: 'exit 2', tone: 'fail' } }
    const { rerender } = render(card({ kind: 'terminal' }, { detailed: false }))
    expect(tile().querySelector('.glance-card__window .card-number')).not.toBeNull()
    expect(output()).toEqual([])
    glance.value = { lines: ['ok'], stat: null }
    rerender(card({ kind: 'terminal' }, { detailed: false }))
    expect(tile().querySelector('.glance-card__window')).toBeNull()
  })

  it('says why a terminal could not start, and nothing of an old error once it runs', () => {
    const lastError = 'spawn /bin/zsh ENOENT'
    const { rerender } = render(card({ kind: 'terminal', sessionId: '', lastError }))
    expect(tile()).toHaveAttribute('data-glance-state', 'failed')
    expect(tile().textContent).toBe(`Fix the flickerFailed${lastError}`)
    rerender(card({ kind: 'terminal', sessionId: 's1', lastError }))
    expect(tile()).toHaveAttribute('data-glance-state', 'idle')
    expect(tile().textContent).toBe('Fix the flicker')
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

  it('shows how a page begins as text', () => {
    renderHook(() => usePublishDocumentPreview('n1', '# Export\n\nwrapped\nline', null))
    render(card({ kind: 'document', document: { uri: 'file:///repo/docs/export.md' } }))
    expect(tile().querySelector('[data-line="heading"]')?.textContent).toBe('Export')
    expect(tile().textContent).toBe('Fix the flickerExportwrapped line')
  })

  it('shows how a source file begins, line by line, and how long all of it is', () => {
    renderHook(() => usePublishDocumentPreview('n1', 'const a = 1\n\n  a()\n', null))
    render(card({ kind: 'document', document: { uri: 'file:///repo/src/a.ts' } }))
    expect(
      [...tile().querySelectorAll('.glance-card__code > p')].map(line => line.textContent),
    ).toEqual(['const a = 1', '  a()'])
    expect(tile().querySelector('.glance-card__foot')?.textContent).toBe('3 lines')
  })

  it('shows an image or a video file as its picture', () => {
    const show = (kind: 'image' | 'video', url: string) =>
      act(() =>
        useDocumentPreviewStore
          .getState()
          .setPreview('n1', { start: '', lineCount: 0, picture: { kind, url } }),
      )
    const picture = (tag: string) =>
      tile().querySelector(`.glance-card__window ${tag}`)?.getAttribute('src')
    show('image', 'blob:picture')
    render(card({ kind: 'document', document: { uri: 'file:///repo/docs/shot.png' } }))
    expect(picture('img')).toBe('blob:picture')
    expect(tile()).toHaveAttribute('data-pictured')
    show('video', 'blob:clip')
    expect(picture('video')).toBe('blob:clip')
  })

  it('shows a website as its last picture, and always where it lives', () => {
    const data = { kind: 'website', website: { url: 'https://example.com/a' } } as never
    render(card(data))
    expect(tile().textContent).toBe('Fix the flickerexample.com')
    // A page nobody has seen yet keeps its place, so the picture moves nothing when it comes.
    expect(tile().querySelector('.glance-card__window > .glance-card__unseen')).not.toBeNull()
    act(() =>
      useWebsiteWindowStore.setState({
        runtimeByNodeId: { n1: { title: 'Example', snapshotDataUrl: 'data:image/png;base64,AA' } },
      } as never),
    )
    expect(tile().querySelector('.glance-card__window img')?.getAttribute('src')).toContain('data:')
    expect(tile().querySelector('.glance-card__unseen')).toBeNull()
    expect(tile()).toHaveAttribute('data-pictured')
    expect(tile().textContent).toBe('Exampleexample.com')
  })

  it('leaves a picture to its own window and only adds its name', () => {
    render(card({ kind: 'image' }))
    expect(tile()).toHaveAttribute('data-bare')
    expect(tile().querySelector('.glance-card__window')).toBeNull()
    expect(tile().textContent).toBe('Fix the flicker')
  })
})
