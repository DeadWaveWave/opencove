import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser } from '@playwright/test'

export interface ChromiumFallbackHost {
  env: Readonly<Record<string, string | undefined>>
  exists: (path: string) => boolean
}

/**
 * The Chromium a cloud container ships instead of the revision this Playwright pins: the
 * `chromium` entry in PLAYWRIGHT_BROWSERS_PATH. CI never uses it, so a merge is always judged on
 * the pinned revision.
 */
export function resolveChromiumFallback({ env, exists }: ChromiumFallbackHost): string | undefined {
  const browsersPath = env['PLAYWRIGHT_BROWSERS_PATH']?.trim()
  if (env['CI'] || !browsersPath) {
    return undefined
  }
  const executablePath = join(browsersPath, 'chromium')
  return exists(executablePath) ? executablePath : undefined
}

/** Launch options for a runner that starts Chromium by itself, as the web-canvas one does. */
export function resolveChromiumLaunchOptions(): { executablePath?: string } {
  if (existsSync(chromium.executablePath())) {
    return {}
  }
  const executablePath = resolveChromiumFallback({ env: process.env, exists: existsSync })
  return executablePath ? { executablePath } : {}
}

export function isMissingBrowserError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("Executable doesn't exist")
}

/** Launches the Web client's browser. Only a missing pinned Chromium leads to the fallback. */
export async function launchHeadlessChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true })
  } catch (error) {
    const executablePath = resolveChromiumFallback({ env: process.env, exists: existsSync })
    if (!isMissingBrowserError(error) || !executablePath) {
      throw error
    }
    process.stderr.write(
      `[e2e] The Chromium this Playwright pins is not installed; using ${executablePath}.\n`,
    )
    return await chromium.launch({ headless: true, executablePath })
  }
}
