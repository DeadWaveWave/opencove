// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { OPERATION_CLASSES } from '../../../src/app/main/controlSurface/http/operationClasses'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { SyncEventPayload, WebsiteLiveViewResult } from '../../../src/shared/contracts/dto'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const ctx: ControlSurfaceContext = { now: () => new Date('2026-04-25T00:00:00.000Z') }

function node(id: string, kind: 'website' | 'note', task: Record<string, unknown>) {
  return {
    id,
    title: id === 'website-1' ? 'Preview' : 'Review',
    kind,
    position: { x: 0, y: 0 },
    width: 640,
    height: 480,
    sessionId: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task,
  }
}

/**
 * How each connected window answers: claims on receipt and reports (live), holds no page (none),
 * never answers (silent), fails (fail), claims but never reports (slow), answers in one ack as
 * an older window does (legacy), or repeats that one ack (repeat).
 */
type WindowKind = 'live' | 'none' | 'silent' | 'fail' | 'slow' | 'legacy' | 'repeat'

/** Windows long enough that no answer races them; a test that needs silence passes short ones. */
const PATIENT = { answerMs: 60_000, outcomeMs: 60_000 }
const BRIEF = { answerMs: 20, outcomeMs: 20 }

async function createHarness(
  windows: WindowKind[],
  windowTimes: { answerMs: number; outcomeMs: number } = PATIENT,
) {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState('/repo', 'project-1', 'space-1')
  Object.assign(state.workspaces[0]!, {
    nodes: [
      node('website-1', 'website', {
        url: 'http://127.0.0.1:4000/a',
        pinned: false,
        sessionMode: 'shared',
        profileId: null,
      }),
      node('note-1', 'note', { text: 'Review' }),
    ],
  })
  expect((await store.writeAppState(state)).ok).toBe(true)
  const published: SyncEventPayload[] = []
  const controlSurface = createControlSurface()
  const ack = async (payload: Record<string, unknown>) => {
    const result = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'website.liveView.ack',
      payload,
    })
    return (result.ok ? result.value : {}) as { recorded?: boolean; claimId?: string }
  }
  const answer = async (kind: WindowKind, requestId: string, clientId: string) => {
    if (kind === 'none') {
      await ack({ requestId, clientId, applied: false })
    } else if (kind === 'legacy' || kind === 'repeat') {
      for (let i = 0; i < (kind === 'repeat' ? 3 : 1); i += 1) {
        // eslint-disable-next-line no-await-in-loop -- a window repeating its answer, in order
        await ack({ requestId, clientId, applied: true })
      }
    } else if (kind !== 'silent') {
      const claim = await ack({ requestId, clientId, applied: true, phase: 'received' })
      if (kind !== 'slow' && claim.claimId) {
        await ack({
          requestId,
          clientId,
          applied: true,
          phase: 'acted',
          claimId: claim.claimId,
          ...(kind === 'fail' ? { error: 'The page is gone.' } : {}),
        })
      }
    }
  }
  registerNodeControlHandlers(controlSurface, {
    topology: {} as WorkerTopologyStore,
    getPersistenceStore: async () => store,
    websiteLiveViewWindows: windowTimes,
    publishSyncEvent: payload => {
      published.push(payload)
      if (payload.type === 'website.liveView') {
        windows.forEach((kind, index) => {
          queueMicrotask(() => void answer(kind, payload.requestId, `window-${index}`))
        })
      }
      return windows.length
    },
  })
  const invoke = async (id: string, payload: unknown) => {
    const result = await controlSurface.invoke(ctx, { kind: 'command', id, payload })
    return result.ok
      ? { value: result.value as WebsiteLiveViewResult }
      : { error: result.error as { code: string; debugMessage?: string; details?: unknown } }
  }
  const documentUrl = async () => {
    const saved = (await store.readAppState()) as ReturnType<typeof createMinimalState>
    const website = saved.workspaces[0]!.nodes.find(
      item => (item as { id: string }).id === 'website-1',
    ) as unknown as { task: { url: string } }
    return website.task.url
  }
  return { store, published, invoke, documentUrl }
}

