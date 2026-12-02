import path from 'node:path'
import { createIsolatedProcessEnv } from './isolatedProcessEnvironment.mjs'

/** The four things a packaged build must do (the CLI first, as every other check drives the app through it), then the Linux-only data check. */
export const CHECK_IDS = ['window', 'cli', 'terminal', 'persistence', 'previous-release']

const PRODUCT_NAME = 'OpenCove'

function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

/**
 * Where electron-builder left the packaged app, per OS. Linux and macOS are launched from the
 * unpacked output (the AppImage needs FUSE, the dmg needs a mount); Windows is launched from the
 * NSIS installer, installed silently into `installRoot`, because that is what users run.
 */
export function resolvePackagedLayout({ platform, arch, distDir, entries, installRoot }) {
  const p = pathFor(platform)
  if (platform === 'linux') {
    if (!entries.includes('linux-unpacked')) {
      throw new Error(`No linux-unpacked folder in ${distDir}; build with electron-builder first.`)
    }
    const root = p.join(distDir, 'linux-unpacked')
    return {
      kind: 'unpacked',
      executablePath: p.join(root, PRODUCT_NAME),
      resourcesPath: p.join(root, 'resources'),
    }
  }
  if (platform === 'darwin') {
    const folder = arch === 'arm64' ? 'mac-arm64' : 'mac'
    if (!entries.includes(folder)) {
      throw new Error(`No ${folder} folder in ${distDir} for the ${arch} build.`)
    }
    const contents = p.join(distDir, folder, `${PRODUCT_NAME}.app`, 'Contents')
    return {
      kind: 'unpacked',
      executablePath: p.join(contents, 'MacOS', PRODUCT_NAME),
      resourcesPath: p.join(contents, 'Resources'),
    }
  }
  if (platform === 'win32') {
    const installer = entries.find(name => /^OpenCove-.*-win-.*\.exe$/u.test(name))
    if (!installer) {
      throw new Error(`No NSIS installer (OpenCove-*-win-*.exe) in ${distDir}.`)
    }
    const installDir = p.join(installRoot, PRODUCT_NAME)
    return {
      kind: 'installer',
      installerPath: p.join(distDir, installer),
      installDir,
      executablePath: p.join(installDir, `${PRODUCT_NAME}.exe`),
      resourcesPath: p.join(installDir, 'resources'),
    }
  }
  throw new Error(`Unsupported platform for the packaged-app smoke: ${platform}`)
}

/** NSIS: `/S` is silent, `/D=` sets the install folder, must come last and must not be quoted. */
export function windowsInstallerArguments(installDir) {
  if (installDir.includes('"')) {
    throw new Error(`The NSIS /D path cannot contain a quote: ${installDir}`)
  }
  return ['/S', `/D=${installDir}`]
}

/**
 * The installed launcher runs `ELECTRON_RUN_AS_NODE=1 <exe> <cli script>` (see
 * src/app/main/cli/cliPathInstaller.ts); the script lives in app.asar, or in app/ when unpacked
 * (resolvePackagedAppRoot).
 */
