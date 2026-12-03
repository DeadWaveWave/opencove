import type { TerminalWindowsPty } from '../../shared/contracts/dto'
import { parseWindowsPtyMeta } from '../../shared/terminal/windowsPtyMeta'

export function resolveWindowsPtyMeta(): TerminalWindowsPty | null {
  return parseWindowsPtyMeta({
    platform: process.platform,
    systemVersion: typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '',
  })
}
