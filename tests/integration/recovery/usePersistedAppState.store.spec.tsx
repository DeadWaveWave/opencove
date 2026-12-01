import React, { useEffect } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'

const { flushScheduledPersistedStateWrite, schedulePersistedStateWrite } = vi.hoisted(() => ({
  flushScheduledPersistedStateWrite: vi.fn(),
  schedulePersistedStateWrite: vi.fn(),
}))
vi.mock('../../../src/contexts/workspace/presentation/renderer/utils/persistence', async () => {
  const actual = await vi.importActual<
    typeof import('../../../src/contexts/workspace/presentation/renderer/utils/persistence')
  >('../../../src/contexts/workspace/presentation/renderer/utils/persistence')
  return { ...actual, flushScheduledPersistedStateWrite, schedulePersistedStateWrite }
})
import { usePersistedAppState } from '../../../src/app/renderer/shell/hooks/usePersistedAppState'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { requestWorkspaceDocumentPersistFlush } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

const produce = () =>
  ({
    formatVersion: 0,
    activeWorkspaceId: null,
    workspaces: [],
    settings: DEFAULT_AGENT_SETTINGS,
  }) as never
const project = (id: string) => ({ id }) as WorkspaceState

function Harness({ hydrated = true, child }: { hydrated?: boolean; child?: React.ReactNode }) {
  usePersistedAppState({ isHydrated: hydrated, producePersistedState: produce })
  return <>{child}</>
}

describe('usePersistedAppState follows the app store', () => {
  beforeEach(() => {
    flushScheduledPersistedStateWrite.mockReset()
    schedulePersistedStateWrite.mockReset()
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: { meta: { isTest: true } },
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })
  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  const writes: Array<[string, () => void]> = [
    ['workspaces', () => useAppStore.setState({ workspaces: [project('w')] })],
    ['activeWorkspaceId', () => useAppStore.setState({ activeWorkspaceId: 'w' })],
    [
      'agentSettings',
      () =>
        useAppStore.setState({ agentSettings: { ...DEFAULT_AGENT_SETTINGS, uiTheme: 'light' } }),
    ],
  ]
  it.each(writes)('schedules a write for a change to %s', async (_name, write) => {
    render(<Harness />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    await act(async () => write())
    expect(schedulePersistedStateWrite).toHaveBeenCalledTimes(1)
  })

  it('schedules nothing for a field it does not persist, nor before hydration', async () => {
    const view = render(<Harness hydrated={false} />)
    await act(async () => {})
    await act(async () => useAppStore.setState({ workspaces: [project('w')] }))
    expect(schedulePersistedStateWrite).not.toHaveBeenCalled()
    view.rerender(<Harness />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    await act(async () => useAppStore.setState({ isProjectCreatorOpen: true }))
    expect(schedulePersistedStateWrite).not.toHaveBeenCalled()
  })

  it('stops following the store when it unmounts', async () => {
    const view = render(<Harness />)
    await act(async () => {})
    view.unmount()
    schedulePersistedStateWrite.mockClear()
    await act(async () => useAppStore.setState({ workspaces: [project('w')] }))
    expect(schedulePersistedStateWrite).not.toHaveBeenCalled()
  })

  it('saves a write a child makes in the commit where hydration completes', async () => {
    function Child({ on }: { on: boolean }) {
      useEffect(() => {
        if (on) {
          useAppStore.setState({ workspaces: [project('normalized')] })
        }
      }, [on])
      return null
    }
    const view = render(<Harness hydrated={false} child={<Child on={false} />} />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    await act(async () => view.rerender(<Harness hydrated child={<Child on />} />))
    await act(async () => {})
    expect(schedulePersistedStateWrite).toHaveBeenCalled()
  })

  it('does not save at hydration alone', async () => {
    const view = render(<Harness hydrated={false} />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    await act(async () => view.rerender(<Harness hydrated />))
    await act(async () => {})
    expect(schedulePersistedStateWrite).not.toHaveBeenCalled()
  })

  it('runs a requested flush, once, and writes before it', async () => {
    render(<Harness />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    flushScheduledPersistedStateWrite.mockClear()
    await act(async () => requestWorkspaceDocumentPersistFlush())
    await act(async () => {})
    expect(schedulePersistedStateWrite).toHaveBeenCalled()
    expect(flushScheduledPersistedStateWrite).toHaveBeenCalledTimes(1)
    expect(schedulePersistedStateWrite.mock.invocationCallOrder[0]).toBeLessThan(
      flushScheduledPersistedStateWrite.mock.invocationCallOrder[0],
    )
  })

  it('runs a requested flush after all of the caller synchronous work', async () => {
    let marker = 'before'
    const seen: string[] = []
    flushScheduledPersistedStateWrite.mockImplementation(() => {
      seen.push(marker)
    })
    render(<Harness />)
    await act(async () => {})
    await act(async () => {
      requestWorkspaceDocumentPersistFlush()
      useAppStore.setState({ workspaces: [project('x')] })
      // Stands for a write to another persisted source (the collapse store) after the app store's.
      marker = 'late write'
    })
    expect(seen).toEqual(['late write'])
  })

  // By design: a flush requested one tick before its write flushes what exists then; the write is
  // scheduled and saved by the debounce (and by the quit and unload flushes), not flushed at once.
  it('flushes a request one tick before its write without the write, and still schedules the write', async () => {
    let marker = 'before'
    const seen: string[] = []
    flushScheduledPersistedStateWrite.mockImplementation(() => {
      seen.push(marker)
    })
    render(<Harness />)
    await act(async () => {})
    schedulePersistedStateWrite.mockClear()
    await act(async () => {
      requestWorkspaceDocumentPersistFlush()
      await Promise.resolve()
      await Promise.resolve()
      useAppStore.setState({ workspaces: [project('y')] })
      marker = 'late write'
    })
    expect(seen).toEqual(['before'])
    expect(schedulePersistedStateWrite.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('keeps reaching the latest hook after hydration changes it', async () => {
    const view = render(<Harness hydrated={false} />)
    await act(async () => view.rerender(<Harness hydrated />))
    schedulePersistedStateWrite.mockClear()
    await act(async () => requestWorkspaceDocumentPersistFlush())
    await act(async () => {})
    expect(schedulePersistedStateWrite).toHaveBeenCalled()
    expect(flushScheduledPersistedStateWrite).toHaveBeenCalled()
  })
})
