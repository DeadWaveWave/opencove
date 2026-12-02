import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import { useAppStore } from '../store/useAppStore'
import { useAgentAttentionStore } from '../store/useAgentAttentionStore'
import { AGENT_ATTENTION_COALESCE_MS } from '../utils/agentAttentionRouter'
import type { AgentStandbyNotificationPayload } from './useAgentStandbyNotificationWatcher'
import { useAgentStandbyNotifications } from './useAgentStandbyNotifications'

const watcher = vi.hoisted(() => ({
  onStandby: null as null | ((payload: unknown) => void),
}))

vi.mock('@app/renderer/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('./useAgentStandbyNotificationWatcher', () => ({
  useAgentStandbyNotificationWatcher: ({
    onAgentEnteredStandby,
  }: {
    onAgentEnteredStandby: (payload: unknown) => void
  }) => {
    watcher.onStandby = onAgentEnteredStandby
  },
}))
vi.mock('./useAgentStandbyNotificationTitleGate', () => ({
  useAgentStandbyNotificationTitleGate: ({ onReady }: { onReady: (payload: unknown) => void }) => ({
    deferUntilTitleReady: onReady,
    cancelPendingTitle: () => undefined,
  }),
}))
vi.mock('./useAgentStandbyNotificationGitContext', () => ({
  useAgentStandbyNotificationGitContext: () => undefined,
}))

function HookHost(): null {
  useAgentStandbyNotifications()
  return null
}

function payload(sessionId: string): AgentStandbyNotificationPayload {
  return {
    sessionId,
    workspaceId: 'w',
    workspaceName: 'Workspace',
    workspacePath: '/w',
    nodeId: `node-${sessionId}`,
    title: `Agent ${sessionId}`,
    awaitingSessionTitle: false,
    executionDirectory: '/w',
    taskId: null,
  }
}

function setup(result: { shown: boolean; failed?: boolean }, banner = false) {
  const showNotification = vi.fn(async () => result)
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { meta: { platform: 'linux' }, system: { showNotification } },
  })
  useAppStore.setState({
    agentSettings: {
      ...DEFAULT_AGENT_SETTINGS,
      standbyBannerEnabled: banner,
      systemNotificationsEnabled: true,
      notificationSoundEnabled: false,
    },
  })
  useAgentAttentionStore.setState({ notifications: [] })
  const view = render(<HookHost />)
  const standby = async (...ids: string[]) => {
    await act(async () => {
      for (const id of ids) {
        watcher.onStandby?.(payload(id))
      }
      await vi.advanceTimersByTimeAsync(AGENT_ATTENTION_COALESCE_MS)
    })
  }
  const cards = () =>
    useAgentAttentionStore
      .getState()
      .notifications.map(card => card.sessionId)
      .toSorted()
  return { showNotification, standby, cards, view }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'opencoveApi')
})

describe('system notification failure falls back to the in-app card', () => {
  it('shows a card for the Agent when the system notification failed and the banner is off', async () => {
    const { standby, cards } = setup({ shown: false, failed: true })
    await standby('a')
    expect(cards()).toEqual(['a'])
  })

  it('shows a card for every Agent of a coalesced summary that failed', async () => {
    const { standby, cards, showNotification } = setup({ shown: false, failed: true })
    await standby('a', 'b', 'c')
    expect(showNotification).toHaveBeenCalledTimes(2)
    expect(cards()).toEqual(['a', 'b', 'c'])
  })

  it('shows no card for the foreground drop (shown false without failed)', async () => {
    const { standby, cards } = setup({ shown: false })
    await standby('a', 'b')
    expect(cards()).toEqual([])
  })

  it('shows no card when the notification was shown', async () => {
    const { standby, cards } = setup({ shown: true })
    await standby('a')
    expect(cards()).toEqual([])
  })

  it('shows exactly one card when the banner is on and the notification failed', async () => {
    const { standby, cards } = setup({ shown: false, failed: true }, true)
    await standby('a')
    expect(cards()).toEqual(['a'])
  })
})
