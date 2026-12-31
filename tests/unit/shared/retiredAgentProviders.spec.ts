import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AGENT_SETTINGS,
  normalizeAgentSettings,
} from '@contexts/settings/domain/agentSettings'
import { parsePersistedStateValue } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import { normalizePersistedAppStateForMerge } from '@shared/sync/normalizePersistedAppStateForMerge'
import { retireRemovedAgent } from '@shared/sync/retiredAgentProviders'
import { sqliteWireState } from '../../support/convergence/sqliteWire'
import {
  documentOfRemovedAgent,
  placesOfRemovedAgent,
  PLACES_AFTER_READING,
} from '../../support/retiredAgentFixture'

/** Where the document still names the removed agent. */
function placesNaming(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object') {
    return value === 'gemini' ? [path] : []
  }
  return Object.entries(value)
    .flatMap(([key, item]) => placesNaming(item, path === '' ? key : `${path}.${key}`))
    .sort()
}

const HISTORY = [
  'workspaces.0.nodes.2.task.agentSessions.0.provider',
  'workspaces.0.nodes.3.task.runHistory.0.provider',
  'workspaces.0.spaceArchiveRecords.0.nodes.0.provider',
]

/** Every reader a stored document has; the first one is the Worker, the others are its clients. */
const READERS: Array<[string, (document: unknown) => unknown]> = [
  ['the Worker', document => sqliteWireState(document).workspaces],
  ['a client, before it merges', document => forMerge(document).workspaces],
  ['the canvas', document => parsePersistedStateValue(document).state!.workspaces],
]
const forMerge = (document: unknown) =>
  normalizePersistedAppStateForMerge(document, normalizeAgentSettings)!

describe('a document that names a removed agent', () => {
  it('names it in every place an agent can stand', () => {
    expect(placesNaming(documentOfRemovedAgent())).toHaveLength(HISTORY.length + 7)
  })

  it.each(READERS)('keeps the name only in the history when %s reads it', (_name, read) => {
    const workspaces = read(documentOfRemovedAgent())
    expect(placesNaming({ workspaces })).toEqual(HISTORY)
    expect(placesOfRemovedAgent({ workspaces, settings: {} })).toMatchObject(PLACES_AFTER_READING)
  })

  it('leaves the settings with the default agent of OpenCove, not with the next one in the order', () => {
    const { settings } = forMerge(documentOfRemovedAgent())
    expect(placesNaming(settings)).toEqual([])
    expect(settings.defaultProvider).toBe(DEFAULT_AGENT_SETTINGS.defaultProvider)
    expect(settings.agentProviderOrder.slice(0, 2)).toEqual(['codex', 'claude-code'])
  })

  it('has one content for all of its readers', () => {
    const merged = forMerge(documentOfRemovedAgent())
    expect(forMerge(sqliteWireState(documentOfRemovedAgent()))).toEqual(merged)
    expect(forMerge(parsePersistedStateValue(documentOfRemovedAgent()).state)).toEqual(merged)
  })

  it.each(READERS)('%s keeps the data of a plugin, whatever its fields are called', (_, read) => {
    const document = documentOfRemovedAgent()
    const [workspace] = document.workspaces
    const task = { pluginId: 'notes', schemaVersion: 1, selectedProvider: 'gemini' }
    const plugin = { ...workspace.nodes[3], id: 'plugin', kind: 'plugin', task }
    const [{ nodes }] = read({ ...document, workspaces: [{ ...workspace, nodes: [plugin] }] }) as [
      { nodes: unknown[] },
    ]
    expect(nodes).toMatchObject([{ kind: 'plugin', task }])
  })

  it('also forgets the conversation a canvas window kept for a terminal', () => {
    expect(
      retireRemovedAgent({ kind: 'terminal', terminalAgentBinding: { provider: 'gemini' } }),
    ).toEqual({ kind: 'terminal', terminalAgentBinding: null })
  })
})
