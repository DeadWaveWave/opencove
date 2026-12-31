// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { describeWithElectronNativeModules } from '../electronNativeSuite'
import { createPersistenceStore } from '@platform/persistence/sqlite/PersistenceStore'
import type { PersistedAppState } from '@contexts/workspace/presentation/renderer/types'
import { parsePersistedStateValue } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import { connectSqliteAdapter } from '../../support/convergence/sqliteAdapter'
import {
  documentOfRemovedAgent,
  placesOfRemovedAgent,
  PLACES_AFTER_READING,
} from '../../support/retiredAgentFixture'

afterEach(() => {
  vi.unstubAllGlobals()
})

describeWithElectronNativeModules('a stored workspace that names a removed agent', () => {
  it.each(['web', 'remote'] as const)(
    'opens through %s, keeps its history and can be saved again',
    async adapter => {
      const store = await createPersistenceStore({ dbPath: ':memory:', strictRecovery: true })
      try {
        // The Worker stores the payloads as they came, like every version before this one.
        expect(await store.writeAppState(documentOfRemovedAgent())).toMatchObject({ ok: true })
        const api = connectSqliteAdapter(store, adapter)

        const opened = parsePersistedStateValue((await api.read())!.state).state!
        expect(placesOfRemovedAgent(opened)).toMatchObject({
          ...PLACES_AFTER_READING,
          settings: 'codex',
        })

        const edited = structuredClone(opened) as PersistedAppState
        edited.workspaces[0]!.nodes[0]!.position = { x: 400, y: 800 }
        expect(await api.write(edited)).toMatchObject({ ok: true, corrected: false })

        const reopened = parsePersistedStateValue((await api.read())!.state).state!
        expect(reopened.workspaces[0]!.nodes[0]!.position).toEqual({ x: 400, y: 800 })
        expect(placesOfRemovedAgent(reopened)).toEqual(placesOfRemovedAgent(opened))
      } finally {
        store.dispose()
      }
    },
  )
})