export function resolveCliInvocation({ platform, executablePath, resourcesPath, exists }) {
  const p = pathFor(platform)
  const appRoot = ['app.asar', 'app']
    .map(name => p.join(resourcesPath, name))
    .find(candidate => exists(candidate))
  if (!appRoot) {
    throw new Error(`Neither app.asar nor app exists under ${resourcesPath}.`)
  }
  return {
    command: executablePath,
    args: [p.join(appRoot, 'out', 'cli', 'opencove.mjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  }
}

/**
 * The environment the packaged app runs in. The packaged app has no profile override (test hooks
 * stay off), so the profile moves only where Electron follows the environment: XDG_CONFIG_HOME on
 * Linux. On macOS Electron ignores HOME and on Windows it reads the known-folder API, not APPDATA
 * (both measured in CI), so the profile cannot be moved there; the plan says so and
 * `assertProfileIsSafeToUse` guards it (CI only, fresh profile).
 */
export function planProfile({ platform, root, inherited }) {
  const p = pathFor(platform)
  const base = createIsolatedProcessEnv({}, inherited)
  for (const name of Object.keys(base)) {
    if (name === 'NODE_ENV' || name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('OPENCOVE_')) {
      delete base[name]
    }
  }
  if (platform === 'linux') {
    const config = p.join(root, 'config')
    return {
      isolated: true,
      userDataDir: p.join(config, 'opencove'),
      env: { ...base, HOME: p.join(root, 'home'), XDG_CONFIG_HOME: config },
    }
  }
  if (platform === 'darwin') {
    // Measured on macos-15: Electron ignores HOME and uses the passwd home.
    const home = inherited.HOME
    if (!home) {
      throw new Error('HOME is not set; cannot locate the macOS profile.')
    }
    return {
      isolated: false,
      userDataDir: p.join(home, 'Library', 'Application Support', 'opencove'),
      env: base,
    }
  }
  const appData = inherited.APPDATA
  if (!appData) {
    throw new Error('APPDATA is not set; cannot locate the Windows profile.')
  }
  return { isolated: false, userDataDir: p.join(appData, 'opencove'), env: base }
}

export function assertProfileIsSafeToUse({ plan, ci, profileExists }) {
  if (plan.isolated) {
    return
  }
  if (!ci) {
    throw new Error(
      `This OS cannot move the OpenCove profile, so the smoke would use ${plan.userDataDir}. ` +
        'It only runs there in CI (a throwaway runner); set CI=true to confirm that is intended.',
    )
  }
  if (profileExists) {
    throw new Error(
      `The profile ${plan.userDataDir} already exists; the smoke needs a fresh profile and will not use it.`,
    )
  }
}

/**
 * A command whose output differs from its own text: the shell computes the answer, so an echoed
 * command line cannot satisfy the check. Windows terminals default to PowerShell.
 */
export function buildTerminalProbe({ platform, left, right }) {
  const answer = left * right
  return {
    command:
      platform === 'win32'
        ? `echo "OPENCOVE-SMOKE-$(${left}*${right})-END"`
        : `echo OPENCOVE-SMOKE-$((${left}*${right}))-END`,
    expected: `OPENCOVE-SMOKE-${answer}-END`,
  }
}

export function parseCliJson(stdout, command) {
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error(
      `"opencove ${command}" did not print JSON: ${JSON.stringify(stdout.slice(0, 300))}`,
    )
  }
}

/** The newest published stable release, other than the one being built, with a Linux AppImage. */
export function selectPreviousRelease({ releases, currentTag }) {
  for (const release of releases) {
    if (release.draft || release.prerelease || release.tag_name === currentTag) {
      continue
    }
    const asset = (release.assets ?? []).find(item => /-linux-x86_64\.AppImage$/u.test(item.name))
    if (asset) {
      return {
        found: true,
        tag: release.tag_name,
        assetName: asset.name,
        url: asset.browser_download_url,
      }
    }
  }
  return { found: false, reason: 'no published stable release with a Linux AppImage' }
}

/**
 * Runs checks in order. A thrown error becomes a failed result that names the check; a check
 * whose `needs` did not pass is `not-run`, so one broken launch is one failure, not four.
 */
export async function runChecks(checks, { onResult } = {}) {
  const results = []
  const statusOf = id => results.find(result => result.id === id)?.status
  for (const check of checks) {
    let result
    const blocked = (check.needs ?? []).filter(id => statusOf(id) !== 'passed')
    if (blocked.length > 0) {
      result = {
        id: check.id,
        status: 'not-run',
        detail: `needs ${blocked.join(', ')}, which did not pass`,
      }
    } else {
      try {
        const outcome = await check.run()
        result = outcome.skipped
          ? { id: check.id, status: 'skipped', detail: outcome.detail }
          : { id: check.id, status: 'passed', detail: outcome.detail }
      } catch (error) {
        result = {
          id: check.id,
          status: 'failed',
          detail: error instanceof Error ? error.message : String(error),
        }
      }
    }
    results.push(result)
    onResult?.(result)
  }
  return results
}

export function createVerdict(results) {
  const lines = results.map(
    result => `  ${result.id}: ${result.status.toUpperCase()} - ${result.detail}`,
  )
  const problems = results.filter(
    result =>
      result.status === 'failed' ||
      result.status === 'not-run' ||
      (result.status === 'skipped' && !result.detail),
  )
  if (problems.length === 0) {
    return { ok: true, message: `Packaged app smoke passed.\n${lines.join('\n')}` }
  }
  const failed = problems.map(
    result => `${result.id} (${result.detail || 'skipped without a reason'})`,
  )
  return {
    ok: false,
    message: `Packaged app smoke FAILED: ${failed.join('; ')}\n${lines.join('\n')}`,
  }
}
