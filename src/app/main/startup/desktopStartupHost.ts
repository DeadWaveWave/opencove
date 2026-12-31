import { app, dialog, shell } from 'electron'
import { realpathSync } from 'node:fs'
import { dirname, sep } from 'node:path'
import { uiLanguageForLocale, type UiLanguage } from '../../../contexts/settings/domain'
import type { RuntimeDiagnosticsDetailValue } from '../../../shared/contracts/dto'
import { OpenCoveAppError } from '../../../shared/errors/appError'
import { errorEvidence } from '../../../shared/errors/systemErrorFields'
import {
  createMainRuntimeDiagnosticsLogger,
  resolveRuntimeDiagnosticsLogPath,
} from '../runtimeDiagnostics'
import { LocalWorkerStartError } from '../worker/localWorkerStartAttempt'
import type { DesktopStartupHost } from './desktopStartup'
import { startupFailureText, type StartupFailureChoice } from './startupFailureText'

const CHOICES: readonly StartupFailureChoice[] = ['retry', 'openLogFolder', 'quit']

/**
 * The user's own language setting is part of the document, which only a running Worker can give.
 * The language of the system is known without it.
 */
function resolveStartupFailureLanguage(): UiLanguage {
  return uiLanguageForLocale(app.getPreferredSystemLanguages()[0] ?? app.getLocale())
}

function startupFailureEvidence(error: unknown): Record<string, RuntimeDiagnosticsDetailValue> {
  return {
    ...errorEvidence(error),
    ...(error instanceof OpenCoveAppError ? { appErrorCode: error.code } : {}),
    ...(error instanceof LocalWorkerStartError
      ? {
          workerStart: error.kind,
          workerExitCode: error.exitCode,
          workerExitSignal: error.exitSignal,
        }
      : {}),
  }
}

/**
 * The AppImage file this process runs from, or null. A terminal inside another AppImage passes that
 * app's variables on, so they count only when the running program is in the mount they name.
 */
function resolveOwnAppImagePath(): string | null {
  const { APPIMAGE: appImage, APPDIR: mount } = process.env
  if (!appImage || !mount) {
    return null
  }
  try {
    return process.execPath.startsWith(`${realpathSync(mount)}${sep}`) ? appImage : null
  } catch {
    return null
  }
}

function writeStderr(text: string): void {
  process.stderr.write(`[opencove] ${text}\n`)
}

export function createDesktopStartupHost(options: {
  isQuitting: () => boolean
  abandonStart: () => Promise<void>
}): DesktopStartupHost {
  const logger = createMainRuntimeDiagnosticsLogger('main-app')
  return {
    isTest: process.env['NODE_ENV'] === 'test',
    isQuitting: options.isQuitting,
    whenReady: async () => await app.whenReady(),
    watchUncaughtErrors: listener => {
      process.on('uncaughtException', listener)
      return () => process.off('uncaughtException', listener)
    },
    logFailure: error => {
      logger.error('startup-failed', 'OpenCove could not start.', {
        ...startupFailureEvidence(error),
        ready: app.isReady(),
        quitting: options.isQuitting(),
      })
    },
    writeError: writeStderr,
    abandonStart: options.abandonStart,
    askUser: async (error, signal) => {
      const text = startupFailureText(
        resolveStartupFailureLanguage(),
        error,
        resolveRuntimeDiagnosticsLogPath(),
      )
      // macOS only: an app without a window is not in front, so neither is its dialog.
      app.focus({ steal: true })
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: 'OpenCove',
        message: text.message,
        detail: text.detail,
        buttons: CHOICES.map(choice => text.buttons[choice]),
        defaultId: CHOICES.indexOf('retry'),
        cancelId: CHOICES.indexOf('quit'),
        noLink: true,
        signal,
      })
      return CHOICES[response] ?? 'quit'
    },
    openLogFolder: () => {
      void shell.openPath(dirname(resolveRuntimeDiagnosticsLogPath())).then(problem => {
        if (problem) {
          writeStderr(`the log folder did not open: ${problem}`)
        }
      })
    },
    relaunchAfterExit: () => {
      // The program file of a running AppImage is in a mount that ends with this process. With an
      // `execPath` of its own, Electron no longer adds the arguments by itself.
      const appImage = resolveOwnAppImagePath()
      app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined)
    },
    exit: code => app.exit(code),
  }
}
