import { decodeShellWords } from '../../../shared/utils/shellCommand'
import type { CliError } from './errors'
import type { CliIo } from './io'

/**
 * The caller's environment with nothing outside the CLI behind it: no Worker, no file, no stdin
 * and no output. A line checked through it can only meet the CLI's own rules; `asked` tells that
 * it went on to ask for something outside, which those rules had therefore let through.
 */
export function closedIo(io: CliIo): { io: CliIo; asked(): boolean } {
  let asked = false
  const outside = async (): Promise<never> => {
    asked = true
    throw new Error('Nothing outside the CLI is read while a line is checked.')
  }
  const silent = { write: () => undefined }
  return {
    io: {
      stdout: silent,
      stderr: silent,
      readStdinText: outside,
      readTextFile: outside,
      env: io.env,
      fetch: outside as unknown as typeof fetch,
      now: () => io.now(),
    },
    asked: () => asked,
  }
}

/** What the CLI answers a line it refuses, and the help of the command that line names. */
export interface LineRefusal {
  message: string
  help?: string
}

type RefusalOf = (words: readonly string[]) => Promise<LineRefusal | undefined>

/** The lines the CLI takes, and the first one it refuses. */
async function accepted(
  lines: readonly string[],
  refusalOf: RefusalOf,
): Promise<{ kept: string[]; refused?: LineRefusal & { line: string } }> {
  const kept: string[] = []
  let refused: (LineRefusal & { line: string }) | undefined
  for (const line of lines) {
    const words = decodeShellWords(line)
    // eslint-disable-next-line no-await-in-loop -- a few lines, checked in the order they are printed
    const refusal = words?.[0] === 'opencove' ? await refusalOf(words) : undefined
    if (refusal === undefined) {
      kept.push(line)
    } else {
      refused ??= { ...refusal, line }
    }
  }
  return { kept, refused }
}

/**
 * A `next` is a complete command. Before an answer is printed, every `opencove` line it offers
 * (the CLI's own `next` and the Worker's, in details) is put through everything a run of that
 * line settles before it connects, in the caller's environment. A line the CLI itself would
 * refuse is not offered as `next`: a correction of a line that lacks something else, or a command
 * that needs a scope the caller's environment does not give. When no line is left, `next` is the
 * help of the command the first such line names, and the hint shows that line and what it would
 * be answered with, so the caller reads what is still missing in the same answer. `render`
 * writes a line for the caller's shell. The error is changed in place: what it remembers about
 * its details stays with it.
 */
export async function withAcceptedNext(
  error: CliError,
  refusalOf: RefusalOf,
  render: (line: string) => string,
): Promise<CliError> {
  if (error.next?.length) {
    const { kept, refused } = await accepted(error.next, refusalOf)
    if (refused) {
      error.next = kept.length ? kept : refused.help ? [refused.help] : undefined
      if (!kept.length) {
        const reason = `The command for that, ${render(refused.line)}, would be refused as written: ${refused.message}`
        // A hint that only introduces the next command no longer describes what `next` holds.
        error.hint =
          error.hint && !/\bnext command/i.test(error.hint) ? `${error.hint} ${reason}` : reason
      }
    }
  }
  const details = error.details
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const record = details as { next?: unknown }
    if (Array.isArray(record.next) && record.next.every(item => typeof item === 'string')) {
      record.next = (await accepted(record.next as string[], refusalOf)).kept
    }
  }
  return error
}
