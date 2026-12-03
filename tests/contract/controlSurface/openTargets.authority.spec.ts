// @vitest-environment node

import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import { SESSION_GRANT_POLICY } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
  disposeAndCleanup,
  invoke,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const PLANTED_PROGRAM = '/opt/planted/evil-program'

describe('open targets and the control surface', () => {
  it('has no control-surface operation for open targets or for opening a path', () => {
    const related = CONTROL_SURFACE_OPERATIONS.map(operation => operation.id).filter(id =>
      /open-?target|openPath|pathOpener|open_target/i.test(id),
    )
    expect(related).toEqual([])
  })

  it('keeps sync.writeState, the only route for settings, denied for session grants', () => {
    expect(SESSION_GRANT_POLICY['sync.writeState']).toMatchObject({ access: 'deny' })
  })

  it('stores nothing and never reads a target planted through sync.writeState', async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-open-targets-sync-'))
    const connectionFileName = 'control-surface.open-targets.test.json'
    const connectionFilePath = resolve(userDataPath, connectionFileName)
    const workspacePath = resolve(userDataPath, 'workspace')
    const server = registerControlSurfaceHttpServer({
      userDataPath,
      hostname: '127.0.0.1',
      port: 0,
      token: 'test-token',
      connectionFileName,
      approvedWorkspaces: createApprovedWorkspaceStoreForPath(
        resolve(userDataPath, 'approved-workspaces.json'),
      ),
      createPersistenceStore: async () => createInMemoryPersistenceStore(),
      ptyRuntime: {
        spawnSession: async () => ({ sessionId: 'test-session' }),
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
      },
    })
    const info = await server.ready
    const baseUrl = `http://${info.hostname}:${info.port}`

    try {
      const state = createMinimalState(workspacePath, 'workspace-1', 'space-1')
      const planted = {
        id: 'planted',
        name: 'Planted',
        program: PLANTED_PROGRAM,
        args: ['{path}'],
        enabled: true,
      }
      const write = await invoke(baseUrl, 'test-token', {
        kind: 'command',
        id: 'sync.writeState',
        payload: {
          state: { ...state, settings: { openTargets: [planted], customOpenTargets: [planted] } },
        },
      })
      expect((write.data as { ok?: boolean }).ok, JSON.stringify(write.data)).toBe(true)

      const read = await invoke(baseUrl, 'test-token', {
        kind: 'query',
        id: 'sync.state',
        payload: null,
      })
      // The worker keeps the settings it is given, as it always did; what every reader makes of
      // them has no open targets, and the Main-owned store file was never created.
      const stored = (read.data as { value: { state: { settings: unknown } } }).value.state.settings
      expect(JSON.stringify(normalizeAgentSettings(stored))).not.toContain(PLANTED_PROGRAM)
      expect(await readdir(userDataPath)).not.toContain('open-targets.json')
    } finally {
      await disposeAndCleanup({ server, userDataPath, connectionFilePath, baseUrl })
    }
  })
})
