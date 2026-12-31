import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { isMissingBrowserError, resolveChromiumFallback } from '../../e2e/headless-chromium'

const E2E_DIR = join(__dirname, '../../e2e')
const WEB_CANVAS_DIR = join(__dirname, '../../e2e-web-canvas')
const BROWSERS_PATH = join('/opt', 'browsers')
const CONTAINER_CHROMIUM = join(BROWSERS_PATH, 'chromium')

describe('Chromium of the web-canvas configuration', () => {
  const browsersPath = mkdtempSync(join(tmpdir(), 'opencove-browsers-'))
  const pinned = join(browsersPath, 'pinned')
  const container = join(browsersPath, 'chromium')
  writeFileSync(container, '')

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
    rmSync(pinned, { force: true })
  })

  afterAll(() => rmSync(browsersPath, { recursive: true, force: true }))

  async function configuredExecutable(ci: string): Promise<unknown> {
    vi.stubEnv('CI', ci)
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', browsersPath)
    vi.spyOn(chromium, 'executablePath').mockReturnValue(pinned)
    const { default: config } = await import('../../../playwright.web-canvas.config')
    const project = config.projects?.find(({ name }) => name === 'chromium')
    return project?.use?.launchOptions?.executablePath
  }

  it('is the one the container ships when the pinned one is missing', async () => {
    expect(await configuredExecutable('')).toBe(container)
  })

  it('is the pinned one where it is installed', async () => {
    writeFileSync(pinned, '')
    expect(await configuredExecutable('')).toBeUndefined()
  })

  it('is the pinned one on CI', async () => {
    expect(await configuredExecutable('true')).toBeUndefined()
  })
})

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

  it('stays in the launch options that a web-canvas file sets, which replace those of the project', () => {
    const own = readdirSync(WEB_CANVAS_DIR)
      .map(name => ({ name, source: readFileSync(join(WEB_CANVAS_DIR, name), 'utf8') }))
      .filter(({ source }) => /\blaunchOptions\b/u.test(source))
    expect(own.length).toBeGreaterThan(0)
    expect(
      own
        .filter(({ source }) => !source.includes('...resolveChromiumLaunchOptions()'))
        .map(({ name }) => name),
    ).toEqual([])
  })

  it('is the only way an E2E starts a browser', () => {
    const direct = readdirSync(E2E_DIR)
      .filter(name => name.endsWith('.ts') && name !== 'headless-chromium.ts')
      .filter(name => /\bchromium\s*\.\s*launch/u.test(readFileSync(join(E2E_DIR, name), 'utf8')))
    expect(direct).toEqual([])
  })
})
