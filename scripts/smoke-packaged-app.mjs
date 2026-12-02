#!/usr/bin/env node

/**
 * Packaged desktop app smoke (release gate).
 *
 * Launches the app as it ships, never a dev build and never with test hooks, and proves:
 *   window       the shell window renders;
 *   terminal     a terminal node runs a command and its output reaches the app (node-pty);
 *   persistence  a node created before quitting is there after relaunching (better-sqlite3);
 *   cli          the bundled CLI answers, run the way the installed launcher runs it;
 *   previous-release (Linux only)  data written by the last published release opens.
 *
 * Usage: node scripts/smoke-packaged-app.mjs [--dist dist] [--previous-release auto|skip]
 *        [--work-dir <dir>]
 *        (on Linux run it under xvfb-run)
 */

import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, readFileSync, realpathSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { _electron as electron } from '@playwright/test'
import {
  appImageLayout,
  assertProfileIsSafeToUse,
  buildChecks,
  buildTerminalProbe,
  createVerdict,
  explainPreviousReleaseFailure,
  httpFailure,
  isCiEnabled,
  parseArguments,
  parseCliJson,
  planProfile,
  resolveCliInvocation,
  resolveCurrentTag,
  resolvePackagedLayout,
  runChecks,
  selectPreviousReleaseFromPages,
  windowsInstallerArguments,
  withRetry,
  withTimeout,
  CHECK_IDS,
} from './lib/packaged-app-smoke.mjs'

// Production builds strip data-testid, so the shell is found by its class.
const SHELL_SELECTOR = '.app-shell'
const platform = process.platform
const arch = process.arch
const startedAt = Date.now()

const log = message =>
  process.stdout.write(`[smoke +${Math.round((Date.now() - startedAt) / 1000)}s] ${message}\n`)

function run(command, args, { env, timeoutMs = 60_000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(`${path.basename(command)} ${args.join(' ')} timed out after ${timeoutMs}ms`),
      )
    }, timeoutMs)
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

