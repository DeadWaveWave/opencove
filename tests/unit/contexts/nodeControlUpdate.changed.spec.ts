// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { moveFixture } from './nodeControlMove.helpers'

describe('node.update reports changed by comparing the stored node', () => {
  it('a repeated title is changed:false, writes nothing and keeps the revision', async () => {
    const f = moveFixture()
    const first = await f.update({ title: 'Review' })
    expect(first).toMatchObject({ changed: true, node: { title: 'Review' } })
    const writes = f.store.writeAppState as unknown as { mock: { calls: unknown[] } }
    const written = writes.mock.calls.length
    const second = await f.update({ title: 'Review' })
    expect(second).toMatchObject({ changed: false, revision: first.revision })
    expect(writes.mock.calls.length).toBe(written)
  })

  it('a repeated frame and repeated note text are changed:false', async () => {
    const f = moveFixture()
    const frame = { x: 140, y: 120, width: 300, height: 200 }
    expect(await f.update({ frame })).toMatchObject({ changed: true })
    expect(await f.update({ frame })).toMatchObject({ changed: false })
    expect(await f.update({ data: { text: 'Progress' } })).toMatchObject({ changed: true })
    expect(await f.update({ data: { text: 'Progress' } })).toMatchObject({ changed: false })
  })
})
