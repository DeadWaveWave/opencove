import type { Command, RenderSpec } from './command'
import { usage } from './errors'
import { shellWord } from './shellWord'
import { visibleText } from './visibleText'

/** The -o values besides the default JSON; a command offers one by declaring it on its render. */
export type OutputForm = 'table' | 'text'

/** -o table needs declared columns, -o text a declared text: one rule for every output form. */
export function offersOutputForm(spec: RenderSpec | undefined, form: OutputForm): boolean {
  return form === 'table' ? !!spec?.columns?.length : !!spec?.text
}

/** The command and the catalog it is refused against, for "-o <form> works on: …". */
export interface OutputFormCommand {
  path: readonly string[]
  commands: readonly Command[]
}

/** Options that shape the JSON result; -o text prints the text whole, so it takes none of them. */
const JSON_SHAPING = ['fields', 'limit', 'pretty'] as const

/** The caller's words without the named options (and their values), for a `next` that runs. */
function withoutOptions(argv: readonly string[], drop: readonly string[]): string {
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]
    if (word === '--') {
      words.push(...argv.slice(i))
      break
    }
    // -o text, -o=text and the attached -otext are all --output.
    const short = word.startsWith('-o') && !word.startsWith('--')
    const name = short ? 'output' : word.slice(2).split('=')[0]
    const attached = word.includes('=') || (short && word.length > 2)
    if (word.startsWith('-') && drop.includes(name)) {
      if (!attached && name !== 'pretty') {
        i++
      }
      continue
    }
    words.push(word)
  }
  return ['opencove', ...words.map(shellWord)].join(' ')
}

/** Refuse an -o form the command does not offer, or JSON options beside -o text, before connecting. */
export function validateOutputForm(
  options: Record<string, unknown>,
  spec: RenderSpec | undefined,
  argv: readonly string[] | undefined,
  command: OutputFormCommand | undefined,
) {
  const form = options.output
  if (form !== 'table' && form !== 'text') {
    return
  }
  const next = argv ? [withoutOptions(argv, ['output'])] : undefined
  if (!offersOutputForm(spec, form)) {
    const offering = command?.commands
      .filter(candidate => offersOutputForm(candidate.render, form))
      .map(candidate => candidate.path.join(' '))
    usage(
      `${command ? `"${command.path.join(' ')}"` : 'This command'} has no ${form} output` +
        (offering?.length ? `; -o ${form} works on: ${offering.join(', ')}.` : '.'),
      next ? undefined : `Omit -o ${form} to get the JSON result.`,
      next,
    )
  }
  const shaping = JSON_SHAPING.filter(key => options[key] !== undefined && options[key] !== false)
  if (form === 'text' && shaping.length) {
    usage(
      `-o text prints the text whole; ${shaping.map(key => `--${key}`).join(' and ')} shape${shaping.length > 1 ? '' : 's'} JSON only.`,
      undefined,
      argv ? [withoutOptions(argv, shaping)] : undefined,
    )
  }
}

/**
 * The declared text of a result: a trailing newline unless it is empty. A pipe gets it raw; a
 * terminal (`terminal`: stdout is a TTY) gets control characters as visible escapes.
 */
export function renderText(value: unknown, spec: RenderSpec, terminal = false): string {
  const text = spec.text?.(value)
  const joined = typeof text === 'string' ? text : (text ?? []).join('\n')
  const shown = terminal ? visibleText(joined, { keepLines: true }) : joined
  return !shown || shown.endsWith('\n') ? shown : shown + '\n'
}
