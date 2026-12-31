import { SCOPE_RULE_HELP } from '../commands/listScope'
import { NODE_STATES_HELP } from '../commands/nodeState'
import { INITIAL_PROMPT_RULES_TEXT } from '../../../shared/errors/initialPromptRules'
import { globals } from './args'
import { ACCESS_LEVEL_RULES } from './identity'
import type { Command, OptionSpec } from './command'

/** The one exit-code table: root help, "help options" and "help errors" all print it. */
export const EXIT_CODES: readonly { code: number; short: string; meaning: string }[] = [
  { code: 0, short: 'ok', meaning: 'success' },
  { code: 1, short: 'failed', meaning: 'the operation failed or was refused' },
  { code: 2, short: 'usage', meaning: 'invalid input; nothing was changed' },
  { code: 3, short: 'unreachable', meaning: 'no Worker answered' },
  { code: 4, short: 'not allowed', meaning: 'unauthorized for this caller' },
  { code: 5, short: 'old Worker', meaning: 'the Worker lacks this operation' },
  { code: 6, short: 'ambiguous', meaning: 'a selector matched several targets' },
  { code: 10, short: 'waiting', meaning: 'an agent waits for the user' },
  { code: 11, short: 'exited', meaning: 'the target exited during a wait' },
  { code: 124, short: 'timeout', meaning: 'the wait or request timed out' },
  { code: 130, short: 'interrupted', meaning: 'Ctrl-C' },
]

export const exitLine = EXIT_CODES.map(e => `${e.code} ${e.short}`).join(' · ')

/** Name columns wider than this do not widen every row; longer names keep two spaces. */
const nameColumn = 24
export function rows(entries: [string, string][]) {
  const width = Math.min(nameColumn, Math.max(...entries.map(([name]) => name.length)))
  return entries.map(([name, description]) => `  ${name.padEnd(width)}  ${description}`)
}

export function optionName(name: string, spec: OptionSpec) {
  const value = spec.selector ? 'selector' : (spec.valueName ?? name)
  return `--${name}${spec.type === 'boolean' ? '' : name === 'output' ? ' json|table|text' : ` <${value}>`}`
}

const exitTable = rows(EXIT_CODES.map(e => [String(e.code), e.meaning]))

function optionsTopic() {
  return [
    'Global options (accepted by every command):',
    ...rows(
      Object.entries(globals).map(([name, spec]) => [
        `${name === 'help' ? '-h, ' : name === 'output' ? '-o, ' : ''}${optionName(name, spec)}`,
        spec.description,
      ]),
    ),
    '',
    'Booleans: --flag / --no-flag (or --flag true|false). Text: --text-file <path|-> (- is stdin).',
    'Dry run: a command takes --dry-run only where its help lists it (help dry-run).',
    'next is quoted for OPENCOVE_SHELL=posix|powershell (Windows: powershell; Git Bash: posix).',
    '',
    'Exit codes:',
    ...exitTable,
    '',
    'Operations: opencove api ops --domains; opencove api ops --prefix node --fields id,cliCommand.',
    'AI agents: run `opencove skill` for a usage guide.',
  ]
}

const selectorsTopic = [
  'Selectors: every --node, --space and --project option takes one of',
  '  @self      your own node (or its Space / project), from your terminal identity',
  '  @parent    the node that created yours (node options only)',
  '  an ID      full ID; with --space it must also be in that Space',
  '  a name     exact, case-sensitive title, looked up in your project (or --project)',
  '  a prefix   a unique ID prefix of 6+ characters',
  '',
  'A command with one target also takes it as a bare word: "opencove node get Progress".',
  'A second word is the content where the command requires one: "opencove agent prompt Helper',
  '<text>", "opencove note append Progress <text>", "opencove website navigate Docs <url>".',
  'On task, note, agent, terminal and website, --node and --<noun> name the same target.',
  'Several matches exit 6 with "candidates"; rerun with a full ID from that list.',
  'Inside OpenCove, an omitted --space or --project means your own (@self).',
  '',
  'Several nodes (node update, node move, node delete, agent stop, terminal stop): repeat',
  '--node, or filter with --kind, --state, --title, --spawned-by and confirm with --all.',
  'A filter covers your Space (the root canvas when you are outside every Space) unless',
  '--space, --project or --root-canvas (nodes in no Space) is given; --dry-run lists matches.',
  'With --node, --kind is a check: nothing changes unless the node is of that kind.',
  `States: ${NODE_STATES_HELP}.`,
  '',
  'Examples:',
  '  opencove node get --node @self',
  '  opencove node update Progress --color blue',
  '  opencove space get --space 1a2b3c4d',
  '  opencove node list --project @self --kind agent',
  '  opencove node delete --kind terminal --state exited --all --dry-run',
]

