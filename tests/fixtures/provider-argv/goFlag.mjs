// Port of Go's standard `flag.FlagSet.parseOne` (go/src/flag/flag.go), the parser the Antigravity
// CLI (agy 1.5.32) uses: its binary carries the package's own errors ("flag provided but not
// defined", "flag needs an argument", "bad flag syntax"). Parsing stops at the first non-flag
// argument or after "--"; agy then dispatches its first positional argument as a subcommand.

// Only the flags the planner emits, and their kind, verified against `agy --help` and real runs.
const ANTIGRAVITY_FLAGS = new Map([
  ['conversation', 'string'],
  ['dangerously-skip-permissions', 'bool'],
  ['model', 'string'],
  ['prompt-interactive', 'string'],
  ['settings', 'string'],
])

// Every flag `agy --help` lists. Kinds are read from the help text: a flag that takes no value is
// documented as a switch. --print and --prompt are left out: their kind is not documented, and a
// terminal invocation that names them runs as typed either way.
export const ANTIGRAVITY_HELP_FLAGS = new Map([
  ...ANTIGRAVITY_FLAGS,
  ['add-dir', 'string'],
  ['agent', 'string'],
  ['c', 'bool'],
  ['continue', 'bool'],
  ['disable-slash-commands', 'bool'],
  ['effort', 'string'],
  ['hub', 'bool'],
  ['hub-port', 'string'],
  ['i', 'string'],
  ['input-format', 'string'],
  ['json-schema', 'string'],
  ['log-file', 'string'],
  ['mode', 'string'],
  ['new-project', 'bool'],
  ['output-format', 'string'],
  ['print-timeout', 'string'],
  ['project', 'string'],
  ['r', 'string'],
  ['remote-agent', 'bool'],
  ['remote-control', 'bool'],
  ['resume', 'string'],
  ['sandbox', 'bool'],
])

const ANTIGRAVITY_SUBCOMMANDS = new Set([
  'acp',
  'agent',
  'agents',
  'changelog',
  'conversations',
  'help',
  'install',
  'login',
  'logout',
  'mcp',
  'mic-serve',
  'models',
  'plugin',
  'plugins',
  'remote-control',
  'update',
  'usage',
])

export function parseGoFlags(args, formal = ANTIGRAVITY_FLAGS) {
  const values = {}
  let rest = [...args]
  for (;;) {
    if (rest.length === 0) {
      break
    }
    const s = rest[0]
    if (s.length < 2 || s[0] !== '-') {
      break
    }
    let numMinuses = 1
    if (s[1] === '-') {
      numMinuses += 1
      if (s.length === 2) {
        rest = rest.slice(1)
        break
      }
    }
    let name = s.slice(numMinuses)
    if (name.length === 0 || name[0] === '-' || name[0] === '=') {
      throw new Error(`bad flag syntax: ${s}`)
    }
    rest = rest.slice(1)
    let hasValue = false
    let value = ''
    const equals = name.indexOf('=', 1)
    if (equals > 0) {
      value = name.slice(equals + 1)
      hasValue = true
      name = name.slice(0, equals)
    }
    const kind = formal.get(name)
    if (!kind) {
      throw new Error(
        name === 'help' || name === 'h'
          ? 'help requested'
          : `flag provided but not defined: -${name}`,
      )
    }
    if (kind === 'bool') {
      values[`--${name}`] = hasValue ? value : 'true'
    } else {
      if (!hasValue && rest.length > 0) {
        hasValue = true
        value = rest[0]
        rest = rest.slice(1)
      }
      if (!hasValue) {
        throw new Error(`flag needs an argument: -${name}`)
      }
      values[`--${name}`] = value
    }
  }
  const command = rest.length > 0 && ANTIGRAVITY_SUBCOMMANDS.has(rest[0]) ? rest[0] : undefined
  return { values, positionals: rest, command }
}
