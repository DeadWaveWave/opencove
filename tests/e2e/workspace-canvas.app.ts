import { createIsolatedProcessEnv } from '../../scripts/lib/isolatedProcessEnvironment.mjs'
import {
  _electron as electron,
  test,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test'
import { once } from 'node:events'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'path'
import {
  captureElectronCrashDumps,
  captureElectronProcessDiagnostics,
} from './electron-process-diagnostics'
import { resolveElectronCoreLimitLaunch } from './electron-core-limit'
import { createTestUserDataDir } from './workspace-canvas.testUtils'

type ProcessDiagnostics = ReturnType<typeof captureElectronProcessDiagnostics>

export type LaunchedApp = {
  electronApp: ElectronApplication
  window: Page
  /** Everything the app wrote to stdout/stderr since launch (retained tail), for log evidence. */
  readProcessOutput: () => string
}
const electronAppPath = path.resolve(__dirname, '../../')
const testAgentStubScriptPath = path.resolve(__dirname, '../../scripts/test-agent-session-stub.mjs')
const testWorkspacePath = path.resolve(__dirname, '../../')
type E2EWindowMode = 'inactive' | 'offscreen' | 'hidden'
type E2EVideoOptions = NonNullable<Parameters<typeof electron.launch>[0]>['recordVideo']
const E2E_APP_LAUNCH_TIMEOUT_MS = 45_000
const E2E_APP_CLOSE_TIMEOUT_MS = 5_000
const E2E_APP_FORCE_KILL_TIMEOUT_MS = 10_000
const E2E_APP_FORCE_KILL_POLL_MS = 50
const E2E_USER_DATA_DIR_CLEANUP_RETRY_DELAY_MS = 100
const E2E_USER_DATA_DIR_CLEANUP_MAX_ATTEMPTS = 6

function copyDefinedEnv(
  source: Record<string, string | undefined> | NodeJS.ProcessEnv,
): Record<string, string> {
  const next: Record<string, string> = {}

  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string') {
      next[key] = value
    }
  }

  return next
}

/** The global setup starts one Xvfb per worker slot where the host cannot provide the display. */
function resolveWorkerDisplay(): string | undefined {
  const displays = process.env['OPENCOVE_E2E_DISPLAYS']?.split(',').filter(Boolean)
  if (!displays?.length) {
    return undefined
  }
  const display = displays[Number(process.env['TEST_PARALLEL_INDEX'] ?? 0)]
  if (!display) {
    throw new Error(`[e2e] No X display for worker ${process.env['TEST_PARALLEL_INDEX']}.`)
  }
  return display
}

const INITIAL_E2E_PROCESS_ENV = (() => {
  const env = copyDefinedEnv(createIsolatedProcessEnv())
  const workerDisplay = resolveWorkerDisplay()
  if (workerDisplay) {
    // Every child of this worker (the apps, the CLI, browsers) inherits the worker's own display.
    env['DISPLAY'] = workerDisplay
    process.env['DISPLAY'] = workerDisplay
  }
  // When running Playwright from inside Electron/GUI environments, macOS can inherit a
  // `__CFBundleIdentifier` override that breaks launching the Electron binary (SIGABRT in
  // `_RegisterApplication`). Ensure the child Electron uses its own bundle id.
  delete env['__CFBundleIdentifier']
  // Some dev shells export `ELECTRON_RUN_AS_NODE=1` for Electron tooling; Playwright needs to launch
  // the real Electron runtime (Chromium flags such as `--remote-debugging-port` must be accepted).
  delete env['ELECTRON_RUN_AS_NODE']
  return env
})()

function isTruthyEnv(rawValue: string | undefined): boolean {
  if (!rawValue) {
    return false
  }

  return rawValue === '1' || rawValue.toLowerCase() === 'true'
}

function shouldPipeElectronLogs(): boolean {
  return isTruthyEnv(process.env['OPENCOVE_E2E_PIPE_ELECTRON_LOGS'])
}

