import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '../store/useAppStore'
import { PersistNoticeRow } from './PersistNoticeRow'

const original = useAppStore.getState()
afterEach(() => act(() => useAppStore.setState(original, true)))

const say = (message: string | null) =>
  act(() =>
    useAppStore.setState({ persistNotice: message === null ? null : { tone: 'error', message } }),
  )

it('says that changes are not saved while the sidebar is out of sight, until they are again', () => {
  const { rerender } = render(<PersistNoticeRow isSidebarOpen={false} />)
  expect(screen.queryByTestId('persist-notice-row')).toBeNull()

  say('Changes are not saved.')
  expect(screen.getByRole('region', { name: 'Persistence' })).toHaveTextContent(
    'Changes are not saved.',
  )

  // The open sidebar says it itself.
  rerender(<PersistNoticeRow isSidebarOpen />)
  expect(screen.queryByTestId('persist-notice-row')).toBeNull()

  rerender(<PersistNoticeRow isSidebarOpen={false} />)
  say(null)
  expect(screen.queryByTestId('persist-notice-row')).toBeNull()
})
