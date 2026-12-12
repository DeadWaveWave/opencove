// @vitest-environment node
import { expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSpaceHandlers } from '../../../src/app/main/controlSurface/handlers/spaceHandlers'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

it('space.get names the direct child Spaces, which nodeIds do not list', async () => {
  const store = createInMemoryPersistenceStore()
  const surface = createControlSurface()
  const state = createMinimalState('/repo', 'project', 'research') as NodeControlAppState
  const spaces = state.workspaces[0].spaces
  const research = { ...spaces[0], name: 'Research', parentSpaceId: null }
  spaces.splice(
    0,
    1,
    research,
    { ...research, id: 'later', name: 'Later', parentSpaceId: 'research' },
    { ...research, id: 'deeper', name: 'Deeper', parentSpaceId: 'later' },
  )
  await store.writeAppState(state)
  registerSpaceHandlers(surface, async () => store)

  const read = async (spaceId: string) =>
    surface.invoke(
      { now: () => new Date() },
      { kind: 'query', id: 'space.get', payload: { spaceId } },
    )
  expect(await read('research')).toMatchObject({
    ok: true,
    value: { space: { id: 'research', childSpaces: [{ id: 'later', name: 'Later' }] } },
  })
  expect(await read('deeper')).toMatchObject({ ok: true, value: { space: { childSpaces: [] } } })
})