function isRetryableLaunchError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes('Process failed to launch') ||
    message.includes('electronApplication.firstWindow') ||
    message.toLowerCase().includes('timeout') ||
    message.includes('SIGABRT') ||
    message.includes('SIGSEGV') ||
    message.includes('Target page, context or browser has been closed')
  )
}

function parseWindowMode(rawValue: string | undefined): E2EWindowMode | null {
  if (!rawValue) {
    return null
  }

  const normalized = rawValue.trim().toLowerCase()
  if (normalized === 'normal') {
    throw new Error(
      '[e2e] OPENCOVE_E2E_WINDOW_MODE=normal is not allowed because it steals OS focus. Use offscreen/inactive/hidden instead.',
    )
  }

  if (normalized === 'inactive' || normalized === 'offscreen' || normalized === 'hidden') {
    return normalized
  }

  return null
}

function resolveLaunchModes(windowMode?: E2EWindowMode): E2EWindowMode[] {
  const requestedMode =
    windowMode ?? parseWindowMode(process.env['OPENCOVE_E2E_WINDOW_MODE']) ?? 'offscreen'

  if (isTruthyEnv(process.env['OPENCOVE_E2E_DISABLE_CRASH_FALLBACK'])) {
    return [requestedMode]
  }

  const candidates: E2EWindowMode[] = [requestedMode]

  if (requestedMode === 'hidden') {
    candidates.push('offscreen', 'inactive')
  } else if (requestedMode === 'offscreen') {
    candidates.push('inactive')
  }

  return [...new Set(candidates)]
}

function shouldDisableElectronSandboxForLinuxCi(): boolean {
  return process.platform === 'linux' && isTruthyEnv(process.env['CI'])
}

function resolveElectronLaunchArgs({
  deviceScaleFactor,
  softwareWebgl = false,
  fakeMediaDevices = false,
}: {
  deviceScaleFactor?: number
  softwareWebgl?: boolean
  fakeMediaDevices?: boolean
} = {}): string[] {
  const chromiumArgs = [
    ...(shouldDisableElectronSandboxForLinuxCi()
      ? ['--no-sandbox', '--disable-dev-shm-usage']
      : []),
    ...(typeof deviceScaleFactor === 'number' &&
    Number.isFinite(deviceScaleFactor) &&
    deviceScaleFactor > 0
      ? [`--force-device-scale-factor=${deviceScaleFactor}`]
      : []),
    ...((softwareWebgl || isTruthyEnv(process.env['OPENCOVE_E2E_SOFTWARE_WEBGL'])) &&
    process.platform === 'linux'
      ? ['--enable-unsafe-swiftshader']
      : []),
    ...(fakeMediaDevices ? ['--use-fake-device-for-media-stream'] : []),
  ]

  return [...chromiumArgs, electronAppPath]
}

async function delay(ms: number): Promise<void> {
  await new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

function isRetryableUserDataCleanupError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'EBUSY' || code === 'EPERM' || code === 'ENOTEMPTY'
}

