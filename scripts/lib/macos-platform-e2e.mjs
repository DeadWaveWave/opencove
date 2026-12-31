import { MAX_REPEAT_SPECS } from './changed-e2e-specs.mjs'
import { resolvePnpmCommand } from './pnpm-command.mjs'

const MACOS_ONLY_E2E = /^tests\/e2e\/[^/]+\.mac\.spec\.ts$/

// The E2E files the macOS job of every CI run executes: each tracked macOS-only file plus the
// core group of the quick gate. The job selects by name pattern, so a new `*.mac.spec.ts` file
// needs no workflow edit.
export function selectMacosPlatformE2E({ trackedFiles, coreTests }) {
  const selected = new Set(coreTests)
  for (const file of trackedFiles) {
    if (MACOS_ONLY_E2E.test(file)) {
      selected.add(file)
    }
  }
  return [...selected].sort()
}

const OTHER_PLATFORM_E2E = /\.(?:windows|linux)\.spec\.ts$/
// The helper that starts the browser of Playwright, which the job does not install.
const NEEDS_BROWSER = /['"]\.\/headless-chromium['"]/

// A spec that passes on Linux can still fail on macOS: WebGL draws the terminals there, and only the
// active app has the keyboard. So the specs that a pull request adds or changes run in its macOS job
// too, instead of for the first time on main. `later` is what still waits for main: a spec that
// needs a browser, and a change of more specs than a new test touches.
export function selectChangedMacosE2E({ changed, readSource }) {
  const candidates = changed.filter(file => !OTHER_PLATFORM_E2E.test(file))
  if (candidates.length > MAX_REPEAT_SPECS) {
    return { run: [], later: candidates }
  }
  const needsBrowser = file => NEEDS_BROWSER.test(readSource(file))
  return {
    run: candidates.filter(file => !needsBrowser(file)),
    later: candidates.filter(needsBrowser),
  }
}

// Runs `pnpm test:e2e` with exactly the selected files and returns its exit status (1 when the
// child did not exit with one).
export function runSelectedE2E({
  tests,
  spawnSyncImpl,
  env = process.env,
  platform = process.platform,
}) {
  const result = spawnSyncImpl(resolvePnpmCommand({ platform, env }), ['test:e2e', ...tests], {
    env,
    shell: platform === 'win32',
    stdio: 'inherit',
  })
  return result.status ?? 1
}
