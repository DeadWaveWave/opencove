import type { UiLanguage } from '../../../contexts/settings/domain'
import { OpenCoveAppError } from '../../../shared/errors/appError'
import { readWorkerTooOld, workerTooOldText } from '../../../shared/errors/workerTooOldError'
import { LocalWorkerStartError } from '../worker/localWorkerStartAttempt'

export type StartupFailureChoice = 'retry' | 'openLogFolder' | 'quit'

export interface StartupFailureText {
  message: string
  detail: string
  buttons: Record<StartupFailureChoice, string>
}

interface Wording {
  message: string
  buttons: Record<StartupFailureChoice, string>
  workerTimeout: string
  workerExited: (error: LocalWorkerStartError) => string
  workerUnreachable: string
  workerOfAnotherOwner: string
  workerSaid: (message: string) => string
  log: (filePath: string) => string
}

const WORDING: Record<UiLanguage, Wording> = {
  en: {
    message: 'OpenCove could not start',
    buttons: { retry: 'Try again', openLogFolder: 'Open log folder', quit: 'Quit' },
    workerTimeout: 'The local Worker, which keeps your workspace, did not answer in time.',
    workerExited: ({ exitCode, exitSignal }) =>
      `The local Worker, which keeps your workspace, stopped while it was starting (${exitSignal ? `signal ${exitSignal}` : `exit code ${exitCode ?? 'unknown'}`}).`,
    workerUnreachable:
      'The local Worker, which keeps your workspace, started, but OpenCove could not connect to it.',
    workerOfAnotherOwner:
      'Another Worker is using this data folder, and OpenCove cannot connect to it: it is still ending, does not answer, or has another version. Wait a moment or stop it with "opencove worker stop", then try again.',
    workerSaid: message => `The Worker said: ${message}`,
    log: filePath => `Log: ${filePath}`,
  },
  'zh-CN': {
    message: 'OpenCove 无法启动',
    buttons: { retry: '重试', openLogFolder: '打开日志文件夹', quit: '退出' },
    workerTimeout: '保存工作区的本地 Worker 没有及时响应。',
    workerExited: ({ exitCode, exitSignal }) =>
      `保存工作区的本地 Worker 在启动过程中停止了（${exitSignal ? `信号 ${exitSignal}` : `退出码 ${exitCode ?? '未知'}`}）。`,
    workerUnreachable: '保存工作区的本地 Worker 已启动，但 OpenCove 无法连接到它。',
    workerOfAnotherOwner:
      '另一个 Worker 正在使用这个数据目录，OpenCove 无法连接到它：它可能还在退出、没有响应，或者版本不同。请稍等，或用“opencove worker stop”停止它，然后重试。',
    workerSaid: message => `Worker 的说明：${message}`,
    log: filePath => `日志：${filePath}`,
  },
}

/** A native dialog does not scroll: a longer text could push its buttons off the screen. */
const MAX_REASON_LENGTH = 600

function shorten(text: string): string {
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH)}…` : text
}

function describeReason(language: UiLanguage, error: unknown): string {
  const wording = WORDING[language]
  if (error instanceof LocalWorkerStartError) {
    const reason = {
      timeout: wording.workerTimeout,
      exited: wording.workerExited(error),
      unreachable: wording.workerUnreachable,
    }[error.kind]
    const workerMessage = error.workerMessage()
    return workerMessage ? `${reason}\n\n${wording.workerSaid(shorten(workerMessage))}` : reason
  }
  if (error instanceof OpenCoveAppError && error.code === 'worker.external_owner_unreachable') {
    return wording.workerOfAnotherOwner
  }
  const workerTooOld = readWorkerTooOld(error)
  if (workerTooOld) {
    return workerTooOldText(workerTooOld, language)
  }
  return shorten(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
}

export function startupFailureText(
  language: UiLanguage,
  error: unknown,
  logFilePath: string,
): StartupFailureText {
  const wording = WORDING[language]
  return {
    message: wording.message,
    detail: `${describeReason(language, error)}\n\n${wording.log(logFilePath)}`,
    buttons: wording.buttons,
  }
}
