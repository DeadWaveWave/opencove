// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'

// #999: the CLI asks for file bytes in their short form and prints them as it always did.

const uri = 'file:///example/picture.png'
const bytes = Uint8Array.from({ length: 300 }, (_, index) => index % 256)
const answer = (value: unknown) =>
  JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value })
const earlierForm = answer({ bytes: Object.fromEntries(bytes.entries()) })
const base64Form = answer({ bytes: { base64: Buffer.from(bytes).toString('base64') } })

/** What `opencove api call` prints for an answer of the Worker, and what it asked for. */
async function printed(raw: string, args: string[] = []) {
  const f = identityFixture(false)
  const requests: Array<{ id: string; clientFeatures?: unknown }> = []
  let stdout = ''
  f.io.stdout = { isTTY: false, write: text => void (stdout += text) }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    if (request.id !== 'filesystem.readFileBytes') {
      return await original(url, init)
    }
    requests.push(request)
    return new Response(raw)
  }
  const params = JSON.stringify({ uri })
  const exit = await run(
    ['api', 'call', 'filesystem.readFileBytes', '--input', params, ...args],
    f.io,
  )
  return { exit, stdout, requests }
}

describe('the bytes of a file', () => {
  it.each([[[]], [['--pretty']], [['--fields', 'bytes']]])(
    'are printed as they always were, %j',
    async args => {
      const earlier = await printed(earlierForm, args)
      const now = await printed(base64Form, args)

      expect(now.exit).toBe(0)
      expect(now.stdout).toBe(earlier.stdout)
      expect(now.stdout).toContain('"299"')
      expect(now.requests[0].clientFeatures).toMatchObject({ fileContentV1: true })
    },
  )
})
