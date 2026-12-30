import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isMissingBrowserError, resolveChromiumFallback } from '../../e2e/headless-chromium'

const E2E_DIR = join(__dirname, '../../e2e')
const BROWSERS_PATH = join('/opt', 'browsers')
const CONTAINER_CHROMIUM = join(BROWSERS_PATH, 'chromium')

describe('headless Chromium of the Web E2E', () => {
  it('finds the Chromium a cloud container ships', () => {
    expect(
      resolveChromiumFallback({
        env: { PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH },
        exists: path => path === CONTAINER_CHROMIUM,
      }),
    ).toBe(CONTAINER_CHROMIUM)
  })

  it.each([
    ['on CI', { CI: 'true', PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH }, true],
    ['without a browsers directory', {}, true],
    [
      'when the directory has no chromium entry',
      { PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH },
      false,
    ],
  ])('has no fallback %s', (_name, env, present) => {
    expect(resolveChromiumFallback({ env, exists: () => present })).toBeUndefined()
  })

  it('treats only a missing executable as a missing browser', () => {
    expect(
      isMissingBrowserError(new Error("browserType.launch: Executable doesn't exist at /x")),
    ).toBe(true)
    expect(isMissingBrowserError(new Error('browserType.launch: Target closed'))).toBe(false)
  })

  it('is the only way an E2E starts a browser', () => {
    const direct = readdirSync(E2E_DIR)
      .filter(name => name.endsWith('.ts') && name !== 'headless-chromium.ts')
      .filter(name => /\bchromium\s*\.\s*launch/u.test(readFileSync(join(E2E_DIR, name), 'utf8')))
    expect(direct).toEqual([])
  })
})
