import React from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSpacePathOpeners } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/useSpacePathOpeners'

const menu = { spaceId: 'space-1', x: 1, y: 2 }

function installList(openers: unknown[] = []) {
  const listPathOpeners = vi.fn(async () => ({ openers }))
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { workspace: { listPathOpeners } },
  })
  return listPathOpeners
}

describe('useSpacePathOpeners and custom open targets', () => {
  afterEach(() => {
    delete (window as { opencoveApi?: unknown }).opencoveApi
    vi.restoreAllMocks()
  })

  it('asks for the folder of the Space so that custom targets can be filtered for it', async () => {
    const listPathOpeners = installList([
      { id: 'finder', label: 'Finder' },
      { id: 'custom:a', label: 'Alpha', kind: 'custom' },
    ])

    const { result } = renderHook(() =>
      useSpacePathOpeners(menu, { path: '/work/app', projectRoot: '/work', mountId: null }),
    )

    await waitFor(() => expect(result.current).toHaveLength(2))
    expect(listPathOpeners).toHaveBeenCalledWith({
      path: '/work/app',
      projectRoot: '/work',
      mountId: null,
    })
  })

  it('sends the mount of the Space, so that Main can tell whether it is on this computer', async () => {
    const listPathOpeners = installList()

    renderHook(() =>
      useSpacePathOpeners(menu, { path: '/work/app', projectRoot: '/work', mountId: 'mount-1' }),
    )

    await waitFor(() => expect(listPathOpeners).toHaveBeenCalledTimes(1))
    expect(listPathOpeners).toHaveBeenCalledWith({
      path: '/work/app',
      projectRoot: '/work',
      mountId: 'mount-1',
    })
  })

  it('asks for the detected apps only when the menu has no Space to ask about', async () => {
    const listPathOpeners = installList([{ id: 'finder', label: 'Finder' }])

    renderHook(() => useSpacePathOpeners(menu, null))

    await waitFor(() => expect(listPathOpeners).toHaveBeenCalledTimes(1))
    expect(listPathOpeners).toHaveBeenCalledWith()
  })

  it('asks again when the folder changes while the menu stays open', async () => {
    const listPathOpeners = installList()
    const { rerender } = renderHook(
      ({ path }: { path: string }) =>
        useSpacePathOpeners(menu, { path, projectRoot: '/work', mountId: null }),
      { initialProps: { path: '/work/a' } },
    )
    await waitFor(() => expect(listPathOpeners).toHaveBeenCalledTimes(1))

    await act(async () => {
      rerender({ path: '/work/b' })
    })

    await waitFor(() => expect(listPathOpeners).toHaveBeenCalledTimes(2))
    expect(listPathOpeners).toHaveBeenLastCalledWith({
      path: '/work/b',
      projectRoot: '/work',
      mountId: null,
    })
  })
})
