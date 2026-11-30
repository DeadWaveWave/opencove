import { createAppError } from '@shared/errors/appError'
import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '@app/renderer/i18n'
import { TerminalLinkHost } from '@contexts/workspace/presentation/renderer/components/terminalNode/links/TerminalLinkHost'
import {
  TERMINAL_LINK_EVENT,
  type TerminalLinkIntent,
} from '@contexts/workspace/presentation/renderer/components/terminalNode/links/linkHostEvent'

const { stat, approve, onOpen } = vi.hoisted(() => ({
  stat: vi.fn(),
  approve: vi.fn(),
  onOpen: vi.fn(),
}))
vi.mock(
  '@contexts/workspace/presentation/renderer/utils/terminalLinkApi',
  async importOriginal => ({
    ...(await importOriginal<object>()),
    statTerminalLink: stat,
    getTerminalLinkEnvironment: async () => ({ platform: 'posix', home: '/home/test' }),
    getTerminalSystemOpenCapability: async () => true,
    canOpenTerminalTargetWithSystem: () => false,
    openTerminalTargetWithSystem: vi.fn(),
    openTerminalUrl: vi.fn(),
    copyTerminalLink: vi.fn(),
  }),
)
let container: HTMLDivElement
beforeEach(() => {
  vi.resetAllMocks()
  container = document.createElement('div')
  document.body.append(container)
  window.opencoveApi = { filesystem: { approvePath: approve } } as never
  stat.mockResolvedValue({ reason: 'not_approved' })
  approve.mockImplementation(async () => {
    stat.mockResolvedValue({ kind: 'file' })
    return { status: 'approved' }
  })
  onOpen.mockResolvedValue(true)
})
afterEach(async () => {
  container.remove()
  await applyUiLanguage('en')
})
function mount(endpointId = 'local') {
  const ref = { current: container }
  const options = { workerBinding: { endpointId, mountId: 'mount' }, onOpenFileLink: onOpen }
  return {
    ...render(<TerminalLinkHost containerRef={ref} sessionId="one" options={options} />),
    ref,
    options,
  }
}
function dispatch(action: 'menu' | 'open' = 'menu', path = '/outside/note.md') {
  const link: TerminalLinkIntent = {
    action,
    target: { kind: 'file', path },
    text: path,
    clientX: 10,
    clientY: 10,
    bufferRow: 1,
    isCurrent: () => true,
    focusTerminal: vi.fn(),
  }
  act(() => container.dispatchEvent(new CustomEvent(TERMINAL_LINK_EVENT, { detail: link })))
  return link
}
it.each(['menu', 'open'] as const)(
  'requests native consent on %s, re-stats and opens',
  async action => {
    mount()
    const link = dispatch(action)
    if (action === 'menu') {
      expect(await screen.findByText(/outside the approved folders/)).toBeInTheDocument()
      expect(approve).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Open file…', exact: true }))
    }
    await waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
    expect(approve).toHaveBeenCalledExactlyOnceWith({ uri: 'file:///outside/note.md' })
    expect(stat).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(link.focusTerminal).toHaveBeenCalledOnce()
  },
)
it('closes the card and restores focus on cancellation without opening', async () => {
  approve.mockResolvedValue({ status: 'cancelled' })
  mount()
  const link = dispatch()
  fireEvent.click(await screen.findByRole('button', { name: 'Open file…', exact: true }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(onOpen).not.toHaveBeenCalled()
  expect(stat).toHaveBeenCalledOnce()
  expect(link.focusTerminal).toHaveBeenCalledOnce()
})
it.each(['remote', 'web'])('does not offer local consent for %s', async runtime => {
  if (runtime === 'web') {
    window.opencoveApi = { filesystem: {} } as never
  }
  mount(runtime === 'remote' ? 'remote' : 'local')
  dispatch('open')
  // Without a consent route the card must not ask for a confirmation it cannot take.
  await screen.findByText('This file is outside the approved folders.')
  expect(screen.getByRole('button', { name: 'Open file', exact: true })).toBeDisabled()
  expect(approve).not.toHaveBeenCalled()
})
it('names a remote mount scope failure', async () => {
  stat.mockResolvedValue({ reason: 'outside_mount' })
  mount('remote')
  dispatch()
  await screen.findByText(/outside the Worker's mounted folder/)
  expect(screen.getByRole('button', { name: 'Open file', exact: true })).toBeDisabled()
  expect(stat).toHaveBeenCalledOnce()
})
it.each(['consent', 'restat'])(
  'discards a late %s result when the session changes',
  async stage => {
    let finish!: (value: unknown) => void
    if (stage === 'consent') {
      approve.mockReturnValue(
        new Promise(resolve => {
          finish = resolve
        }),
      )
    } else {
      approve.mockImplementation(async () => {
        stat.mockReturnValue(
          new Promise(resolve => {
            finish = resolve
          }),
        )
        return { status: 'approved' }
      })
    }
    const view = mount()
    dispatch('open')
    await waitFor(() =>
      expect(stage === 'consent' ? approve : stat).toHaveBeenCalledTimes(
        stage === 'consent' ? 1 : 2,
      ),
    )
    view.rerender(
      <TerminalLinkHost containerRef={view.ref} sessionId="two" options={view.options} />,
    )
    await act(async () => finish(stage === 'consent' ? { status: 'approved' } : { kind: 'file' }))
    expect(onOpen).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  },
)
it('localises consent and media actions in Chinese', async () => {
  await applyUiLanguage('zh-CN')
  mount()
  dispatch('menu', '/outside/shot.png')
  await screen.findByText('此文件不在已授权的目录中，打开前需要你确认。')
  expect(screen.getByRole('button', { name: '预览图片…', exact: true })).toBeEnabled()
})

it('keeps the directory action when approval is revoked after resolving the card', async () => {
  stat.mockResolvedValue({ kind: 'directory' })
  mount()
  dispatch()
  const button = await screen.findByRole('button', { name: 'Open in file explorer', exact: true })
  stat.mockResolvedValue({ reason: 'not_approved' })
  fireEvent.click(button)
  expect(
    await screen.findByRole('button', { name: 'Open in file explorer…', exact: true }),
  ).toBeEnabled()
  expect(approve).not.toHaveBeenCalled()
})

it.each([
  ['not_found', 'The target was not found.'],
  ['forbidden', 'The operating system denied access to this target.'],
  ['unavailable', 'This target cannot be opened in the current environment.'],
] as const)(
  'preserves %s from main when consent cannot inspect the path',
  async (reason, message) => {
    approve.mockRejectedValue(createAppError('filesystem.stat_failed', { params: { reason } }))
    mount()
    dispatch('menu')
    fireEvent.click(await screen.findByRole('button', { name: 'Open file…', exact: true }))
    await screen.findByText(message)
    expect(onOpen).not.toHaveBeenCalled()
  },
)

it.each(['joined', 'fragment'] as const)(
  'requests consent for the %s identity of a hard-wrapped file',
  async selected => {
    if (selected === 'fragment') {
      stat.mockResolvedValueOnce({ reason: 'not_found' })
    }
    mount()
    const link: TerminalLinkIntent = {
      action: 'open',
      target: {
        kind: 'file',
        path: '/outside/Sources/a.ts',
        line: 23,
        fallback: { kind: 'file', rawTarget: '/outside/ources/a.ts', line: 3 },
      },
      text: 'Sources/a.ts:23',
      clientX: 10,
      clientY: 10,
      bufferRow: 2,
      isCurrent: () => true,
      focusTerminal: vi.fn(),
    }
    act(() => container.dispatchEvent(new CustomEvent(TERMINAL_LINK_EVENT, { detail: link })))
    await waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
    const path = selected === 'joined' ? '/outside/Sources/a.ts' : '/outside/ources/a.ts'
    expect(approve).toHaveBeenCalledExactlyOnceWith({ uri: `file://${path}` })
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ path, line: selected === 'joined' ? 23 : 3 }),
    )
    expect(stat.mock.calls.map(([reference]) => reference.uri)).toEqual(
      selected === 'joined'
        ? ['file:///outside/Sources/a.ts', 'file:///outside/Sources/a.ts']
        : [
            'file:///outside/Sources/a.ts',
            'file:///outside/ources/a.ts',
            'file:///outside/ources/a.ts',
          ],
    )
  },
)
