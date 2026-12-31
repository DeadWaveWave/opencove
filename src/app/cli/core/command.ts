import type { CONTROL_SURFACE_OPERATIONS } from '../../../shared/contracts/controlSurface/operations'
import { commandWrites } from './commandWrites'
import type { Connection } from './context'
import type { CliIo } from './io'
import type { CallerIdentity } from './identity'
export type OperationId = (typeof CONTROL_SURFACE_OPERATIONS)[number]['id']
export interface OptionSpec {
  selector?: 'node' | 'space' | 'project'
  /** Node kinds a node selector resolves among; derived by defineCommand (see nodeSelectorKinds). */
  nodeKinds?: readonly string[]
  /** A full UUID that no node has any more is passed through: the Worker still keeps its replies. */
  acceptClosedNodeIds?: true
  defaultSelf?: boolean
  defaultSelfUnless?: string[]
  short?: string
  type: 'string' | 'boolean' | 'number' | 'json'
  multiple?: boolean
  required?: boolean
  description: string
  valueName?: string
  choices?: readonly string[] | ((args: CommandArgs) => readonly string[])
  /** Wire payload path for enriching server errors from the same choice declaration. */
  inputPath?: string
  normalize?: (value: string) => string
  conflicts?: string[]
  fileVariant?: true
  /**
   * This --kind is the kind of the node(s) the command acts on: a filter beside --all, a check
   * beside --node. An answer to a command named after a kind ("notes delete Report") carries it.
   * A --kind that means something else (the new kind of "node convert") never gets that value.
   */
  targetKind?: true
  /**
   * The option has no use any more but scripts still give it: it is accepted as before, no help page
   * or correction names it, and a run that gives it writes this line to stderr.
   */
  retired?: string
}
export interface PositionalSpec {
  name: string
  required?: boolean
  /** Free text: several words are one value, quoted ("terminal run 'npm test'"). */
  freeText?: true
}
export interface RenderSpec {
  /** Presentation-only cap for the declared list; never sent to the Worker. */
  defaultLimit?: number
  fields?: string[]
  defaultFields?: string[]
  list?: boolean
  /** The same declared item can be returned at the root or inside itemKey. */
  itemAtRoot?: boolean
  unavailable?: string
  /** The command returns no result fields: its exit code is the result. */
  empty?: boolean
  itemKey?: string
  /** Declared envelope fields to project alongside the item while retaining other metadata. */
  projectedEnvelopeFields?: string[]
  rawPaths?: boolean
  aliases?: Record<string, string>
  declaredRawPaths?: string[]
  rawItemKey?: string
  fieldHints?: Record<string, string>
  /** Help text for declared projectable fields; never changes output validation. */
  fieldDescriptions?: Record<string, string>
  examples?: string[]
  tableFields?: Record<string, string[]>
  /** A computed -o table cell; undefined falls back to tableFields / the field itself. */
  tableCell?(column: string, row: unknown): string | undefined
  listKey?: string
  envelopeFields?: Record<string, string>
  columns?: string[]
  /** The -o table rows, computed from the result; else the listKey/itemKey rows. */
  tableRows?(value: unknown): unknown[]
  /** Table columns chosen from the result (e.g. a column only some results need); else columns. */
  tableColumns?(value: unknown): string[]
  /** One line printed under -o table rows, e.g. the list scope; rowCount is before --limit. */
  tableFooter?(value: unknown, rowCount: number): string | undefined
  /**
   * The text this result is, printed alone by -o text (lines are joined by newlines). Declaring it
   * is what makes a command accept -o text. It may refuse a result that has none (a website).
   */
  text?(value: unknown): string | readonly string[] | undefined
}
export interface CommandArgs {
  options: Record<string, unknown>
  positionals: string[]
  explicitOptions?: ReadonlySet<string>
}
export type CommandResult = unknown
export interface CommandContext extends CommandArgs {
  selfSelected?: boolean
  /** The caller's own words after `opencove`, for a `next` command built from them. */
  argv?: readonly string[]
  connection?: Connection
  io: CliIo
  input: unknown
  /** Invocation-local data returned by prepare; never sent to the Worker. */
  prepared?: unknown
  invoke(
    id: OperationId,
    payload: unknown,
    options?: {
      fresh?: boolean
      signal?: AbortSignal
      timeoutMs?: number
      onDispatch?: () => void
    },
  ): Promise<unknown>
  whoami(): Promise<CallerIdentity>
  self(kind: NonNullable<OptionSpec['selector']>): Promise<string>
}
export type TextOutputContext = Pick<CommandContext, 'io' | 'options'> & {
  /** Standard renderer with this command's effective options and render spec. */
  render(): string
}
export interface Command {
  /** Explicit usage for cross-option constraints enforced by the command. */
  usage?: string
  path: string[]
  summary: string
  description?: string
  examples?: string[]
  options?: Record<string, OptionSpec>
  positionals?: PositionalSpec[]
  /**
   * Named only with a bare word after its path ("canvas focus Docs"): without one the words name
   * the group of the same path ("canvas focus" alone, "canvas focus --node Progress").
   */
  wordRequired?: true
  /** Use the caller node's current container for implicit node create/list targets. */
  currentContainer?: boolean
  /** A list in the caller's Space unless --project/--space/--root-canvas; returns scope + elsewhere. */
  scopedList?: true
  targetSpace?: 'required' | 'optional'
  /** Stable identifier to print for --quiet, relative to the command's output. */
  quietIdPath?: string
  /** Check the Worker operation catalog before sending this operation, including api call. */
  requireOperationDiscovery?: boolean
  mutation?: boolean
  /**
   * The command has no single operation and only reads (it writes nothing, types nothing and
   * prompts nobody): a guessed spelling of it may run. A command with an operation needs no
   * declaration; its operation's kind says whether it reads.
   */
  readOnly?: true
  stream?: boolean
  streamProjection?: boolean
  /** The command resolves its own selectors (e.g. per target, or after decoding a cursor). */
  resolveInExecute?: boolean
  executionScope?(args: CommandArgs, io: CliIo): { io: CliIo; dispose(): void }
  timeoutMs?: number
  connect: boolean
  selectOperation?(args: CommandArgs): OperationId
  operationAliases?: OperationId[]
  operationCommand?: string
  operation?: OperationId
  validateBeforeConnect?(args: CommandArgs, env: CliIo['env']): void
  /** Read and validate local input before connecting or resolving targets. */
  prepare?(args: CommandArgs, io: CliIo): Promise<unknown>
  /** Recover a prepared command when framework preflight fails before any mutation. */
  recoverPreflight?(
    error: unknown,
    context: CommandArgs & { prepared: unknown; io: CliIo },
  ): CommandResult | undefined
  buildInput?(args: CommandArgs, env?: CliIo['env']): unknown
  /** Map an internal execution result to its public output, retaining it for exitCode. */
  outputValue?(result: unknown): unknown
  /**
   * What the real run would do, for the one `Dry run: … Nothing was changed.` sentence the output
   * path prints after every --dry-run (core/dryRun.ts): a clause such as `would close agent "X"`.
   * Undefined falls back to the generic clause read from `changed`.
   */
  dryRunClause?(result: unknown): string | undefined
  /**
   * The verb of the generic dry-run clause when the last word of the path is not one: `task done`
   * updates. A test fails a command whose sentence would not start with a verb.
   */
  dryRunVerb?: string
  exitCode?(result: unknown): number
  textOutput?(result: unknown, context: TextOutputContext): string | undefined
  execute?(ctx: CommandContext): Promise<CommandResult>
  errorTargets?: ErrorTarget[]
  rawQueryFields?: boolean
  serverValidation?: boolean
  selectRender?(args: CommandArgs): RenderSpec
  render?: RenderSpec
}
/**
 * A node selector that must name one kind resolves names among that kind only: --task a task,
 * --agent an agent window (or a terminal that hosts one), and --node of the task, agent, terminal,
 * website and note nouns (and of note append) a node of that noun.
 */
