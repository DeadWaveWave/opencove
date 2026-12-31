import { writeStreamRecord } from './streamOutput'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import {
  knownProfileDirectories,
  resolveAppDataDirectory,
  resolveDefaultProfileDirectory,
  type ProfileChannel,
} from '../../../shared/runtime/profileDirectories'
import { CliError } from './errors'
import { requireSupportedWorker } from './supportedWorker'
export interface CliIo {
  stdout: { write(text: string): unknown; isTTY?: boolean }
  stderr: { write(text: string): unknown; isTTY?: boolean }
  readonly outputCancelled?: boolean
  writeRecord?(text: string, signal: AbortSignal): Promise<void>
  readStdinText(): Promise<string>
  readTextFile(path: string): Promise<string>
  env: Record<string, string | undefined>
  fetch: typeof fetch
  now(): number
  signal?: AbortSignal
  dispose?(): void
  /** The channel's default profile, and the other known profiles (read only, for diagnostics). */
  defaultProfiles?(): { primary: string; others: string[] }
  isProcessAlive?(pid: number): boolean
  /** Runs before the first request of a command; a test without a Worker leaves it out. */
  requireSupportedWorker?: typeof requireSupportedWorker
}
/** `channel` is the CLI runtime's channel (`source` checkout → `dev`, installed → `stable`). */
export function createNodeCliIo(
  options: { channel?: ProfileChannel | (() => ProfileChannel) } = {},
): CliIo {
  const controller = new AbortController()
  let cancelledOutput = false
  const interrupt = () => controller.abort(new CliError('cli.interrupted', 130, 'Interrupted'))
  const terminate = () => controller.abort(new CliError('cli.terminated', 143, 'Terminated'))
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  return {
    signal: controller.signal,
    get outputCancelled() {
      return cancelledOutput
    },
    dispose: () => {
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', terminate)
    },
    async writeRecord(text, signal) {
      const cancelled = () => {
        cancelledOutput = true
      }
      signal.addEventListener('abort', cancelled, { once: true })
      if (signal.aborted) {
        cancelled()
      }
      try {
        await writeStreamRecord(process.stdout, text, signal)
      } finally {
        signal.removeEventListener('abort', cancelled)
      }
    },
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    fetch,
    now: Date.now,
    requireSupportedWorker,
    readTextFile: file => readFile(file, 'utf8'),
    readStdinText() {
      const signal = controller.signal
      const interrupted = () => new CliError('cli.interrupted', 130, 'Interrupted')
      if (signal.aborted) {
        return Promise.reject(interrupted())
      }
      const stdin = process.stdin
      return new Promise<string>((resolve, reject) => {
        const decoder = new StringDecoder('utf8')
        let text = ''
        const cleanup = () => {
          stdin.pause()
          stdin.off('data', onData)
          stdin.off('end', onEnd)
          stdin.off('error', onError)
          stdin.off('close', onClose)
          signal.removeEventListener('abort', onAbort)
        }
        const onData = (chunk: Buffer | string) => {
          text += decoder.write(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
        }
        const onEnd = () => {
          cleanup()
          resolve(text + decoder.end())
        }
        const onError = (error: Error) => {
          cleanup()
          reject(error)
        }
        const onClose = () => onError(new Error('Stdin closed before end of input'))
        const onAbort = () => onError(interrupted())
        stdin.on('data', onData)
        stdin.once('end', onEnd)
        stdin.once('error', onError)
        stdin.once('close', onClose)
        signal.addEventListener('abort', onAbort, { once: true })
        if (stdin.readableEnded) {
          onEnd()
        } else if (stdin.destroyed) {
          onClose()
        }
      })
    },
    defaultProfiles() {
      const appDataDirectory = resolveAppDataDirectory(process.platform, process.env, os.homedir())
      const primary = resolveDefaultProfileDirectory({
        channel:
          typeof options.channel === 'function' ? options.channel() : (options.channel ?? 'stable'),
        appDataDirectory,
        env: process.env,
      })
      return {
        primary,
        others: knownProfileDirectories(appDataDirectory).filter(profile => profile !== primary),
      }
    },
    isProcessAlive(pid) {
      if (!Number.isInteger(pid) || pid <= 0) {
        return false
      }
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        // EPERM means the process exists but belongs to another user or sandbox.
        return (error as NodeJS.ErrnoException).code === 'EPERM'
      }
    },
  }
}
