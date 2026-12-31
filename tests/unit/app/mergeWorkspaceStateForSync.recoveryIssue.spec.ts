// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { toShellWorkspaceStateForSync } from '../../../src/app/renderer/shell/hooks/workerSync/mergeWorkspaceStateForSync'
import { toPersistedState } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/toPersistedState'
import type {
  PersistedWorkspaceState,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

const RUNNING = { status: 'running', endedAt: null, exitCode: null }

const persistedWorkspace = {
  id: 'workspace-1',
  name: 'Workspace',
  path: '/repo',
  worktreesRoot: '',
  pullRequestBaseBranchOptions: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  isMinimapVisible: true,
  spaces: [],
  activeSpaceId: null,
  spaceArchiveRecords: [],
  nodes: [
    {
      id: 'agent-1',
      title: 'codex',
      position: { x: 0, y: 0 },
      width: 520,
      height: 360,
      kind: 'agent',
      status: 'running',
      startedAt: '2026-08-15T00:00:00.000Z',
      endedAt: null,
      exitCode: null,
      lastError: null,
      executionDirectory: '/repo',
      expectedDirectory: '/repo',
      agent: {
        provider: 'codex',
        prompt: '',
        model: null,
        effectiveModel: null,
        launchMode: 'resume',
        resumeSessionId: 'thread-1',
        resumeSessionIdVerified: true,
        executionDirectory: '/repo',
        expectedDirectory: '/repo',
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
      },
    },
  ],
} as PersistedWorkspaceState

describe('worker sync transient recovery state', () => {
  it('does not overwrite a runtime-owned writer-lock issue with durable node state', () => {
    const initial = toShellWorkspaceStateForSync(persistedWorkspace, undefined)
    const existing = {
      ...initial,
      nodes: initial.nodes.map(node => ({
        ...node,
        data: {
          ...node.data,
          sessionId: 'fallback-shell',
          status: 'standby' as const,
          recoveryIssue: 'codex_writer_locked' as const,
        },
      })),
    } satisfies WorkspaceState

    const merged = toShellWorkspaceStateForSync(persistedWorkspace, existing)

    expect(merged.nodes[0]?.data.recoveryIssue).toBe('codex_writer_locked')
    expect(merged.nodes[0]?.data.status).toBe('standby')
    expect(merged.nodes[0]?.data.sessionId).toBe('fallback-shell')
  })

  const withLocalRecoveryIssue = (sessionId: string) => {
    const initial = toShellWorkspaceStateForSync(persistedWorkspace, undefined)
    return {
      ...initial,
      nodes: initial.nodes.map(node => ({
        ...node,
        data: {
          ...node.data,
          sessionId,
          status: 'standby' as const,
          recoveryIssue: 'codex_writer_locked' as const,
        },
      })),
    } satisfies WorkspaceState
  }
  const withPersistedExit = (sessionId: string, overrides: Record<string, unknown> = {}) =>
    ({
      ...persistedWorkspace,
      nodes: persistedWorkspace.nodes.map(node => ({
        ...node,
        sessionId,
        status: 'failed',
        endedAt: '2026-11-29T10:00:00.000Z',
        exitCode: 2,
        ...overrides,
      })),
    }) as PersistedWorkspaceState

  it.each([
    ['failed', 2],
    ['exited', 0],
  ])('shows a persisted %s of the held session, even with a recovery issue', (status, exitCode) => {
    const merged = toShellWorkspaceStateForSync(
      withPersistedExit('fallback-shell', { status, exitCode }),
      withLocalRecoveryIssue('fallback-shell'),
    )

    expect(merged.nodes[0]?.data).toMatchObject({
      status,
      exitCode,
      endedAt: '2026-11-29T10:00:00.000Z',
      recoveryIssue: 'codex_writer_locked',
    })
  })

  it.each([
    ['another session', withPersistedExit('older-session')],
    ['no end time', withPersistedExit('fallback-shell', { endedAt: null })],
    ['a stopped status', withPersistedExit('fallback-shell', { status: 'stopped' })],
    ['an empty session', withPersistedExit('')],
  ])('keeps the local lifecycle when the persisted exit has %s', (_name, persisted) => {
    const merged = toShellWorkspaceStateForSync(persisted, withLocalRecoveryIssue('fallback-shell'))

    expect(merged.nodes[0]?.data).toMatchObject({ status: 'standby', exitCode: null })
  })

  describe('a window without a session, of which another client changes the stored one', () => {
    const storedWith = (sessionId: string) => withPersistedExit(sessionId, RUNNING)
    const held = () => {
      const local = withLocalRecoveryIssue('')
      return {
        ...local,
        nodes: local.nodes.map(node => ({
          ...node,
          data: {
            ...node.data,
            recoveryIssue: 'session_unconfirmed' as const,
            lastError: 'no answer',
          },
        })),
      } satisfies WorkspaceState
    }

    it('shows the session that the other client started, without its own issue', () => {
      const merged = toShellWorkspaceStateForSync(storedWith('started'), held(), storedWith(''))
      expect(merged.nodes[0]?.data).toMatchObject({
        sessionId: 'started',
        status: 'running',
        lastError: null,
        recoveryIssue: null,
      })
    })

    it.each([
      ['whose restore failed', { phase: 'preparing' as const, sessionId: 'old' }],
      ['whose restore ended without one', { phase: 'publishing' as const, sessionId: '' }],
    ])('takes that session, and does not write its own state over it: %s', (_name, binding) => {
      const local = held()
      const [node] = local.nodes
      const existing = {
        ...local,
        nodes: [{ ...node!, data: { ...node!.data, runtimeSessionBinding: binding } }],
      } satisfies WorkspaceState

      const merged = toShellWorkspaceStateForSync(
        storedWith('started'),
        existing,
        storedWith('old'),
      )

      expect(merged.nodes[0]?.data).toMatchObject({ sessionId: 'started', recoveryIssue: null })
      expect(toPersistedState([merged], null).workspaces[0]?.nodes[0]?.sessionId).toBe('started')
      // Nobody else has started one: the restore that goes on, or Retry, decides.
      expect(toShellWorkspaceStateForSync(storedWith('old'), existing, storedWith('old'))).toEqual(
        existing,
      )
    })

    it('keeps its issue while the stored session is the one that it could not get back', () => {
      const merged = toShellWorkspaceStateForSync(storedWith('old'), held(), storedWith('old'))
      expect(merged.nodes[0]?.data).toMatchObject({
        status: 'standby',
        lastError: 'no answer',
        recoveryIssue: 'session_unconfirmed',
      })
    })
  })
})