async function cleanupUserDataDirWithRetry(userDataDir: string, attempt = 1): Promise<void> {
  try {
    await rm(userDataDir, { recursive: true, force: true })
  } catch (error) {
    const isRetryableCleanupError = isRetryableUserDataCleanupError(error)
    const shouldRetry = isRetryableCleanupError && attempt < E2E_USER_DATA_DIR_CLEANUP_MAX_ATTEMPTS

    if (!shouldRetry) {
      if (isRetryableCleanupError) {
        // Chromium (and external tools invoked by the app) can release/shared-memory artifacts after
        // Electron has already exited, and some tools may still write into the temp config directory
        // during shutdown. Each E2E run gets a unique temp dir, so a final cleanup miss is
        // preferable to a false test failure.
        process.stderr.write(
          `[e2e] Skipping locked userData cleanup for ${userDataDir}: ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        )
        return
      }

      throw error
    }

    await delay(E2E_USER_DATA_DIR_CLEANUP_RETRY_DELAY_MS * attempt)
    await cleanupUserDataDirWithRetry(userDataDir, attempt + 1)
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== 'ESRCH'
  }
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<void> {
  if (!isProcessAlive(pid) || timeoutMs <= 0) {
    return
  }

  const nextDelayMs = Math.min(E2E_APP_FORCE_KILL_POLL_MS, timeoutMs)
  await delay(nextDelayMs)
  await waitForProcessExit(pid, timeoutMs - nextDelayMs)
}

async function waitForChildProcessExit(
  appProcess: ReturnType<ElectronApplication['process']>,
  timeoutMs: number,
): Promise<void> {
  if (!appProcess || appProcess.exitCode !== null || timeoutMs <= 0) {
    return
  }

  await Promise.race([
    once(appProcess, 'exit').then(() => undefined),
    once(appProcess, 'close').then(() => undefined),
    delay(timeoutMs),
  ]).catch(() => undefined)
}

async function closeElectronAppAndCleanup(
  electronApp: ElectronApplication,
  appProcess: ReturnType<ElectronApplication['process']>,
  originalClose: () => Promise<void>,
  userDataDir: string,
  cleanupUserDataDir: boolean,
  diagnostics: ProcessDiagnostics,
  testInfo: TestInfo,
  attachCrashDumps: Awaited<ReturnType<typeof captureElectronCrashDumps>>,
): Promise<void> {
  const appPid = typeof appProcess.pid === 'number' && appProcess.pid > 0 ? appProcess.pid : null
  const childHasExited = (): boolean =>
    appProcess.exitCode !== null || appProcess.signalCode !== null
  const closeEventPromise = childHasExited()
    ? Promise.resolve()
    : Promise.resolve()
        .then(() => electronApp.waitForEvent('close', { timeout: E2E_APP_CLOSE_TIMEOUT_MS }))
        .then(() => undefined)
        .catch(() => undefined)
  const closeAttemptPromise = Promise.resolve()
    .then(originalClose)
    .then(() => undefined)
    .catch(() => undefined)

  try {
    await Promise.race([
      Promise.all([closeAttemptPromise, closeEventPromise]),
      delay(E2E_APP_CLOSE_TIMEOUT_MS),
    ])
  } finally {
    if (appPid !== null && !childHasExited() && isProcessAlive(appPid)) {
      try {
        appProcess.kill('SIGKILL')
      } catch {
        // ignore force-kill failures
      }

      await waitForChildProcessExit(appProcess, E2E_APP_FORCE_KILL_TIMEOUT_MS)

      if (!childHasExited() && isProcessAlive(appPid)) {
        try {
          process.kill(appPid, 'SIGKILL')
        } catch {
          // ignore force-kill failures
        }

        await waitForProcessExit(appPid, E2E_APP_FORCE_KILL_TIMEOUT_MS).catch(() => undefined)
      }
    }

    // Give Playwright a moment to tear down the transport, but never hang close.
    await Promise.race([closeAttemptPromise, delay(500)]).catch(() => undefined)
    await Promise.race([closeEventPromise, delay(500)]).catch(() => undefined)

    try {
      await diagnostics.finish()
      // Save before deleting userData, even when a failing test is still inside its finally block.
      // A module-level afterEach only belongs to the first spec importing this cached helper.
      const outputPath = testInfo.outputPath(`electron-process-diagnostics-${appPid}.log`)
      await mkdir(path.dirname(outputPath), { recursive: true })
      await writeFile(outputPath, diagnostics.text())
      await testInfo.attach('electron-process-diagnostics', {
        path: outputPath,
        contentType: 'text/plain',
      })
    } finally {
      try {
        // close() often runs in finally before Playwright marks the test failed.
        // Retain every new dump, including intentional recovery-test crashes.
        await attachCrashDumps(testInfo, appPid)
      } finally {
        if (cleanupUserDataDir) {
          await cleanupUserDataDirWithRetry(userDataDir)
        }
      }
    }
  }
}

async function prepareAppProfileDirectories(userDataDir: string): Promise<void> {
  const profileDirectories = ['home', 'config', 'cache', 'runtime']
  for (const name of profileDirectories) {
    await mkdir(path.join(userDataDir, name), {
      recursive: true,
      ...(name === 'runtime' ? { mode: 0o700 } : {}),
    })
  }
}

/** The environment `launchApp` gives Electron; a test that spawns the app itself must use the same. */
export function resolveAppLaunchEnvironment(options: {
  userDataDir: string
  launchMode: E2EWindowMode
  env?: Record<string, string | undefined>
}): Record<string, string> {
  const { userDataDir } = options
  const testHomeDir = path.join(userDataDir, 'home')
  return {
    ...INITIAL_E2E_PROCESS_ENV,
    NODE_ENV: 'test',
    HOME: testHomeDir,
    USERPROFILE: testHomeDir,
    XDG_CONFIG_HOME: path.join(userDataDir, 'config'),
    XDG_CACHE_HOME: path.join(userDataDir, 'cache'),
    XDG_RUNTIME_DIR: path.join(userDataDir, 'runtime'),
    OPENCOVE_TEST_WORKSPACE: testWorkspacePath,
    OPENCOVE_TEST_USER_DATA_DIR: userDataDir,
    OPENCOVE_TEST_AGENT_STUB_SCRIPT: testAgentStubScriptPath,
    OPENCOVE_TEST_NODE_EXECUTABLE: process.execPath,
    OPENCOVE_TEST_CLAUDE_HOOK_INSTALL_FAILURE: '1',
    OPENCOVE_E2E_WINDOW_MODE: options.launchMode,
    ...(shouldDisableElectronSandboxForLinuxCi() ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
    ...copyDefinedEnv(options.env ?? {}),
  }
}

/**
 * Arguments for spawning the app directly (the Electron binary comes from `require('electron')`).
 * Playwright's own launch turns the Chromium sandbox off; without it Electron refuses to start as
 * root, the user of most containers.
 */
export function resolveAppLaunchArguments(): string[] {
  const args = resolveElectronLaunchArgs()
  const needsFlag = process.platform === 'linux' && process.getuid?.() === 0
  return needsFlag && !args.includes('--no-sandbox') ? ['--no-sandbox', ...args] : args
}

async function launchAppInMode(
  launchMode: E2EWindowMode,
  options: {
    env?: Record<string, string | undefined>
    disableLinuxCoreDumps?: boolean
    userDataDir?: string
    cleanupUserDataDir?: boolean
    deviceScaleFactor?: number
    softwareWebgl?: boolean
    fakeMediaDevices?: boolean
    recordVideo?: E2EVideoOptions
  } = {},
  attempt = 0,
): Promise<LaunchedApp> {
  const userDataDir = options.userDataDir ?? (await createTestUserDataDir())
  // The complete launch owns the profile until an app is ready. Failed attempts
  // must close their processes without deleting state needed by the next attempt.
  let cleanupUserDataDir = false
  await prepareAppProfileDirectories(userDataDir)
  let electronApp: ElectronApplication | null = null
  const attachCrashDumps = await captureElectronCrashDumps(userDataDir)

  try {
    const envOverrides = copyDefinedEnv(options.env ?? {})
    const coreLimitLaunch = resolveElectronCoreLimitLaunch(options.disableLinuxCoreDumps ?? false)

    electronApp = await electron.launch({
      timeout: E2E_APP_LAUNCH_TIMEOUT_MS,
      executablePath: coreLimitLaunch?.executablePath,
      args: resolveElectronLaunchArgs(options),
      recordVideo: options.recordVideo,
      env: {
        ...resolveAppLaunchEnvironment({ userDataDir, launchMode, env: envOverrides }),
        ...coreLimitLaunch?.env,
      },
    })

    // process() resolves through Playwright's connection and can throw once disconnected.
    // Retain the owned child while the connection is live, just like the diagnostic collector.
    const appProcess = electronApp.process()
    const diagnostics = captureElectronProcessDiagnostics(
      appProcess,
      userDataDir,
      shouldPipeElectronLogs(),
    )
    const testInfo = test.info()

    const originalClose = electronApp.close.bind(electronApp)
    let closePromise: Promise<void> | null = null
    ;(electronApp as unknown as { close: () => Promise<void> }).close = async () => {
      closePromise ??= closeElectronAppAndCleanup(
        electronApp,
        appProcess,
        originalClose,
        userDataDir,
        cleanupUserDataDir,
        diagnostics,
        testInfo,
        attachCrashDumps,
      ).catch(error => {
        // Tests usually close in finally, before Playwright records their primary error.
        // Keep that error intact even if retaining the attachment or deleting the profile fails.
        process.stderr.write(
          `[e2e] Electron cleanup failed: ${String(error)}\n${diagnostics.text()}\n`,
        )
      })
      return await closePromise
    }

    const window = await electronApp.firstWindow()
    await window.waitForLoadState('domcontentloaded')
    await window.waitForFunction(
      () => typeof globalThis.window.opencoveApi?.controlSurface?.invoke === 'function',
    )
    cleanupUserDataDir = options.cleanupUserDataDir ?? true
    return { electronApp, window, readProcessOutput: () => diagnostics.text() }
  } catch (error) {
    if (electronApp) {
      await electronApp.close().catch(() => undefined)
    } else {
      await attachCrashDumps(test.info(), null).catch(attachmentError => {
        process.stderr.write(`[e2e] Crash dump attachment failed: ${String(attachmentError)}\n`)
      })
    }

    const shouldRetryCurrentMode = isRetryableLaunchError(error) && attempt < 1
    if (shouldRetryCurrentMode) {
      await delay(250)
      return await launchAppInMode(launchMode, options, attempt + 1)
    }

    throw error
  }
}

async function launchAppWithModes(
  launchModes: E2EWindowMode[],
  options: {
    env?: Record<string, string | undefined>
    disableLinuxCoreDumps?: boolean
    userDataDir?: string
    cleanupUserDataDir?: boolean
    deviceScaleFactor?: number
    softwareWebgl?: boolean
    fakeMediaDevices?: boolean
    recordVideo?: E2EVideoOptions
  } = {},
  index = 0,
): Promise<LaunchedApp> {
  const launchMode = launchModes[index]
  if (!launchMode) {
    throw new Error('No E2E window mode available for Electron launch')
  }

  try {
    return await launchAppInMode(launchMode, options)
  } catch (error) {
    if (index >= launchModes.length - 1) {
      throw error
    }

    return await launchAppWithModes(launchModes, options, index + 1)
  }
}

export async function launchApp(options?: {
  windowMode?: E2EWindowMode
  disableLinuxCoreDumps?: boolean
  env?: Record<string, string | undefined>
  userDataDir?: string
  cleanupUserDataDir?: boolean
  deviceScaleFactor?: number
  /** WebGL2 without a GPU, for terminal rendering: Linux runners otherwise fall back to DOM. */
  softwareWebgl?: boolean
  /** A camera and a microphone on a machine that has none; without them a page is not asked for. */
  fakeMediaDevices?: boolean
  recordVideo?: E2EVideoOptions
}): Promise<LaunchedApp> {
  const launchModes = resolveLaunchModes(options?.windowMode)
  const userDataDir = options?.userDataDir ?? (await createTestUserDataDir())
  try {
    return await launchAppWithModes(launchModes, { ...options, userDataDir })
  } catch (error) {
    if (options?.cleanupUserDataDir ?? true) {
      await cleanupUserDataDirWithRetry(userDataDir)
    }
    throw error
  }
}
