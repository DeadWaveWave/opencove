import type { AgentLaunchMode } from '../../../../../shared/contracts/dto'

/**
 * How a user-typed `agy` command line is treated, read the way agy 1.5.32 reads it: Go's standard
 * `flag` package, which stops at the first non-flag argument (a subcommand) or after `--`.
 *
 * Only a plain interactive session is adopted. Anything else (a subcommand, a headless or Web UI
 * mode, help, or a line this table cannot read) runs exactly as typed.
 */
export type AntigravityInvocationArguments =
  | { readonly kind: 'passthrough' }
  | {
      readonly kind: 'interactive'
      readonly launchMode: AgentLaunchMode
      readonly expectedResumeSessionId: string | null
      /** The user chose this session's settings; ours could not be merged without replacing them. */
      readonly userSettings: boolean
    }

type FlagRole = 'value' | 'switch' | 'resume' | 'continue' | 'settings' | 'notInteractive'

// `agy --help` of 1.5.32. Go accepts one or two dashes for every name.
const FLAG_ROLES: ReadonlyMap<string, FlagRole> = new Map([
  ['add-dir', 'value'],
  ['agent', 'value'],
  ['c', 'continue'],
  ['continue', 'continue'],
  ['conversation', 'resume'],
  ['r', 'resume'],
  ['resume', 'resume'],
  ['dangerously-skip-permissions', 'switch'],
  ['disable-slash-commands', 'switch'],
  ['effort', 'value'],
  ['hub', 'notInteractive'],
  ['hub-port', 'value'],
  ['i', 'value'],
  ['prompt-interactive', 'value'],
  ['input-format', 'value'],
  ['json-schema', 'value'],
  ['log-file', 'value'],
  ['mode', 'value'],
  ['model', 'value'],
  ['new-project', 'switch'],
  ['output-format', 'value'],
  ['p', 'notInteractive'],
  ['print', 'notInteractive'],
  ['prompt', 'notInteractive'],
  ['print-timeout', 'value'],
  ['project', 'value'],
  ['remote-agent', 'switch'],
  ['remote-control', 'switch'],
  ['sandbox', 'switch'],
  ['settings', 'settings'],
])

const PASSTHROUGH: AntigravityInvocationArguments = { kind: 'passthrough' }

export function resolveAntigravityInvocationArguments(
  args: readonly string[],
): AntigravityInvocationArguments {
  let launchMode: AgentLaunchMode = 'new'
  let expectedResumeSessionId: string | null = null
  let userSettings = false
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!
    if (argument === '--') {
      // Go stops here; whatever follows is positional, and agy reads a positional as a subcommand.
      return index === args.length - 1
        ? { kind: 'interactive', launchMode, expectedResumeSessionId, userSettings }
        : PASSTHROUGH
    }
    if (argument.length < 2 || !argument.startsWith('-')) {
      return PASSTHROUGH
    }
    const body = argument.slice(argument.startsWith('--') ? 2 : 1)
    if (body.length === 0 || body.startsWith('-') || body.startsWith('=')) {
      return PASSTHROUGH
    }
    const equals = body.indexOf('=', 1)
    const name = equals > 0 ? body.slice(0, equals) : body
    const inline = equals > 0 ? body.slice(equals + 1) : null
    const role = FLAG_ROLES.get(name)
    if (!role || role === 'notInteractive') {
      return PASSTHROUGH
    }
    if (role === 'switch' || role === 'continue') {
      const enabled = inline === null ? true : parseGoBool(inline)
      if (enabled === null) {
        return PASSTHROUGH
      }
      if (role === 'continue' && enabled) {
        launchMode = 'resume'
      }
      continue
    }
    let value = inline
    if (value === null) {
      if (index + 1 >= args.length) {
        return PASSTHROUGH
      }
      index += 1
      value = args[index]!
    }
    if (role === 'resume') {
      launchMode = 'resume'
      // Conversation ids are UUIDs, which the relay reports in lowercase.
      expectedResumeSessionId = value.trim().toLowerCase() || null
    } else if (role === 'settings') {
      userSettings = true
    }
  }
  return { kind: 'interactive', launchMode, expectedResumeSessionId, userSettings }
}

// strconv.ParseBool, which Go's flag package uses for `--name=value` on a boolean flag.
function parseGoBool(value: string): boolean | null {
  if (['1', 't', 'T', 'TRUE', 'true', 'True'].includes(value)) {
    return true
  }
  if (['0', 'f', 'F', 'FALSE', 'false', 'False'].includes(value)) {
    return false
  }
  return null
}
