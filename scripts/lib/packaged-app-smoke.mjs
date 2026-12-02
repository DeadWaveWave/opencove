import path from 'node:path'
import { createIsolatedProcessEnv } from './isolatedProcessEnvironment.mjs'

/** The four things a packaged build must do (the CLI first, as every other check drives the app through it), then the Linux-only data check. */
export const CHECK_IDS = ['window', 'cli', 'terminal', 'persistence', 'previous-release']

const PRODUCT_NAME = 'OpenCove'
const APPIMAGE_PATTERN = /^OpenCove-.+-linux-x86_64\.AppImage$/u
const SECRET_NAMES = new Set(['GITHUB_TOKEN', 'GH_TOKEN'])

/** Where `--appimage-extract` leaves the app (no FUSE needed): `<extractDir>/squashfs-root`. */
export function appImageLayout(extractDir) {
  const root = path.posix.join(extractDir, 'squashfs-root')
  return {
    executablePath: path.posix.join(root, PRODUCT_NAME),
    resourcesPath: path.posix.join(root, 'resources'),
  }
}

function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

/**
 * Where electron-builder left the packaged app, per OS. Linux launches the shipped AppImage,
 * extracted under `installRoot` (no FUSE); macOS launches the built .app, the bundle that goes
 * into the dmg and zip; Windows launches the NSIS installer, installed silently into
 * `installRoot`, because that is what users run.
 */
