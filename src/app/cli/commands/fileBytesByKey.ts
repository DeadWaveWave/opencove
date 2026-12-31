import { constants } from 'node:buffer'
import type { ReadFileBytesResult } from '../../../shared/contracts/dto'
import type { CommandContext } from '../core/command'
import { opencoveLine } from '../core/choiceCorrections'
import { usage } from '../core/errors'
import { setOption } from '../core/wordEdits'

/** The characters that `JSON.stringify(result)` needs with one key per byte: `"17":255,`. */
export function byKeyLength(result: ReadFileBytesResult, pretty: boolean): number {
  const { bytes } = result
  const count = bytes.length
  let digits = 2 * count
  for (let first = 10; first < count; first *= 10) {
    digits += count - first
  }
  for (const byte of bytes) {
    digits += byte > 99 ? 2 : byte > 9 ? 1 : 0
  }
  // Around each pair two quotes, a colon and, but for the last, a comma; pretty adds a space after
  // the colon and a line of four spaces of indent.
  const pairs = digits + count * (pretty ? 10 : 4) - (count ? 1 : 0)
  const around = JSON.stringify({ ...result, bytes: {} }, null, pretty ? 2 : undefined).length
  return around + pairs + (pretty && count ? 3 : 0)
}

/** Refuses a file whose text no string can hold, before half a minute goes into writing it. */
export function refuseTooLongByKey(ctx: CommandContext, result: ReadFileBytesResult): void {
  const length = byKeyLength(result, ctx.options.pretty === true)
  if (length < constants.MAX_STRING_LENGTH) {
    return
  }
  const words = [...(ctx.argv ?? [])]
  setOption(words, 'bytes', 'base64')
  usage(
    `The file has ${(result.bytes.length / 1e6).toFixed(1)} MB, which is too much to print with one JSON key per byte. Use --bytes base64.`,
    'It prints the bytes as base64, for every file the Worker reads.',
    ctx.argv ? [opencoveLine(words)] : undefined,
  )
}