describe('website live view operations', () => {
  it('declares two interact commands and an internal acknowledgement', () => {
    expect(OPERATION_CLASSES['website.liveView.ack']).toBe('internal')
    expect(getControlSurfaceOperation('website.navigate')).toMatchObject({
      kind: 'command',
      contract: 'schema',
    })
    expect(getControlSurfaceOperation('website.control')).toMatchObject({
      kind: 'command',
      contract: 'schema',
    })
    expect(OPERATION_CLASSES['website.navigate']).toBe('canvas')
    expect(OPERATION_CLASSES['website.control']).toBe('runtime')
    expect(sessionGrantRule('website.navigate')).toEqual({ access: 'allow' })
    expect(sessionGrantRule('website.control')).toEqual({ access: 'allow' })
  })

  it('writes the document URL first, then publishes the intent to connected clients', async () => {
    const harness = await createHarness(['live', 'live', 'none'])
    const before = await harness.store.readAppStateRevision()
    const result = await harness.invoke('website.navigate', {
      nodeId: 'website-1',
      url: 'http://127.0.0.1:4000/b',
    })

    expect(result.value).toEqual({
      changed: true,
      revision: before + 1,
      node: { id: 'website-1', title: 'Preview', url: 'http://127.0.0.1:4000/b' },
      applied: 2,
      warnings: [],
    })
    expect(await harness.documentUrl()).toBe('http://127.0.0.1:4000/b')
    expect(harness.published).toEqual([
      {
        type: 'website.liveView',
        requestId: expect.any(String),
        revision: before + 1,
        nodeId: 'website-1',
        action: 'navigate',
        url: 'http://127.0.0.1:4000/b',
        createdAt: '2026-04-25T00:00:00.000Z',
      },
    ])
  })

  it('reports an unchanged document and still asks live pages to show the address', async () => {
    const harness = await createHarness(['live'])
    const before = await harness.store.readAppStateRevision()
    const result = await harness.invoke('website.navigate', {
      nodeId: 'website-1',
      url: 'http://127.0.0.1:4000/a',
    })
    expect(result.value).toMatchObject({ changed: false, revision: before, applied: 1 })
    expect(await harness.store.readAppStateRevision()).toBe(before)
    expect(harness.published).toHaveLength(1)
  })

  it.each([[[] as WindowKind[]], [['none', 'silent'] as WindowKind[]]])(
    'navigates with no live page (windows %j): the address loads when the node is next shown',
    async windows => {
      const harness = await createHarness(windows, BRIEF)
      const result = await harness.invoke('website.navigate', {
        nodeId: 'website-1',
        url: 'example.com/docs',
      })
      expect(result.value).toEqual({
        changed: true,
        revision: expect.any(Number),
        node: { id: 'website-1', title: 'Preview', url: 'https://example.com/docs' },
        applied: 0,
        warnings: ['no_live_view'],
        notes: [
          'No OpenCove window shows this page now; the saved address loads when the node is next shown in an OpenCove window.',
        ],
      })
      expect(await harness.documentUrl()).toBe('https://example.com/docs')
    },
  )

  it('publishes reload, back, forward and stop without writing the document', async () => {
    const harness = await createHarness(['live', 'none'])
    const before = await harness.store.readAppStateRevision()
    for (const action of ['reload', 'back', 'forward', 'stop'] as const) {
      // eslint-disable-next-line no-await-in-loop -- each action is asserted in order
      const result = await harness.invoke('website.control', { nodeId: 'website-1', action })
      expect(result.value).toEqual({
        changed: false,
        revision: before,
        node: { id: 'website-1', title: 'Preview', url: 'http://127.0.0.1:4000/a' },
        applied: 1,
        warnings: [],
      })
    }
    expect(harness.published.map(event => 'action' in event && event.action)).toEqual([
      'reload',
      'back',
      'forward',
      'stop',
    ])
    expect(await harness.store.readAppStateRevision()).toBe(before)
  })

  it.each([
    [[] as WindowKind[], false],
    [['none'] as WindowKind[], true],
    [['silent'] as WindowKind[], true],
  ])(
    'refuses reload when no window shows the page (windows %j); next focuses it when a window is connected: %s',
    async (windows, focusable) => {
      const harness = await createHarness(windows, BRIEF)
      const result = await harness.invoke('website.control', {
        nodeId: 'website-1',
        action: 'reload',
      })
      expect(result.error).toMatchObject({
        code: 'website.no_live_view',
        details: { reason: 'no_live_view' },
      })
      expect(result.error?.debugMessage).toBe(
        'No OpenCove window is showing website node "website-1", so there is no page to reload. Nothing was changed. It loads fresh the next time it is shown.',
      )
      if (focusable) {
        expect(result.error?.details).toMatchObject({
          next: ['opencove canvas focus node --node website-1'],
        })
      } else {
        expect(result.error?.details).not.toHaveProperty('next')
      }
    },
  )

  it('never says nothing changed when a window took the request but reported late', async () => {
    const harness = await createHarness(['slow'], { answerMs: 60_000, outcomeMs: 20 })
    const reload = await harness.invoke('website.control', {
      nodeId: 'website-1',
      action: 'reload',
    })
    expect(reload.value).toEqual({
      changed: false,
      revision: expect.any(Number),
      node: { id: 'website-1', title: 'Preview', url: 'http://127.0.0.1:4000/a' },
      applied: 0,
      warnings: ['live_view_outcome_unknown'],
      notes: [
        'An OpenCove window showing this page took the request but did not report in time; the page may already have acted.',
      ],
    })
    const navigate = await harness.invoke('website.navigate', {
      nodeId: 'website-1',
      url: 'http://127.0.0.1:4000/b',
    })
    expect(navigate.value).toMatchObject({ applied: 0, warnings: ['live_view_outcome_unknown'] })
    expect(navigate.value?.warnings).not.toContain('no_live_view')
  })

  it('counts each answering window once, however often it repeats its answer', async () => {
    const harness = await createHarness(['repeat', 'legacy', 'live'])
    const result = await harness.invoke('website.control', { nodeId: 'website-1', action: 'stop' })
    expect(result.value).toMatchObject({ applied: 3, warnings: [] })
    const once = await createHarness(['repeat'])
    expect(
      (await once.invoke('website.control', { nodeId: 'website-1', action: 'stop' })).value,
    ).toMatchObject({ applied: 1 })
  })

  it('reports a window that could not act on its live page', async () => {
    const harness = await createHarness(['fail'])
    const result = await harness.invoke('website.control', { nodeId: 'website-1', action: 'back' })
    expect(result.error).toMatchObject({
      code: 'website.no_live_view',
      details: { reason: 'live_view_failed' },
    })
    expect(result.error?.debugMessage).toContain('The page is gone.')
    const mixed = await createHarness(['fail', 'live'])
    expect(
      (await mixed.invoke('website.control', { nodeId: 'website-1', action: 'stop' })).value,
    ).toMatchObject({ applied: 1, warnings: ['live_view_failed'] })
  })

  it('refuses a node that is not a website and an invalid URL, writing nothing', async () => {
    const harness = await createHarness(['live'])
    const before = await harness.store.readAppStateRevision()
    const notWebsite = await harness.invoke('website.navigate', {
      nodeId: 'note-1',
      url: 'http://127.0.0.1:4000/b',
    })
    expect(notWebsite.error).toMatchObject({ code: 'node.unsupported_operation' })
    const missing = await harness.invoke('website.control', { nodeId: 'nope', action: 'reload' })
    expect(missing.error).toMatchObject({ code: 'node.not_found' })
    const invalid = await harness.invoke('website.navigate', {
      nodeId: 'website-1',
      url: 'ftp://127.0.0.1/file',
    })
    expect(invalid.error).toMatchObject({ code: 'common.invalid_input' })
    const noUrl = await harness.invoke('website.navigate', { nodeId: 'website-1' })
    expect(noUrl.error).toMatchObject({ code: 'common.invalid_input' })
    expect(harness.published).toEqual([])
    expect(await harness.store.readAppStateRevision()).toBe(before)
  })
})
