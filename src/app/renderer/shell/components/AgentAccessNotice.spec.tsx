import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '@app/renderer/i18n'
import type {
  TerminalNodeData,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import {
  AGENT_ACCESS_NOTICE_STORAGE_KEY,
  readAgentAccessNotice,
  useAgentAccessNoticeStore,
} from '@contexts/settings/presentation/renderer/agentAccessNoticeStore'
import { useSettingsPanelActions } from '@contexts/settings/presentation/renderer/useSettingsPanelActions'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import { useAppStore } from '../store/useAppStore'
import { AgentAccessNotice } from './AgentAccessNotice'

const TEXT = 'Agents on your canvas can change anything in OpenCove, in every project (Operator).'

const windowOf = (data: Partial<TerminalNodeData>) =>
  ({ id: 'window', position: { x: 0, y: 0 }, data: { sessionId: 'session', ...data } }) as never

/** A background project counts too: the level is one setting for every project. */
const projects = (...nodes: never[]) =>
  [
    { id: 'shown', nodes: [] },
    { id: 'background', nodes },
  ] as unknown as WorkspaceState[]

const RUNNING = windowOf({ kind: 'agent', status: 'standby' })

const stubMeta = (meta: Record<string, unknown>) =>
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { meta: { isTest: false, runtime: 'electron', ...meta } },
  })

const setLevel = (agentControlLevel: 'operator' | 'collaborator') =>
  act(() =>
    useAppStore.setState({ agentSettings: { ...DEFAULT_AGENT_SETTINGS, agentControlLevel } }),
  )
const setProjects = (workspaces: WorkspaceState[]) =>
  act(() => useAppStore.setState({ workspaces }))
const notice = () => screen.queryByTestId('agent-access-notice')
const stored = () => window.localStorage.getItem(AGENT_ACCESS_NOTICE_STORAGE_KEY)

/** What a start of the app reads. */
const restart = () => {
  cleanup()
  useAgentAccessNoticeStore.setState({ state: readAgentAccessNotice() })
}

function show() {
  const onOpenSettings = vi.fn()
  render(<AgentAccessNotice onOpenSettings={onOpenSettings} />)
  return { onOpenSettings }
}

beforeEach(async () => {
  window.localStorage.clear()
  restart()
  await applyUiLanguage('en')
  stubMeta({})
  setLevel('operator')
  setProjects([])
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'opencoveApi')
})

describe('the one-time notice about what agents may change', () => {
  it('appears when the first agent runs, and names the level', () => {
    show()
    expect(notice()).toBeNull()

    setProjects(projects(RUNNING))

    expect(notice()).toHaveTextContent(TEXT)
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([
      'Keep Operator',
      'Use Collaborator',
      'Open settings',
    ])
    // It asks beside the work: it is no dialog, and it takes no focus.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body).toHaveFocus()
  })

  it.each([
    ['a note', windowOf({ kind: 'note' })],
    ['a plain terminal', windowOf({ kind: 'terminal', status: 'running' })],
    ['an agent that ended', windowOf({ kind: 'agent', status: 'exited' })],
    [
      'an agent seen to exit',
      windowOf({
        kind: 'agent',
        status: 'running',
        agentRuntimeObservation: { status: 'exited' } as never,
      }),
    ],
    [
      'an agent without a session yet',
      windowOf({ kind: 'agent', status: 'running', sessionId: '' }),
    ],
  ])('does not appear for %s', (_name, node) => {
    show()
    setProjects(projects(node))
    expect(notice()).toBeNull()
  })

  it('appears for an agent typed into a terminal: the level holds for it too', () => {
    show()
    setProjects(
      projects(
        windowOf({
          kind: 'terminal',
          status: 'running',
          agentOverlay: { activity: { phase: 'running' }, status: 'running' } as never,
        }),
      ),
    )
    expect(notice()).not.toBeNull()
  })

  it('stays until it is answered: after the agent ended, and after a restart', () => {
    show()
    setProjects(projects(RUNNING))
    setProjects([])
    expect(notice()).not.toBeNull()

    restart()
    show()
    expect(notice()).not.toBeNull()
  })

  it('Keep Operator answers it for good and changes no setting', () => {
    show()
    setProjects(projects(RUNNING))
    const before = useAppStore.getState().agentSettings

    fireEvent.click(screen.getByRole('button', { name: 'Keep Operator' }))

    expect(notice()).toBeNull()
    expect(useAppStore.getState().agentSettings).toBe(before)
    restart()
    show()
    expect(notice()).toBeNull()
  })

  it('Use Collaborator sets the level and answers it for good', () => {
    show()
    setProjects(projects(RUNNING))

    fireEvent.click(screen.getByRole('button', { name: 'Use Collaborator' }))

    expect(useAppStore.getState().agentSettings.agentControlLevel).toBe('collaborator')
    expect(notice()).toBeNull()
    setLevel('operator')
    expect(notice()).toBeNull()
  })

  it('Open settings goes to the permissions and is not an answer', () => {
    const { onOpenSettings } = show()
    setProjects(projects(RUNNING))

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))

    expect(onOpenSettings).toHaveBeenCalledExactlyOnceWith('agent-permissions')
    expect(notice()).not.toBeNull()
  })

  // An Operator-level agent can write the level with `opencove settings set`.
  it('a level that something else writes hides it while its text is untrue, and answers nothing', () => {
    show()
    setProjects(projects(RUNNING))

    setLevel('collaborator')
    expect(notice()).toBeNull()
    expect(stored()).toBe('asked')
    setLevel('operator')
    expect(notice()).not.toBeNull()
  })

  it('is not asked at the Collaborator level', () => {
    show()
    setLevel('collaborator')
    setProjects(projects(RUNNING))
    expect(notice()).toBeNull()
    expect(stored()).toBeNull()
  })

  it('is not asked after the person chose the level in Settings', () => {
    show()
    const onChange = vi.fn()
    const actions = renderHook(() =>
      useSettingsPanelActions({ settings: DEFAULT_AGENT_SETTINGS, onChange }),
    )
    act(() => actions.result.current.updateAgentControlLevel('operator'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(DEFAULT_AGENT_SETTINGS)
    setProjects(projects(RUNNING))
    expect(notice()).toBeNull()
  })

  it('is answered for this start when the storage refuses the write', () => {
    show()
    setProjects(projects(RUNNING))
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Keep Operator' }))
    setItem.mockRestore()
    expect(notice()).toBeNull()
  })

  it.each([
    ['a browser tab, which is not the app the person runs', { runtime: 'browser' }],
    ['the E2E windows', { isTest: true }],
  ])('is not part of %s', (_name, meta) => {
    stubMeta(meta)
    show()
    setProjects(projects(RUNNING))
    expect(notice()).toBeNull()
    expect(stored()).toBeNull()
  })

  it('shows in the E2E window that asks for it', () => {
    stubMeta({ isTest: true, allowAgentAccessNoticeInTests: true })
    show()
    setProjects(projects(RUNNING))
    expect(notice()).not.toBeNull()
  })

  it('speaks Chinese with the level names of Settings', async () => {
    await applyUiLanguage('zh-CN')
    show()
    setProjects(projects(RUNNING))
    expect(notice()).toHaveTextContent(
      '画布上的 Agent 可以更改 OpenCove 中的任何内容，所有项目都包括在内（操作员）。',
    )
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([
      '保持操作员',
      '改用协作者',
      '打开设置',
    ])
  })
})
