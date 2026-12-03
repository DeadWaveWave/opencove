import os from 'node:os'
import { parseWindowsPtyMeta } from '../../../shared/terminal/windowsPtyMeta'
import type { TerminalWindowsPty } from '../../../shared/contracts/dto'

/**
 * The ConPTY description of the machine this process runs on, for the parser that mirrors a PTY here.
 * Electron reports the OS version itself; a plain Node worker reports it through `os.release()`.
 */
export function resolveRuntimeWindowsPty(): TerminalWindowsPty | null {
  const systemVersion =
    typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : os.release()
  return parseWindowsPtyMeta({ platform: process.platform, systemVersion })
}
