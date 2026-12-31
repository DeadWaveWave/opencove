import { describe, expect, expectTypeOf, it } from 'vitest'
import { mountUriPath, type Fenced, type MountUri } from '../topology/fileUriScope'
import type { fencedMountHandler, invokeRemoteValue } from './filesystemMountSupport'

// #995: a mounted request runs on the URI the fence answered, never on the one the caller sent.
// `pnpm check` compiles this file: each directive fails the check (unused directive) the day a raw
// string is accepted again.
describe('the mount fence', () => {
  it('gives a handler fenced URIs only', () => {
    type Input = { mountId: string; sourceUri: string; uri: string; content: string }

    expectTypeOf<Fenced<Input>>().toEqualTypeOf<{
      mountId: string
      sourceUri: MountUri
      uri: MountUri
      content: string
    }>()
    type Handler = Parameters<typeof fencedMountHandler<Input, void>>[2]
    expectTypeOf<Parameters<Handler>[1]['input']>().toEqualTypeOf<Fenced<Input>>()
  })

  it('refuses a raw URI for another Worker and for a path', () => {
    type Payload = Parameters<typeof invokeRemoteValue>[0]['payload']
    const raw: string = 'file:///repo/a.md'

    // @ts-expect-error -- a URI sent to another Worker comes from the fence (#995)
    const uri: Payload = { uri: raw }
    // @ts-expect-error -- both ends of a move come from the fence (#995)
    const move: Payload = { sourceUri: raw, targetUri: raw }
    // @ts-expect-error -- a path is derived from a fenced URI (#995)
    const path = mountUriPath(raw, 'test')

    expect([uri, move]).toHaveLength(2)
    expect(path).toBe('/repo/a.md')
  })
})