const placementTopic = [
  'Placement: where a created or moved node lands.',
  '  default          your current Space, or the root canvas when you are outside every Space',
  '  --space <s>      inside that Space (--space-name <name> finds it by name)',
  '  --root-canvas    on the root canvas, outside every Space (--project picks the project)',
  '  --near <node>    next to a node; --near @self for helper nodes',
  '  --x --y          exact position; --width --height size (--frame <json> is the same)',
  '',
  'Rules:',
  '- Coordinates never change membership; only "node move --to <space>" or',
  '  "--root-canvas" moves a node between Spaces.',
  "- Sizes outside a kind's range are adjusted to fit; inspect appliedFrame and frameAdjusted",
  '  for the actual applied size.',
  '- An explicit position that would make two sibling Spaces overlap is refused with',
  '  layout.would_overlap (exit 1, nothing changed) unless --allow-overlap.',
  '- Automatic placement is never refused: a full Space grows, and what is in the way is',
  '  pushed aside as dragging does; the result lists it in pushed: [{id, kind, title, from, to}]',
  '  and stderr says it once: "Notice: made room: moved "Docs" aside; Space "Review" grew along."',
  '  warnings ("space_overlap", "space_covers_node") appear only when a push could not clear it.',
  '',
  'Examples:',
  '  opencove node create note --near @self --text "Review"',
  '  opencove node create task --space Review --title "Progress"',
  '  opencove node move --node node-123 --to Review',
  '  opencove node update --node node-123 --x 400 --y 200',
]

function outputTopic(commands: readonly Command[]) {
  // One note per meaning: a field reads the same under self.node, nodes or on its own.
  const glossary = new Map<string, string>()
  for (const command of commands) {
    for (const [field, text] of Object.entries(command.render?.fieldDescriptions ?? {})) {
      if (command.render?.fields?.includes(field) && !glossary.has(text)) {
        glossary.set(text, field.split('.').at(-1)!)
      }
    }
  }
  return [
    'Output: stdout is the JSON result itself, one line; errors go to stderr.',
    '  --pretty            indent the JSON',
    '  --fields a,b        keep only these fields (dotted paths reach nested ones)',
    "                      a kind's content needs no data. (--fields title,text)",
    '  --limit <n>         keep n items per list (0 = all); --full lifts a default cap',
    '  -o table            rows for people, where the command lists "-o table"',
    '  -o text             the text alone, for a pipe: terminal read, agent read, note get, fs read',
    '  --json              same as -o json',
    '  -q                  writes: only the new ID, or nothing if none (wins over --json)',
    'Unknown --fields names get a corrected "next"; rows whose detail fields could not be',
    'read are listed in "detailUnavailable".',
    '',
    'Each leaf help prints "Result:" with its top-level fields. Writes return',
    '{changed, revision, …, warnings}; changed: false means it was already so.',
    '',
    SCOPE_RULE_HELP,
    'Outside every Space a list covers your project; --root-canvas lists root nodes only.',
    '"tree" is always the whole project; lists carry "scope" and "elsewhere".',
    ...(glossary.size
      ? ['', 'Field notes:', ...rows([...glossary].map(([text, field]) => [field, text]))]
      : []),
    '',
    'Examples:',
    '  opencove node list --fields id,title,data.status',
    '  opencove node get Progress --fields data.text',
    '  opencove node list --project @self -o table',
    '  opencove node create note --text "Review" -q',
  ]
}

function waitingTopic() {
  return [
    'Waiting: --wait blocks until the condition holds; --timeout <duration> is the',
    'wait budget (30s, 2m, or milliseconds). --request-timeout limits each request.',
    '',
    'Exit codes while waiting:',
    ...rows(
      EXIT_CODES.filter(e => [0, 10, 11, 124, 130].includes(e.code)).map(e => [
        String(e.code),
        e.meaning,
      ]),
    ),
    '',
    'A timeout or Ctrl-C ends only the wait: the terminal or agent keeps running and',
    'nothing is sent to it. Wait again, read it, or stop it explicitly.',
    'Exit 10: never answer the dialog; ask the user to resolve it in OpenCove.',
    '',
    'Examples:',
    '  opencove terminal run "pnpm test" --wait --timeout 5m',
    '  opencove agent wait --node node-123 --until idle --timeout 2m',
    '  opencove terminal wait --node node-123 --timeout 30s',
    'Agent turns in depth: opencove skill wait.',
  ]
}

/** One access level: its name, then its rule wrapped under a 16-column indent. */
function levelLines(name: string, rule: string): string[] {
  const lines: string[] = []
  let line = `  ${name.padEnd(14)}`
  for (const word of rule.split(' ')) {
    if (line.length + word.length > 88 && line.trim() !== name) {
      lines.push(line.trimEnd())
      line = ' '.repeat(16)
    }
    line += `${word} `
  }
  return [...lines, line.trimEnd()]
}

