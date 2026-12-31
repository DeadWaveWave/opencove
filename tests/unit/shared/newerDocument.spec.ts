import { describe, expect, it } from 'vitest'
import { newerDocumentError } from '@shared/sync/newerDocument'
import { isPersistedAppState } from '@shared/sync/persistedAppStateValidation'
import { isRecord } from '@shared/sync/persistedStateValidationPrimitives'

const node = (id: string, fields: Record<string, unknown>) => ({
  id,
  title: id,
  position: { x: 0, y: 0 },
  width: 100,
  height: 100,
  ...fields,
})

/** One document that names an agent in every place where the validation looks at one. */
function documentWithEveryAgentReference() {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'workspace',
    settings: { language: 'zh-CN' },
    workspaces: [
      {
        id: 'workspace',
        name: 'Workspace',
        path: '/repo',
        nodes: [
          node('agent', {
            kind: 'agent',
            agent: { provider: 'codex', executionDirectory: '/repo' },
          }),
          node('terminal', {
            kind: 'terminal',
            agent: { provider: 'codex' },
            terminalProviderHint: 'codex',
            terminalAgentBinding: { provider: 'codex' },
          }),
          node('task', {
            kind: 'task',
            task: {
              requirement: '',
              agentSessions: [
                {
                  id: 'session',
                  provider: 'codex',
                  prompt: '',
                  boundDirectory: '/repo',
                  createdAt: '',
                  lastRunAt: '',
                },
              ],
            },
          }),
          node('role', {
            kind: 'role',
            task: {
              roleId: 'role',
              roleName: 'Role',
              selectedProvider: 'codex',
              runHistory: [{ id: 'run', provider: 'codex', createdAt: '' }],
            },
          }),
        ],
        spaceArchiveRecords: [
          {
            id: 'archive',
            archivedAt: '2026-01-01T00:00:00.000Z',
            space: { id: 'space', name: 'Space' },
            nodes: [{ id: 'archived', kind: 'agent', provider: 'codex' }],
          },
        ],
      },
    ],
  }
}

type Document = ReturnType<typeof documentWithEveryAgentReference>
type Path = Array<string | number>

function pathsWhere(value: unknown, matches: (key: string, value: unknown) => boolean): Path[] {
  if (value === null || typeof value !== 'object') {
    return []
  }
  return Object.entries(value).flatMap(([key, item]) =>
    matches(key, item) ? [[key]] : pathsWhere(item, matches).map(path => [key, ...path]),
  )
}

function withValueAt(path: Path, value: unknown): Document {
  const document = documentWithEveryAgentReference()
  const parent = path
    .slice(0, -1)
    .reduce<unknown>((item, key) => (item as Record<string, unknown>)[key], document)
  ;(parent as Record<string, unknown>)[path.at(-1)!] = value
  return document
}

const agentPaths = pathsWhere(documentWithEveryAgentReference(), (_key, value) => value === 'codex')
const kindPaths = pathsWhere(documentWithEveryAgentReference(), key => key === 'kind')
const label = (path: Path): [string, Path] => [path.join('.'), path]

describe('newerDocumentError', () => {
  it('has a valid document to start from', () => {
    expect(isPersistedAppState(documentWithEveryAgentReference(), isRecord)).toBe(true)
    expect(agentPaths).toHaveLength(8)
    expect(kindPaths).toHaveLength(5)
  })

  it.each(agentPaths.map(label))('names the agent the validation refuses at %s', (_name, path) => {
    const document = withValueAt(path, 'future-agent')
    expect(isPersistedAppState(document, isRecord)).toBe(false)
    expect(newerDocumentError(document)?.toDescriptor()).toEqual({
      code: 'persistence.saved_by_newer_version',
      params: { part: 'agent', name: 'future-agent', language: 'zh-CN' },
    })
  })

  it.each(agentPaths.map(label))(
    'accepts an agent that earlier versions had at %s',
    (_name, path) => {
      const document = withValueAt(path, 'gemini')
      expect(isPersistedAppState(document, isRecord)).toBe(true)
      expect(newerDocumentError(document)).toBeNull()
    },
  )

  it.each(kindPaths.map(label))(
    'names the window type the validation refuses at %s',
    (_name, path) => {
      const document = withValueAt(path, 'whiteboard')
      expect(isPersistedAppState(document, isRecord)).toBe(false)
      expect(newerDocumentError(document)?.params).toEqual({
        part: 'windowType',
        name: 'whiteboard',
        language: 'zh-CN',
      })
    },
  )

  it('names a window type that only live windows have, not archived ones', () => {
    const [archived] = kindPaths.filter(path => path.includes('spaceArchiveRecords'))
    const document = withValueAt(archived, 'website')
    expect(isPersistedAppState(document, isRecord)).toBe(false)
    expect(newerDocumentError(document)?.params).toMatchObject({ name: 'website' })
  })

  it.each([
    ['a value that is no name', agentPaths[0], 'see <https://example.com>'],
    ['a value of another type', agentPaths[0], 7],
    ['a missing value', kindPaths[0], undefined],
  ])('does not call %s newer', (_name, path, value) => {
    const document = withValueAt(path, value)
    expect(isPersistedAppState(document, isRecord)).toBe(false)
    expect(newerDocumentError(document)).toBeNull()
  })

  it.each([null, 'text', {}, { workspaces: 'none' }, { workspaces: [null, { nodes: 3 }] }])(
    'has no explanation for %j',
    document => {
      expect(newerDocumentError(document)).toBeNull()
    },
  )

  it('tells the reason in the words the CLI and the log use', () => {
    expect(newerDocumentError(withValueAt(agentPaths[0], 'future-agent'))?.message).toBe(
      'This workspace was saved by a newer OpenCove (unknown agent: future-agent). Update OpenCove to open it. Nothing was changed.',
    )
    expect(newerDocumentError(withValueAt(kindPaths[0], 'whiteboard'))?.message).toBe(
      'This workspace was saved by a newer OpenCove (unknown window type: whiteboard). Update OpenCove to open it. Nothing was changed.',
    )
  })
})