export function resolvePackagedLayout({ platform, arch, distDir, entries, installRoot }) {
  const p = pathFor(platform)
  if (platform === 'linux') {
    const appImage = entries.find(name => APPIMAGE_PATTERN.test(name))
    if (!appImage) {
      throw new Error(
        `No AppImage (OpenCove-*-linux-x86_64.AppImage) in ${distDir}; found: ${entries.join(', ') || 'nothing'}.`,
      )
    }
    const extractDir = p.join(installRoot, 'appimage')
    return {
      kind: 'appimage',
      appImagePath: p.join(distDir, appImage),
      extractDir,
      ...appImageLayout(extractDir),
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
    // The app, its terminals and the previous release (old code) never see the GitHub token.
    if (
      name === 'NODE_ENV' ||
      name === 'ELECTRON_RUN_AS_NODE' ||
      name.startsWith('OPENCOVE_') ||
      SECRET_NAMES.has(name.toUpperCase())
    ) {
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
    const asset = (release.assets ?? []).find(item => APPIMAGE_PATTERN.test(item.name))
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

/** Walks the release listing page by page; the listing is newest first and nightlies are prereleases. */
export async function selectPreviousReleaseFromPages({
  fetchPage,
  currentTag,
  perPage = 100,
  maxPages = 50,
}) {
  for (let page = 1; page <= maxPages; page += 1) {
    const releases = await fetchPage(page)
    const selected = selectPreviousRelease({ releases, currentTag })
    if (selected.found || releases.length < perPage) {
      return selected
    }
  }
  throw new Error(
    `No qualifying stable release in ${maxPages} pages of ${perPage}; not skipping the previous-release check silently.`,
  )
}

export function httpFailure(step, status) {
  return Object.assign(new Error(`${step} failed: HTTP ${status}`), { retryable: status >= 500 })
}

/** Bounds a call; the error names the step, and the call is aborted through its signal. */
export async function withTimeout(step, ms, run) {
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = Object.assign(new Error(`${step} timed out after ${ms}ms`), {
        name: 'TimeoutError',
      })
      controller.abort(error)
      reject(error)
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

const isRetryable = error =>
  error?.retryable === true || ['TimeoutError', 'AbortError', 'TypeError'].includes(error?.name)

/** One retry after a pause, only for a network error, a timeout or a 5xx; never for a 4xx. */
export async function withRetry(
  run,
  {
    attempts = 2,
    pauseMs = 3000,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  } = {},
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) {
        throw error
      }
      await sleep(pauseMs)
    }
  }
}

export function explainPreviousReleaseFailure(tag, error) {
  return new Error(
    `previous release ${tag} rejected the command (the smoke may need updating for it; the app is not necessarily broken): ${error.message}`,
    { cause: error },
  )
}

export function parseArguments(argv) {
  const options = { dist: 'dist', previousRelease: 'auto', workDir: null }
  const keys = {
    '--dist': 'dist',
    '--work-dir': 'workDir',
    '--previous-release': 'previousRelease',
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const equals = arg.indexOf('=')
    const flag = equals < 0 ? arg : arg.slice(0, equals)
    if (!Object.hasOwn(keys, flag)) {
      throw new Error(`Unknown argument: ${arg}`)
    }
    const value = equals < 0 ? argv[++index] : arg.slice(equals + 1)
    if (value === undefined) {
      throw new Error(`${flag} needs a value`)
    }
    options[keys[flag]] = value
  }
  if (!['auto', 'skip'].includes(options.previousRelease)) {
    throw new Error('--previous-release must be auto or skip')
  }
  return options
}

export const isCiEnabled = env => env.CI === 'true' || env.CI === '1'

export const resolveCurrentTag = ({ env, version }) => env.OPENCOVE_RELEASE_TAG || `v${version}`

/**
 * The checks, in CHECK_IDS order, with what each needs. `terminal` and `persistence` each ensure
 * their own space, so one failing does not take the other down. The app, CLI and the previous
 * release step are injected (the script owns processes; tests pass fakes).
 */
export function buildChecks({
  platform,
  previousRelease,
  probe,
  token,
  app,
  cli,
  ensureSpace,
  until,
  runPreviousRelease,
}) {
  return [
    {
      id: 'window',
      run: async () => {
        await app.launch('the packaged app')
        return { detail: 'shell window rendered' }
      },
    },
    {
      id: 'cli',
      needs: ['window'],
      run: async () => ({
        detail: `bundled CLI answered ping: ${JSON.stringify(await cli(['ping'])).slice(0, 120)}`,
      }),
    },
    {
      id: 'terminal',
      needs: ['window', 'cli'],
      run: async () => {
        const spaceId = await ensureSpace()
        const created = await cli([
          'node',
          'create',
          'terminal',
          '--space',
          spaceId,
          '--command',
          probe.command,
        ])
        const nodeId = created?.node?.id ?? created?.id
        if (!nodeId) {
          throw new Error(
            `node create terminal returned no id: ${JSON.stringify(created).slice(0, 300)}`,
          )
        }
        await until(`terminal output "${probe.expected}" (node-pty)`, 40_000, async () => {
          const screen = await cli(['agent', 'read', '--node', nodeId, '--screen', '-o', 'json'])
          return (screen.lines ?? []).some(line => String(line).includes(probe.expected))
        })
        return { detail: `terminal ran "${probe.command}" and its output reached the app` }
      },
    },
    {
      id: 'persistence',
      needs: ['window', 'cli'],
      run: async () => {
        const spaceId = await ensureSpace()
        await cli(['node', 'create', 'note', '--space', spaceId, '--title', token, '--text', token])
        await app.quit()
        await app.launch('the packaged app again')
        await until(`the node "${token}" after relaunch (better-sqlite3)`, 40_000, async () =>
          JSON.stringify(await cli(['node', 'list', '--space', spaceId])).includes(token),
        )
        return { detail: 'a node created before quitting was there after relaunching' }
      },
    },
    {
      id: 'previous-release',
      run: async () => {
        if (platform !== 'linux') {
          return {
            skipped: true,
            detail: 'checked on Linux only (the database format is OS independent)',
          }
        }
        if (previousRelease === 'skip') {
          return { skipped: true, detail: 'disabled with --previous-release=skip' }
        }
        return runPreviousRelease()
      },
    },
  ]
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
