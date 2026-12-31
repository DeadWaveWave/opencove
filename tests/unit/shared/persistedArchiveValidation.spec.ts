import { describe, expect, it } from 'vitest'
import { buildWorkerSpaceArchiveRecord } from '../../../src/contexts/workspace/application/nodeControl/spaceArchiveRecord'
import type { NodeControlNode } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { PersistedWorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { toRuntimeNodes } from '../../../src/contexts/workspace/presentation/renderer/utils/nodeTransform'
import { buildSpaceArchiveRecord } from '../../../src/contexts/workspace/presentation/renderer/utils/spaceArchiveRecords'
import { ensurePersistedWorkspace } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/ensure'
import {
  PERSISTED_WORKSPACE_NODE_KINDS,
  type PersistedWorkspaceNodeKind,
} from '../../../src/shared/contracts/persistedAppState'
import { isPersistedSpaceArchiveRecord } from '../../../src/shared/sync/persistedArchiveValidation'
import { normalizePersistedAppState } from '../../../src/shared/sync/persistedAppStateStorage'

const PAYLOADS: Record<PersistedWorkspaceNodeKind, Record<string, unknown>> = {
  terminal: {},
  agent: { agent: { provider: 'codex', prompt: 'Review', executionDirectory: '/repo' } },
  task: { task: { requirement: 'Review the change' } },
  note: { task: { text: 'Scope' } },
  role: { task: { roleId: 'reviewer', roleName: 'Reviewer' } },
  image: { task: { assetId: '6f1c1f5e-0b1f-4a52-9d53-0c7f0b9a4c11', mimeType: 'image/png' } },
  document: { task: { uri: 'file:///repo/README.md' } },
  folder: {
    task: { uri: 'file:///repo', rootUri: 'file:///repo', viewMode: 'list' },
  },
  website: { task: { url: 'https://example.com' } },
  plugin: { task: { pluginId: 'board', schemaVersion: 2, repoPath: '/repo', mountId: null } },
}

function document(kind: PersistedWorkspaceNodeKind) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'p',
    settings: {},
    workspaces: [
      {
        id: 'p',
        name: 'Project',
        path: '/repo',
        spaces: [{ id: 'space', name: 'Review', directoryPath: '/repo', nodeIds: ['window'] }],
        nodes: [
          {
            id: 'window',
            kind,
            title: 'Window',
            position: { x: 0, y: 0 },
            width: 300,
            height: 200,
            ...PAYLOADS[kind],
          },
        ],
      },
    ],
  }
}

function workerRecord(kind: PersistedWorkspaceNodeKind) {
  const workspace = normalizePersistedAppState(document(kind))!.workspaces[0]!
  return buildWorkerSpaceArchiveRecord({
    spaces: workspace.spaces,
    nodes: workspace.nodes as NodeControlNode[],
    git: null,
    archivedAt: '2026-12-01T10:00:00.000Z',
    recordId: 'archive',
  })
}

function rendererRecord(kind: PersistedWorkspaceNodeKind) {
  const workspace = ensurePersistedWorkspace(
    document(kind).workspaces[0],
  ) as PersistedWorkspaceState
  return buildSpaceArchiveRecord({
    space: workspace.spaces[0]!,
    nodes: toRuntimeNodes(workspace),
    archivedAt: '2026-12-01T10:00:00.000Z',
    recordId: 'archive',
  })
}

describe('persisted archive validation', () => {
  // A record its own writer produced must read back: one refused record makes the whole document
  // unreadable for every client of the Worker.
  it.each(PERSISTED_WORKSPACE_NODE_KINDS)(
    'accepts what both archive writers save for a %s window',
    kind => {
      expect(isPersistedSpaceArchiveRecord(workerRecord(kind))).toBe(true)
      expect(isPersistedSpaceArchiveRecord(rendererRecord(kind))).toBe(true)
    },
  )

  it('saves a plugin window with its identity, so the record above is not vacuous', () => {
    expect(workerRecord('plugin').nodes).toEqual([
      expect.objectContaining({ kind: 'plugin', pluginId: 'board', schemaVersion: 2 }),
    ])
    expect(rendererRecord('plugin').nodes).toEqual(workerRecord('plugin').nodes)
  })

  it.each([
    ['pluginId', undefined],
    ['pluginId', ' '],
    ['schemaVersion', '2'],
    ['repoPath', 42],
    ['mountId', 42],
  ])('rejects a plugin snapshot with a malformed %s: %j', (field, value) => {
    const record = workerRecord('plugin')
    Object.assign(record.nodes[0]!, { [field]: value })
    expect(isPersistedSpaceArchiveRecord(record)).toBe(false)
  })

  it('rejects a snapshot of a kind it does not know', () => {
    const record = workerRecord('plugin')
    Object.assign(record.nodes[0]!, { kind: 'hologram' })
    expect(isPersistedSpaceArchiveRecord(record)).toBe(false)
  })
})
