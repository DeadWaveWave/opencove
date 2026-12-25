import React from 'react'
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@app/renderer/i18n'
import { useAppStore } from '../store/useAppStore'
import { FirstRunScreen } from './FirstRunScreen'

vi.mock('./CoveScene', () => ({ CoveScene: () => null }))

const originalApi = window.opencoveApi
const actions = {
  addProjectButtonRef: React.createRef<HTMLButtonElement>(),
  onAddProject: vi.fn(),
  onDropFolder: vi.fn(),
  onRejectDrop: vi.fn(),
}

function screenOf(isShown: boolean): React.JSX.Element {
  return (
    <I18nProvider>
      <FirstRunScreen {...actions} isShown={isShown} isCovered={false} />
    </I18nProvider>
  )
}

function useRuntime(runtime: 'electron' | 'browser'): void {
  window.opencoveApi = {
    ...originalApi,
    meta: { ...originalApi?.meta, runtime },
    filesystem: { getPathForFile: (file: File) => `/home/me/${file.name}` },
  } as unknown as typeof window.opencoveApi
}

function drop(isDirectory: boolean): Event {
  const target = screen.getByText('OpenCove')
  const event = createEvent.drop(target)
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['Files'],
      items: [
        { webkitGetAsEntry: () => ({ isDirectory }), getAsFile: () => new File([], 'lumen') },
      ],
    },
  })
  fireEvent(target, event)
  return event
}

describe('FirstRunScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useRuntime('electron')
  })

  afterEach(() => {
    vi.useRealTimers()
    window.opencoveApi = originalApi
    useAppStore.setState({ persistNotice: null })
  })

  it('offers one thing to do', () => {
    render(screenOf(true))
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))
    expect(actions.onAddProject).toHaveBeenCalledOnce()
  })

  it('adds a dropped folder, and says what to drop when it was a file', () => {
    render(screenOf(true))
    expect(drop(true).defaultPrevented).toBe(true)
    expect(actions.onDropFolder).toHaveBeenCalledExactlyOnceWith('/home/me/lumen')

    expect(drop(false).defaultPrevented).toBe(true)
    expect(actions.onDropFolder).toHaveBeenCalledOnce()
    expect(actions.onRejectDrop).toHaveBeenCalledExactlyOnceWith(
      'Drop a folder to add it as a project.',
    )
  })

  it('does not offer to drop a folder in the web canvas, which cannot read its path', () => {
    useRuntime('browser')
    render(screenOf(true))
    expect(screen.queryByText(/drop one here/)).toBeNull()
    expect(drop(true).defaultPrevented).toBe(false)
    expect(actions.onDropFolder).not.toHaveBeenCalled()
  })

  it('stays for its fade once there is a project, out of reach, and then goes', () => {
    vi.useFakeTimers()
    const { rerender } = render(screenOf(true))
    rerender(screenOf(false))
    expect(screen.getByTestId('first-run')).toHaveAttribute('inert')
    act(() => void vi.advanceTimersByTime(240))
    expect(screen.queryByTestId('first-run')).toBeNull()
  })

  it('is never drawn when the window opens with a project', () => {
    render(screenOf(false))
    expect(screen.queryByTestId('first-run')).toBeNull()
  })

  it('shows a storage problem, which the sidebar would otherwise show', () => {
    useAppStore.setState({
      persistNotice: { tone: 'warning', message: 'Not saved', kind: 'write' },
    })
    render(screenOf(true))
    expect(screen.getByRole('status')).toHaveTextContent('Not saved')
  })
})
