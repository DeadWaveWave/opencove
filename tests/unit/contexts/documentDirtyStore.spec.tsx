import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  useDocumentDirty,
  useDocumentDirtyStore,
  usePublishDocumentDirty,
} from '@contexts/workspace/presentation/renderer/store/useDocumentDirtyStore'

afterEach(() => useDocumentDirtyStore.setState({ dirtyNodeIds: {} }))

describe('document dirty signal', () => {
  it('notifies only when a node flips, not on every edit', () => {
    let notifications = 0
    const unsubscribe = useDocumentDirtyStore.subscribe(() => {
      notifications += 1
    })
    const { setDirty } = useDocumentDirtyStore.getState()
    setDirty('doc', true)
    setDirty('doc', true)
    setDirty('doc', true)
    setDirty('doc', false)
    setDirty('doc', false)
    unsubscribe()
    expect(notifications).toBe(2)
    expect(useDocumentDirtyStore.getState().dirtyNodeIds).toEqual({})
  })

  it('keeps a reader still while the draft changes, and clears the flag when the window goes', () => {
    let readerRenders = 0
    const reader = renderHook(() => {
      readerRenders += 1
      return useDocumentDirty('doc')
    })
    const publisher = renderHook(({ content }) => usePublishDocumentDirty('doc', content !== ''), {
      initialProps: { content: '' },
    })
    expect(reader.result.current).toBe(false)
    const rendersBeforeTyping = readerRenders

    for (const content of ['a', 'ab', 'abc', 'abcd']) {
      act(() => publisher.rerender({ content }))
    }
    expect(reader.result.current).toBe(true)
    // One render for the flip; the three later keystrokes leave the reader alone.
    expect(readerRenders).toBe(rendersBeforeTyping + 1)

    act(() => publisher.unmount())
    expect(reader.result.current).toBe(false)
    expect(useDocumentDirtyStore.getState().dirtyNodeIds).toEqual({})
  })

  it('moves the flag with the node id instead of leaving the old id dirty', () => {
    const publisher = renderHook(({ id }) => usePublishDocumentDirty(id, true), {
      initialProps: { id: 'old' },
    })
    act(() => publisher.rerender({ id: 'new' }))
    expect(useDocumentDirtyStore.getState().dirtyNodeIds).toEqual({ new: true })
    publisher.unmount()
  })
})
