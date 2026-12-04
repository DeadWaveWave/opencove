import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, type renderHook } from '@testing-library/react'
import { Client } from '../../support/convergence/client'
import type { Adapter } from '../../support/convergence/server'
import { autosave } from '../../support/convergence/lifecycle'
import {
  externalBaseline,
  externalClose,
  installHotWriter,
} from '../../support/convergence/hotWriter'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import { getPendingPublication } from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { createTerminalDisplayReference } from '@contexts/settings/domain/terminalDisplayCalibration'

let client: Client | undefined
let hook: ReturnType<typeof renderHook> | undefined
afterEach(async () => {
  hook?.unmount()
  hook = undefined
  await client?.close()
  client = undefined
})
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const notice = () => useAppStore.getState().persistNotice
const terminalShown = (c: Client) =>
  c.state().workspaces[0].nodes.some(node => node.id === 'terminal')
function measurement(measuredAt: string, effectiveDpr: number) {
  return {
    fontSize: 13,
    fontFamily: null,
    lineHeight: 1,
    letterSpacing: 0,
    cols: 81,
    rows: 24,
    cssCellWidth: 7.5,
    cssCellHeight: 15,
    effectiveDpr,
    windowDevicePixelRatio: effectiveDpr,
    visualViewportScale: 1,
    runtime: 'browser' as const,
    measuredAt,
  }
}
const baselineOf = (dpr: number, at: string) =>
  createTerminalDisplayReference({ measurement: measurement(at, dpr), rendererKind: 'dom' })

describe.each(['web', 'remote'] as Adapter[])('conflict exhaustion on the %s adapter', adapter => {
  it('keeps pulling after three lost races: a passive client converges on an external close', async () => {
    const c = (client = new Client(false, adapter, 'committed'))
    const writer = installHotWriter(c)
    await act(async () => {
      hook = autosave(c)
    })
    await c.settle() // the first connect read fills the adapter's revision cache, as in the app

    writer.hot = 3
    await c.step('title') // B's only local edit; its save loses three races in a row
    await advance(200)
    expect(writer.conflicts).toBe(3)
    // A lost race is retried quietly: no banner yet, and never the I/O one.
    expect(notice()).toBeNull()

    // From here on B makes no edit at all. Another client closes the terminal.
    externalClose(c)
    expect(terminalShown(c)).toBe(true)
    await c.step('event')
    await advance(15_000)

    expect(terminalShown(c)).toBe(false)
    // B's own unsaved title was kept, rebased and finally saved; nothing is left pending.
    expect(c.state().workspaces[0].nodes.find(node => node.id === 'agent')?.title).toBe(
      c.server.model.value.title,
    )
    expect(getPendingPublication()).toBeNull()
    expect(notice()).toBeNull()
    await c.quiet()
  })

  it('tells the user about a lost race only once the backoff reaches its cap', async () => {
    const c = (client = new Client(false, adapter, 'committed'))
    const writer = installHotWriter(c)
    await act(async () => {
      hook = autosave(c)
    })
    await c.settle()
    writer.hot = 10_000 // a hot external writer that never lets B in
    await c.step('title')
    await advance(200)
    expect(notice()).toBeNull()
    // 250 ms, 500 ms, ... : the cap (5 s) is reached after the sixth failed publication.
    await advance(1_000)
    expect(notice()).toBeNull()
    await advance(30_000)
    expect(notice()?.message).toMatch(/workspace changed while saving/i)
    expect(notice()?.message).not.toMatch(/I\/O/i)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', atCap: true })
    // The race ends: the next retry succeeds and the banner clears.
    writer.hot = 0
    await advance(10_000)
    expect(notice()).toBeNull()
    expect(getPendingPublication()).toBeNull()
  })

  it('applies an external close that lands after the retries ran out, with no local edit after them', async () => {
    const c = (client = new Client(false, adapter, 'committed'))
    const writer = installHotWriter(c)
    await act(async () => {
      hook = autosave(c)
    })
    await c.settle() // the first connect read fills the adapter's revision cache, as in the app
    writer.hot = 3
    await c.step('title')
    await advance(200)
    expect(writer.conflicts).toBe(3)
    const pendingAfterExhaustion = getPendingPublication()
    expect(pendingAfterExhaustion).not.toBeNull()
    expect(pendingAfterExhaustion?.retry).toBeDefined()

    externalClose(c)
    await c.step('event')
    // The refresh is not gated on the failed save: the close is visible within one refresh cycle.
    await advance(1000)
    expect(terminalShown(c)).toBe(false)
  })

  it('keeps the first saved display baseline when a concurrent capture loses the race', async () => {
    const c = (client = new Client(false, adapter, 'committed'))
    const writer = installHotWriter(c)
    await act(async () => {
      hook = autosave(c)
    })
    await c.settle() // the first connect read fills the adapter's revision cache, as in the app
    const mine = baselineOf(1, '2026-04-30T00:00:02.000Z')
    const theirs = baselineOf(2, '2026-04-30T00:00:01.000Z')
    // A's baseline commits while B's capture is in flight; B's write loses every attempt.
    writer.hot = 3
    writer.externalCommit = () => externalBaseline(c, theirs)
    await act(async () => {
      useAppStore.getState().setAgentSettings(previous => ({
        ...previous,
        terminalDisplayReference: mine,
      }))
    })
    await advance(200)
    await c.step('event')
    await advance(15_000)

    expect(useAppStore.getState().agentSettings.terminalDisplayReference).toEqual(theirs)
    expect(c.server.template.settings.terminalDisplayReference).toEqual(theirs)
    expect(getPendingPublication()).toBeNull()
    expect(notice()).toBeNull()
  })
})