function nodeSelectorKinds(path: readonly string[], key: string): readonly string[] | undefined {
  const noun = key === 'node' ? (path.join(' ') === 'note append' ? 'note' : path[0]) : key
  return noun === 'task'
    ? ['task']
    : noun === 'agent'
      ? ['agent', 'terminal']
      : noun === 'terminal' || noun === 'website' || noun === 'note'
        ? [noun]
        : undefined
}

export function defineCommand(command: Command): Command {
  const options = { ...command.options }
  // -q: a creating command prints only the new ID; any other write prints nothing on success.
  if (command.quietIdPath || commandWrites(command)) {
    options.quiet = {
      type: 'boolean',
      short: 'q',
      conflicts: ['fields', 'output'],
      description: command.quietIdPath
        ? command.quietIdPath.endsWith('path')
          ? 'Print only the new path'
          : 'Print only the new ID'
        : 'Print nothing on success',
    }
  }
  if (command.render?.defaultLimit) {
    options.full = { type: 'boolean', description: 'Show all results unless --limit is specified' }
  }
  if (options.node && !options.space) {
    options.space = {
      type: 'string',
      valueName: 'selector',
      description: 'Only match in this Space',
      defaultSelf: false,
    }
  }
  // Selector semantics and help share this metadata, including plugin targets.
  for (const kind of ['node', 'space', 'project'] as const) {
    if (options[kind]) {
      options[kind] = {
        ...options[kind],
        selector: kind,
        defaultSelf: options[kind].defaultSelf ?? kind !== 'node',
      }
    }
  }
  for (const [key, spec] of Object.entries(options)) {
    const kinds = spec.selector === 'node' ? nodeSelectorKinds(command.path, key) : undefined
    if (kinds && !spec.nodeKinds) {
      options[key] = { ...spec, nodeKinds: kinds }
    }
  }
  if ((options.node || options.space) && !options.project) {
    options.project = {
      type: 'string',
      valueName: 'id',
      description: 'Look up in this project',
      selector: 'project',
    }
  }
  command.options = options
  return command
}

export interface ErrorTarget {
  entity?: string
  codes: string[]
  fields: Record<string, string>
  /** The lists that show what there is; one of them runs as written outside OpenCove too. */
  next: readonly string[]
  /** In place of `List the available targets with the next command.` */
  hint?: string
}
