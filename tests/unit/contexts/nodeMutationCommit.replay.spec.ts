// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { arrangeCanvasForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlArrange'
import { moveNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlMove'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { moveSpace } from '../../../src/contexts/workspace/application/nodeControl/spaceMove'
import { renameProject } from '../../../src/contexts/workspace/application/projectControl/projectRename'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'
import { moveFixture } from './nodeControlMove.helpers'

/**
 * A store whose first compare-and-set loses to another writer that applied the identical change
 * (the same planned document) just before. The replayed plan then finds nothing to do.
 */
function racedStore(store: NodeControlAppStateStore) {
  let raced = false
  const writes: string[] = []
  const raced_: NodeControlAppStateStore = {
    ...store,
    writeAppState: async (next, options) => {
      if (!raced) {
        raced = true
        const other = await store.writeAppState(next, {
          expectedRevision: await store.readAppStateRevision(),
        })
        expect(other.ok).toBe(true)
        writes.push('other')
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict (expected=1, current=2).',
          }),
        }
      }
      writes.push('ours')
      return await store.writeAppState(next, options)
    },
  }
  return { store: raced_, writes }
}

describe('commitNodeMutation replay after an identical concurrent write', () => {
  it('node move writes nothing and reports changed:false with the other writer revision', async () => {
    const f = moveFixture()
    const { store, writes } = racedStore(f.store)
    const result = await moveNodesForNodeControl({
      store,
      input: { nodeIds: ['n1'], to: { kind: 'space', spaceId: 'other' } },
      listMounts: async () => [],
    })
    expect(writes).toEqual(['other'])
    expect(result).toMatchObject({ changed: false, dryRun: false })
    expect(result.revision).toBe(await f.store.readAppStateRevision())
  })

  it('space move writes nothing and reports changed:false', async () => {
    const f = moveFixture()
    const { store, writes } = racedStore(f.store)
    const result = await moveSpace({
      store,
      input: { spaceId: 'space', position: { x: 0, y: 3000 }, allowOverlap: true },
    })
    expect(writes).toEqual(['other'])
    expect(result).toMatchObject({ changed: false, dryRun: false })
    expect(result.revision).toBe(await f.store.readAppStateRevision())
  })

  it('project rename writes nothing and reports changed:false', async () => {
    const f = moveFixture()
    const { store, writes } = racedStore(f.store)
    const result = await renameProject({ store, input: { projectId: 'project', name: 'Review' } })
    expect(writes).toEqual(['other'])
    expect(result).toMatchObject({ changed: false, name: 'Review', previousName: 'Review' })
    expect(result.revision).toBe(await f.store.readAppStateRevision())
  })

  it('canvas arrange writes nothing and reports changed:false', async () => {
    const f = moveFixture()
    const { store, writes } = racedStore(f.store)
    const result = await arrangeCanvasForNodeControl({ store, input: { projectId: 'project' } })
    expect(writes).toEqual(['other'])
    expect(result).toMatchObject({ changed: false, dryRun: false, nodes: [], spaces: [] })
    expect(result.revision).toBe(await f.store.readAppStateRevision())
  })
})