async function until(description, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs
  let last = 'never ran'
  while (Date.now() < deadline) {
    try {
      const value = await probe()
      if (value) {
        return value
      }
      last = 'condition not met'
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`${description} did not happen within ${Math.round(timeoutMs / 1000)}s (${last})`)
}

/** Runs a bundled CLI command exactly as the installed launcher does. */
function createCli({ layout, plan }) {
  const invocation = resolveCliInvocation({ platform, ...layout, exists: existsSync })
  return async (args, { json = true, timeoutMs = 30_000 } = {}) => {
    const result = await run(invocation.command, [...invocation.args, ...args], {
      env: { ...plan.env, ...invocation.env, OPENCOVE_USER_DATA_DIR: plan.userDataDir },
      timeoutMs,
    })
    const label = args.join(' ')
    if (result.code !== 0) {
      throw new Error(
        `"opencove ${label}" exited ${result.code}: ${(result.stderr || result.stdout).trim().slice(0, 500)}`,
      )
    }
    return json ? parseCliJson(result.stdout, label) : result.stdout
  }
}

/** realpath of a path that may not exist yet: the real path of its nearest existing ancestor. */
function realPathLoose(target) {
  try {
    return realpathSync(target)
  } catch {
    const parent = path.dirname(target)
    return parent === target ? target : path.join(realPathLoose(parent), path.basename(target))
  }
}

const sandboxArguments = platform === 'linux' ? ['--no-sandbox'] : []

async function launchApp({ layout, plan, label }) {
  log(`launching ${label}: ${layout.executablePath}`)
  const app = await electron.launch({
    executablePath: layout.executablePath,
    args: sandboxArguments,
    env: plan.env,
    timeout: 60_000,
  })
  let stderrTail = ''
  app.process().stderr?.on('data', chunk => {
    stderrTail = (stderrTail + chunk).slice(-800)
  })
  try {
    const crashes = []
    const window = await app.firstWindow({ timeout: 60_000 })
    window.on('crash', () => crashes.push('renderer crashed'))
    // Before anything else touches the profile: this is the packaged build, without test hooks,
    // running in the profile the smoke chose.
    const facts = await withTimeout('reading the app facts (app.evaluate)', 30_000, () =>
      app.evaluate(({ app: electronApp }) => ({
        userData: electronApp.getPath('userData'),
        packaged: electronApp.isPackaged,
        nodeEnv: process.env.NODE_ENV ?? null,
      })),
    )
    if (!facts.packaged) {
      throw new Error('the app reports isPackaged=false; this is not the packaged build')
    }
    if (facts.nodeEnv === 'test') {
      throw new Error('NODE_ENV=test reached the packaged app; test hooks must stay off')
    }
    if (realPathLoose(facts.userData) !== realPathLoose(plan.userDataDir)) {
      throw new Error(
        `the app uses profile ${facts.userData}, not the expected ${plan.userDataDir}; stopping before touching it`,
      )
    }
    await window.waitForSelector(SHELL_SELECTOR, { state: 'visible', timeout: 60_000 })
    if (crashes.length > 0) {
      throw new Error(crashes.join(', '))
    }
    return app
  } catch (error) {
    app.process().kill('SIGKILL')
    const message = error instanceof Error ? error.message : String(error)
    const tail = stderrTail.trim()
    throw new Error(`${message}${tail ? `\n  app stderr (tail): ${tail}` : ''}`, { cause: error })
  }
}

async function quitApp(app) {
  const process_ = app.process()
  await Promise.race([app.close(), new Promise(resolve => setTimeout(resolve, 20_000))])
  if (process_.exitCode === null && process_.signalCode === null) {
    process_.kill('SIGKILL')
    throw new Error('the app did not quit within 20s')
  }
}

async function installOnWindows(layout) {
  log(`installing ${layout.installerPath} silently into ${layout.installDir}`)
  const result = await run(layout.installerPath, windowsInstallerArguments(layout.installDir), {
    env: process.env,
    timeoutMs: 120_000,
  })
  if (result.code !== 0) {
    throw new Error(`the NSIS installer exited ${result.code}: ${result.stderr.trim()}`)
  }
  await until('the installed OpenCove.exe', 60_000, () => existsSync(layout.executablePath))
}

async function fetchReleasePage(page) {
  const repository = process.env.GITHUB_REPOSITORY || 'DeadWaveWave/opencove'
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  const step = `listing releases of ${repository}, page ${page}`
  return withRetry(() =>
    withTimeout(step, 30_000, async signal => {
      const response = await fetch(
        `https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`,
        {
          signal,
          headers: {
            accept: 'application/vnd.github+json',
            'user-agent': 'opencove-packaged-smoke',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
        },
      )
      if (!response.ok) {
        throw httpFailure(step, response.status)
      }
      return response.json()
    }),
  )
}

async function downloadFile(url, target, step) {
  await withRetry(() =>
    withTimeout(step, 300_000, async signal => {
      const response = await fetch(url, {
        signal,
        headers: { 'user-agent': 'opencove-packaged-smoke' },
      })
      if (!response.ok || !response.body) {
        throw httpFailure(step, response.status)
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(target), { signal })
    }),
  )
}

/** --appimage-extract reads the squashfs itself, so it needs no FUSE. */
async function extractAppImage(appImagePath, extractDir) {
  await chmod(appImagePath, 0o755)
  await mkdir(extractDir, { recursive: true })
  const extracted = await run(appImagePath, ['--appimage-extract'], {
    cwd: extractDir,
    env: process.env,
    timeoutMs: 120_000,
  })
  if (extracted.code !== 0) {
    throw new Error(
      `${path.basename(appImagePath)} --appimage-extract exited ${extracted.code}: ${extracted.stderr.trim().slice(0, 300)}`,
    )
  }
}

async function addProject(cli, directory) {
  await mkdir(directory, { recursive: true })
  const project = await cli(['project', 'add', '--path', directory, '--name', 'smoke'])
  const spaceId = project?.defaultSpace?.id
  if (!spaceId) {
    throw new Error(
      `project add returned no default space: ${JSON.stringify(project).slice(0, 300)}`,
    )
  }
  return { projectId: project.id, spaceId }
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  const distDir = path.resolve(options.dist)
  // --work-dir keeps the scratch root where a mutation run can prepare it; it is never removed.
  const root = options.workDir
    ? path.resolve(options.workDir)
    : await mkdtemp(path.join(tmpdir(), 'opencove-packaged-smoke-'))
  await mkdir(root, { recursive: true })
  const currentTag = resolveCurrentTag({
    env: process.env,
    version: JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')).version,
  })
  try {
    const layout = resolvePackagedLayout({
      platform,
      arch,
      distDir,
      installRoot: path.join(root, 'install'),
      entries: await readdir(distDir),
    })
    const plan = planProfile({ platform, root: path.join(root, 'profile'), inherited: process.env })
    assertProfileIsSafeToUse({
      plan,
      ci: isCiEnabled(process.env),
      profileExists: existsSync(plan.userDataDir),
    })
    await mkdir(path.join(root, 'profile', 'home'), { recursive: true })
    if (layout.kind === 'installer') {
      await installOnWindows(layout)
    } else if (layout.kind === 'appimage') {
      log(`extracting ${layout.appImagePath}`)
      await extractAppImage(layout.appImagePath, layout.extractDir)
    }
    const cli = createCli({ layout, plan })
    const state = { app: null, spaceId: null }
    const checks = buildChecks({
      platform,
      previousRelease: options.previousRelease,
      probe: buildTerminalProbe({
        platform,
        left: 6 + (Date.now() % 7),
        right: 7 + (Date.now() % 5),
      }),
      token: `smoke-${Date.now().toString(36)}`,
      app: {
        launch: async label => {
          state.app = await launchApp({ layout, plan, label })
        },
        quit: () => quitApp(state.app),
      },
      cli,
      ensureSpace: async () => {
        state.spaceId ??= (await addProject(cli, path.join(root, 'project'))).spaceId
        return state.spaceId
      },
      until,
      runPreviousRelease: () => smokePreviousRelease({ root, layout, currentTag }),
    })
    if (checks.map(check => check.id).join() !== CHECK_IDS.join()) {
      throw new Error('the check definitions do not match CHECK_IDS')
    }

    const results = await runChecks(checks, {
      onResult: result => log(`${result.id}: ${result.status} - ${result.detail}`),
    })
    if (state.app) {
      await quitApp(state.app).catch(() => undefined)
    }
    const verdict = createVerdict(results)
    log(`done in ${Math.round((Date.now() - startedAt) / 1000)}s`)
    if (verdict.ok) {
      process.stdout.write(`${verdict.message}\n`)
    } else {
      process.stderr.write(`${verdict.message}\n`)
      process.exitCode = 1
    }
  } finally {
    if (!options.workDir) {
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/**
 * Data written by the previous published release opens in the new build. The old release is
 * driven with today's CLI flags; if it rejects one, the failure says so by name.
 */
async function smokePreviousRelease({ root, layout, currentTag }) {
  const selected = await selectPreviousReleaseFromPages({ fetchPage: fetchReleasePage, currentTag })
  if (!selected.found) {
    return { skipped: true, detail: `${selected.reason}; nothing to open` }
  }
  log(`downloading ${selected.assetName} (${selected.tag})`)
  const appImagePath = path.join(root, selected.assetName)
  await downloadFile(selected.url, appImagePath, `downloading ${selected.assetName}`)
  const extractDir = path.join(root, 'previous-app')
  await extractAppImage(appImagePath, extractDir)
  await rm(appImagePath, { force: true })
  const previousLayout = { kind: 'unpacked', ...appImageLayout(extractDir) }
  const previousPlan = planProfile({
    platform,
    root: path.join(root, 'previous-profile'),
    inherited: process.env,
  })
  await mkdir(path.join(root, 'previous-profile', 'home'), { recursive: true })
  const oldCli = createCli({ layout: previousLayout, plan: previousPlan })
  const previousCli = args =>
    oldCli(args).catch(error => {
      throw explainPreviousReleaseFailure(selected.tag, error)
    })
  const previousToken = `previous-smoke-${Date.now().toString(36)}`
  const apps = []
  try {
    apps.push(
      await launchApp({
        layout: previousLayout,
        plan: previousPlan,
        label: `the previous release ${selected.tag}`,
      }),
    )
    const { spaceId } = await addProject(previousCli, path.join(root, 'previous-project'))
    await previousCli([
      'node',
      'create',
      'note',
      '--space',
      spaceId,
      '--title',
      previousToken,
      '--text',
      previousToken,
    ])
    await quitApp(apps.pop())
    apps.push(
      await launchApp({
        layout,
        plan: previousPlan,
        label: 'the new build on the previous release profile',
      }),
    )
    const currentCli = createCli({ layout, plan: previousPlan })
    await until(`the node "${previousToken}" written by ${selected.tag}`, 40_000, async () =>
      JSON.stringify(await currentCli(['node', 'list', '--space', spaceId])).includes(
        previousToken,
      ),
    )
  } finally {
    for (const app of apps) {
      await quitApp(app).catch(() => undefined)
    }
  }
  return { detail: `the new build opened and read data written by ${selected.tag}` }
}

main()
  .catch(error => {
    process.stderr.write(
      `Packaged app smoke FAILED before the checks ran: ${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exitCode = 1
  })
  .finally(() => process.exit(process.exitCode ?? 0))