function errorsTopic() {
  return [
    'Errors: stderr is one JSON line',
    '  {"error":{"code","message","hint"?,"next"?,"retryable","candidates"?,"details"?}}',
    '  next        complete commands; run one as written',
    '  retryable   true when the same command may succeed later unchanged',
    '  candidates  the matches of an ambiguous selector (exit 6)',
    'A refused write says "Nothing was changed."; a refusal by your access level',
    'names the place in OpenCove where the person can do it.',
    'A misspelled read (words reordered, a synonym) runs the command it means and says',
    'so on stderr; a misspelled write, and api call, never run: next holds the command.',
    '',
    'Access levels (a person picks one in Settings → Agent → Permissions → Agent control):',
    ...levelLines('Collaborator', ACCESS_LEVEL_RULES.collaborator),
    ...levelLines('Operator', ACCESS_LEVEL_RULES.operator),
    '  A terminal the user opened may close sessions in its own project.',
    '',
    ...INITIAL_PROMPT_RULES_TEXT.split('\n'),
    '',
    'Exit codes:',
    ...exitTable,
    '',
    'Example (exit 6):',
    '  {"error":{"code":"cli.ambiguous","message":"…","retryable":false,',
    '   "candidates":[{"id":"node-123","title":"Progress"},…]}}',
    '  → rerun with a full ID: opencove node get --node node-123',
  ]
}

function dryRunTopic(commands: readonly Command[]) {
  const withDryRun = commands
    .filter(command => command.options?.['dry-run'])
    .map(command => command.path.join(' '))
  return [
    'Dry run: --dry-run validates and reports, and writes nothing. The result has',
    'dryRun: true and "changed" = what the real run would change. It is authorised',
    'like the real run: a refused dry run is the refusal the real run would get, and',
    'the commands in its next are dry runs too.',
    'A write that replaces or removes content returns it, dry run or not: updates in',
    '"previous" (the changed fields, as they were); node delete rows carry the node\'s',
    'data, frame, Space and labelColor. There is no undo: put things back from those',
    'values (a node created again gets a new ID).',
    `Commands: ${withDryRun.join(', ')}.`,
    'Only these take --dry-run; any other answers "has no dry run" (exit 2).',
    'The result starts with dryRun: true; stderr prints one sentence that names up',
    'to 3 targets: "Dry run: <what would happen>. Nothing was changed."',
    '',
    'Self-protection: closing or deleting your own node, or the Space or project that',
    'holds it, is refused (common.invalid_input, including_self_required) unless',
    '--including-self is passed.',
    '',
    'Examples:',
    '  opencove node delete --kind terminal --state exited --all --dry-run',
    '  opencove node delete --node node-123 --dry-run',
  ]
}

interface Topic {
  purpose: string
  lines(commands: readonly Command[]): string[]
}

/**
 * The bundled guides, each printed by "opencove skill <guide>" (src/app/cli/skill/topics). A
 * guide whose name is not also a noun or command opens with "opencove help <guide>" too.
 */
export const GUIDES = [
  'canvas',
  'coordinate',
  'wait',
  'read',
  'access',
  'events',
  'terminal',
  'web',
  'configure',
] as const

/** CLI help topics ("opencove help <topic>"); skill guides (canvas, wait, …) stay separate. */
export const helpTopics: Readonly<Record<string, Topic>> = {
  selectors: { purpose: 'how targets are named', lines: () => selectorsTopic },
  placement: { purpose: 'where nodes go', lines: () => placementTopic },
  output: { purpose: 'JSON, --fields, -o table, scope', lines: outputTopic },
  waiting: { purpose: '--wait, --timeout, exit 10/11/124', lines: waitingTopic },
  errors: { purpose: 'next, retryable, exit codes', lines: errorsTopic },
  'dry-run': { purpose: '--dry-run, --including-self', lines: dryRunTopic },
  options: { purpose: 'global options', lines: optionsTopic },
}

export function topicHelp(name: string, commands: readonly Command[]): string | undefined {
  return Object.hasOwn(helpTopics, name)
    ? helpTopics[name].lines(commands).join('\n') + '\n'
    : undefined
}

/** Which topics a leaf help points at, in a fixed order. */
export function leafTopics(command: Command): string[] {
  const options = command.options ?? {}
  const has = (...names: string[]) => names.some(name => Object.hasOwn(options, name))
  return [
    ...(Object.values(options).some(spec => spec.selector) ? ['selectors'] : []),
    ...(has('near', 'x', 'to') ? ['placement'] : []),
    ...(command.render || command.rawQueryFields || command.quietIdPath ? ['output'] : []),
    ...(has('wait', 'timeout') ? ['waiting'] : []),
    ...(has('dry-run', 'including-self') ? ['dry-run'] : []),
    'errors',
    'options',
  ]
}
