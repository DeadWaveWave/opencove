// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { APP_ERROR_CODES } from '../../../src/shared/contracts/dto/error'
import { identityFixture } from './cliIdentity.helpers'

it.each(APP_ERROR_CODES.filter(code => code !== 'common.invalid_input'))(
  'a Worker error %s without a public message is presented as a sentence, never as its code',
  async code => {
    const f = identityFixture(false)
    f.io.fetch = async () => new Response(JSON.stringify({ ok: false, error: { code } }))
    expect(await run(['ping'], f.io)).not.toBe(0)
    const { message } = f.error()
    expect(message).not.toBe(code)
    expect(message).not.toContain(code)
    expect(message).toMatch(/[.!?]$/)
  },
)
