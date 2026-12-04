import { describe, expect, expectTypeOf, it } from 'vitest'
import type { registerPersistenceIpcHandlers } from '../../../../platform/persistence/sqlite/ipc/register'
import type { registerSyncHandlers } from './syncHandlers'
import type { OpenCoveApi } from '../../../preload/api'

// #427: the state-write boundary cannot be constructed without the port that approves the roots of
// the state it writes, so a new writer cannot forget it. `pnpm check` compiles this file: each
// directive fails the check (unused directive) the day its option becomes optional again.
describe('the state-write boundary', () => {
  it('requires the approve-roots port to register the Worker raw sync write', () => {
    type SyncOptions = Parameters<typeof registerSyncHandlers>[2]

    expectTypeOf<SyncOptions>().toHaveProperty('approveStateRoots')
    expectTypeOf<SyncOptions['approveStateRoots']>().toEqualTypeOf<
      (state: unknown) => Promise<void>
    >()

    // @ts-expect-error -- options are required: the raw sync write cannot be built without approveStateRoots (#427)
    const none: SyncOptions = undefined
    // @ts-expect-error -- approveStateRoots is required (#427)
    const withoutPort: SyncOptions = {}
    const withPort: SyncOptions = { approveStateRoots: async () => undefined }

    expect([none, withoutPort, withPort]).toHaveLength(3)
  })

  it("requires the approve-roots port to register Main's persistence writes", () => {
    type IpcOptions = Parameters<typeof registerPersistenceIpcHandlers>[1]

    expectTypeOf<IpcOptions>().toHaveProperty('approveStateRoots')
    expectTypeOf<IpcOptions['approveStateRoots']>().toEqualTypeOf<
      (state: unknown) => Promise<void>
    >()

    // @ts-expect-error -- options are required: persistence.writeWorkspaceStateRaw cannot be built without approveStateRoots (#427)
    const none: IpcOptions = undefined
    // @ts-expect-error -- approveStateRoots is required (#427)
    const withoutPort: IpcOptions = { maxRawBytes: 10 }
    const withPort: IpcOptions = { approveStateRoots: async () => undefined, maxRawBytes: 10 }

    expect([none, withoutPort, withPort]).toHaveLength(3)
  })

  it('declares no raw state write on the renderer API (#889)', () => {
    type Persistence = OpenCoveApi['persistence']

    expectTypeOf<keyof Persistence>().extract<'writeWorkspaceStateRaw'>().toBeNever()
    expectTypeOf<Persistence>().toHaveProperty('writeAppState')

    const persistence = {} as Persistence
    // @ts-expect-error -- production code cannot call the raw write: it exists only for test runs (#889)
    void persistence.writeWorkspaceStateRaw

    expect(persistence).toBeDefined()
  })
})
