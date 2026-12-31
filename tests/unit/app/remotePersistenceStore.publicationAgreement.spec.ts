// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRemotePersistenceStore } from '@app/main/controlSurface/remote/remotePersistenceStore'
import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'
import type { PersistedAppState } from '@contexts/workspace/presentation/renderer/types'
import {
  canAcceptCanonicalState,
  getPendingPublication,
  reconcileCanonicalPublication,
} from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { readPersistedStateWithMeta } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import {
  markPersistedStateAsSynced,
  writePersistedState,
} from '@contexts/workspace/presentation/renderer/utils/persistence/write'
import { withWorkerCompatibility } from '../../support/workerCompatibilityFetch'

/** One durable document behind a revision guard: all that a client sees of a Worker. */
function connectWorker(state: Record<string, unknown>) {
  const worker = { state, revision: 1, rivalWrites: 0 }
  const answer = (envelope: object, status = 200) => ({
    status,
    text: async () => JSON.stringify({ __opencoveControlEnvelope: true, ...envelope }),
  })
  vi.stubGlobal(
    'fetch',
    withWorkerCompatibility((async (_url: unknown, init: { body: string }) => {
      const { id, payload } = JSON.parse(init.body)
      if (id === 'sync.state') {
        return answer({ ok: true, value: { revision: worker.revision, state: worker.state } })
      }
      if (worker.rivalWrites > 0) {
        worker.rivalWrites -= 1
        worker.revision += 1
      }
      if (payload.baseRevision !== worker.revision) {
        return answer(
          {
            ok: false,
            error: {
              code: 'persistence.invalid_state',
              debugMessage: 'sync.writeState revision conflict',
            },
          },
          409,
        )
      }
      worker.state = payload.state
      worker.revision += 1
      return answer({ ok: true, value: { revision: worker.revision, corrected: false } })
    }) as unknown as typeof fetch),
  )
  const store = createRemotePersistenceStore(async () => ({
    hostname: '127.0.0.1',
    port: 4310,
    token: 'fixture',
  }))
  Object.assign(window, {
    opencoveApi: {
      persistence: {
        readAppState: async () => ({ ...(await store.readAppStateSnapshot!()), recovery: null }),
        writeAppState: (input: { state: unknown; baseRevision?: number | null }) =>
          store.writeAppState(input.state, input),
      },
    },
  })
  return worker
}

const node = {
  id: 'window',
  title: 'Window',
  kind: 'terminal',
  position: { x: 0, y: 0 },
  width: 400,
  height: 300,
}
const binding = {
  provider: 'claude-code',
  resumeSessionId: 'conversation-1',
  resumeSessionIdVerified: true,
}
const archivedAgent = {
  id: 'archive-1',
  archivedAt: '2026-12-01T10:00:00.000Z',
  git: null,
  space: { id: 'space-1', name: 'Review' },
  nodes: [{ kind: 'agent', id: 'agent-1', provider: 'claude-code', resumeSessionId: null }],
}
/** What releases, the CLI and the Worker leave out of a record, as reported in #986 and near it. */
const documents = {
  'a terminal conversation without a provider hint': { nodes: [{ ...node, agent: binding }] },
  'a website window that the Worker created': {
    nodes: [
      { ...node, kind: 'website', task: { url: 'https://example.com', sessionMode: 'shared' } },
    ],
  },
  'an archived agent without a verification flag': {
    nodes: [node],
    spaceArchiveRecords: [archivedAgent],
  },
}
const documentWith = (workspace: object, name = 'Project') => ({
  formatVersion: 1,
  activeWorkspaceId: 'project',
  settings: structuredClone(DEFAULT_AGENT_SETTINGS),
  workspaces: [{ id: 'project', name, path: '/work', ...structuredClone(workspace) }],
})

async function open(): Promise<PersistedAppState> {
  const { state, revision } = await readPersistedStateWithMeta()
  markPersistedStateAsSynced(state!, revision)
  return structuredClone(state!)
}

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it.each(Object.entries(documents))(
  'saves again after it lost the race to other clients, with %s',
  async (_name, workspace) => {
    const worker = connectWorker(documentWith(workspace))
    const local = await open()
    local.workspaces[0]!.nodes[0]!.position = { x: 500, y: 0 }

    worker.state = documentWith(workspace, 'Renamed by the CLI')
    worker.rivalWrites = 20
    expect(await writePersistedState(local)).toMatchObject({ ok: false })
    expect(getPendingPublication()).not.toBeNull()

    // The others are done. The client reads the document again, puts its edit on top and retries.
    worker.rivalWrites = 0
    const { state, revision } = await readPersistedStateWithMeta()
    const rebased = reconcileCanonicalPublication(state!, local)
    markPersistedStateAsSynced(state!, revision)
    expect(await writePersistedState(rebased)).toMatchObject({ ok: true })
    await open()

    expect(getPendingPublication()).toBeNull()
    expect(worker.state).toMatchObject({
      workspaces: [{ name: 'Renamed by the CLI', nodes: [{ position: { x: 500, y: 0 } }] }],
    })
  },
)

it('accepts its own save when it reads it back', async () => {
  const worker = connectWorker(documentWith({ nodes: [node] }))
  const local = await open()
  // The window learned its conversation before anything told it which agent runs there.
  Object.assign(local.workspaces[0]!.nodes[0]!, { agent: binding, terminalProviderHint: null })
  expect(await writePersistedState(local)).toMatchObject({ ok: true })

  const { state, revision } = await readPersistedStateWithMeta()
  expect(revision).toBe(worker.revision)
  expect(canAcceptCanonicalState(state!, revision)).toBe(true)
  expect(state!.workspaces[0]!.nodes[0]!.terminalAgentBinding).toEqual(binding)
})

it('accepts its own save of a setting that was cut at its limit behind a word', async () => {
  const worker = connectWorker(documentWith({ nodes: [node] }))
  const local = await open()
  // 79 characters, a space, and more: the limit of a title is 80.
  const title = `${'a'.repeat(79)} and the rest of the title`
  local.settings.quickPhrases = [{ id: 'phrase', title, content: 'Review', enabled: true }]
  expect(await writePersistedState(local)).toMatchObject({ ok: true })

  const { state, revision } = await readPersistedStateWithMeta()
  expect(revision).toBe(worker.revision)
  expect(canAcceptCanonicalState(state!, revision)).toBe(true)
  expect(state!.settings.quickPhrases[0]!.title).toBe('a'.repeat(79))
})
