import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, type renderHook } from '@testing-library/react'
import { Client } from '../../support/convergence/client'
import { autosave } from '../../support/convergence/lifecycle'
import { installHotWriter } from '../../support/convergence/hotWriter'
import { isPersistedStateWriteTimerArmedForTests } from '@contexts/workspace/presentation/renderer/utils/persistence/schedule'
import { stripPersistedAppViewState } from '@shared/sync/canonicalizePersistedAppState'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import {
  getPendingPublication,
  isPublicationBlocked,
} from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { requestCanonicalRefresh } from '@contexts/workspace/presentation/renderer/utils/persistence/canonicalRefresh'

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
const workspaceName = (c: Client) => c.state().workspaces[0].name
const agentTitle = (c: Client) => c.state().workspaces[0].nodes.find(n => n.id === 'agent')!.title
async function boot(adapter: 'web' | 'remote' = 'web') {
  const c = (client = new Client(false, adapter, 'committed'))
  const writer = installHotWriter(c)
  await act(async () => {
    hook = autosave(c)
  })
  await c.settle() // connect read: fills the revision cache, as in the app
  return { c, writer }
}

describe('a failed save does not stop the client from pulling', () => {
  it('keeps applying remote revisions while its own edit and the banner stay, then saves once after the backoff', async () => {
    const { c, writer } = await boot()
    writer.failures = 100 // the store is unavailable
    await c.step('title')
    await advance(200)
    expect(writer.calls).toBe(1)
    expect(notice()?.message).toMatch(/I\/O/i)
    const failedTitle = agentTitle(c)

    // Other windows keep committing; every revision is learned and applied.
    for (let i = 0; i < 3; i++) {
      c.server.model.thirdParty()
      c.server.notifyCommit()
      await c.step('event')
      await advance(300)
      expect(workspaceName(c)).toBe(c.server.model.value.name)
    }
    // The unsaved edit stays visible and the banner stays; no tight retry loop ran meanwhile.
    expect(agentTitle(c)).toBe(failedTitle)
    expect(notice()?.message).toMatch(/I\/O/i)
    // 4 s elapsed: only backoff-spaced retries (1 s, 2 s, ...) ran, never one per refresh.
    expect(writer.calls).toBe(3)

    // The store recovers: the held edit is published once after the backoff and the banner clears.
    writer.failures = 0
    const attemptsBefore = writer.calls
    await advance(40_000)
    expect(writer.calls).toBe(attemptsBefore + 1)
    expect(c.server.model.value.title).toBe(failedTitle)
    expect(notice()).toBeNull()
    expect(getPendingPublication()).toBeNull()
    await c.quiet()
  })

  it('stalls on a validation failure: no timer, banner stays, remote revisions still apply', async () => {
    const { c, writer } = await boot()
    writer.failures = 100
    writer.failWith = {
      ok: false,
      reason: 'io',
      outcome: 'rejected',
      error: {
        code: 'persistence.invalid_state',
        debugMessage: 'Workspace state payload is invalid.',
      },
    }
    await c.step('title')
    await advance(200)
    await advance(5_000)
    // One attempt plus exactly one retry after a rebase; then the publication stalls.
    expect(writer.calls).toBe(2)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'stalled' })
    const attemptsWhenStalled = writer.calls
    expect(notice()?.tone).toBe('error')
    // Nothing changes: no timer runs and no further attempt is made, however long we wait.
    await advance(60_000)
    expect(writer.calls).toBe(attemptsWhenStalled)
    expect(vi.getTimerCount()).toBe(0)

    // Pulling continues. A rebase that changes the candidate earns exactly one more attempt.
    c.server.model.thirdParty()
    c.server.notifyCommit()
    requestCanonicalRefresh({ reason: 'merged', minimumRevision: c.server.model.revision })
    // Step in small slices: the refresh applies the commit, the changed candidate is attempted
    // once, and the refresh that failure requests must not schedule another write (stall guard).
    for (let i = 0; i < 40 && writer.calls === attemptsWhenStalled; i++) {
      await advance(10)
    }
    expect(writer.calls).toBe(attemptsWhenStalled + 1)
    await advance(50)
    expect(workspaceName(c)).toBe(c.server.model.value.name)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'stalled' })
    expect(isPersistedStateWriteTimerArmedForTests()).toBe(false)
    await advance(60_000)
    expect(writer.calls).toBe(attemptsWhenStalled + 1)
    expect(notice()?.tone).toBe('error')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('I2: an unsaved delta without a write in flight always has a non-blocked pending', () => {
  it('reconciles a refresh through that pending instead of applying the canonical state', async () => {
    const { c, writer } = await boot()
    writer.failures = 1
    await c.step('title')
    await advance(200)
    expect(writer.calls).toBe(1)

    const pending = getPendingPublication()
    expect(pending).not.toBeNull()
    expect(isPublicationBlocked(pending)).toBe(false)
    expect(pending?.retry).toMatchObject({ status: 'backoff', cause: 'io' })
    const failedTitle = agentTitle(c)
    c.server.model.thirdParty()
    c.server.notifyCommit()
    await c.step('event')
    await advance(300)
    // Reconciled through the pending: the remote rename applies and the local edit survives.
    expect(workspaceName(c)).toBe(c.server.model.value.name)
    expect(agentTitle(c)).toBe(failedTitle)
  })
})

describe('no failure leaves an unsaved edit without a pending', () => {
  it('keeps the local edit when a demand-less SSE refresh follows a payload_too_large failure', async () => {
    const { c, writer } = await boot()
    writer.failures = 100
    writer.failWith = {
      ok: false,
      reason: 'payload_too_large',
      outcome: 'notSubmitted',
      error: { code: 'persistence.payload_too_large' },
    }
    await c.step('title')
    await advance(200)
    expect(writer.calls).toBeGreaterThan(0)
    expect(getPendingPublication()).not.toBeNull()
    const failedTitle = agentTitle(c)

    // An SSE delivery (no refresh demand) brings another window's commit.
    await c.step('connect-delivery')
    c.server.model.thirdParty()
    c.server.notifyCommit()
    await advance(500)
    expect(workspaceName(c)).toBe(c.server.model.value.name)
    expect(agentTitle(c)).toBe(failedTitle)
  })
})

describe('a retry settled without a write clears its banner', () => {
  it('clears the failure notice when a remote commit already contains the unsaved change', async () => {
    const { c, writer } = await boot()
    writer.failures = 100
    await c.step('title')
    await advance(200)
    expect(notice()?.message).toMatch(/I\/O/i)
    const callsAfterFailure = writer.calls
    const failedTitle = agentTitle(c)

    // Another window saved the very same title.
    Object.assign(c.server.template, structuredClone(stripPersistedAppViewState(c.state())))
    const model = c.server.model
    model.value.title = failedTitle
    model.history.set(++model.revision, { ...model.value })
    model.verificationHistory.set(model.revision, model.verified)
    c.server.notifyCommit()
    requestCanonicalRefresh({ reason: 'merged', minimumRevision: model.revision })
    // The refresh settles the retry; the banner must clear on that signal itself, not on some
    // later write (a debounced no-op write would clear it only after 120 ms).
    for (let step = 0; step < 10 && getPendingPublication(); step++) {
      await advance(5)
    }
    expect(getPendingPublication()).toBeNull()
    expect(notice()).toBeNull()
    await advance(60_000)
    expect(notice()).toBeNull()
    expect(writer.calls).toBe(callsAfterFailure)
  })
})
