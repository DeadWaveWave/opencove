import type {
  CreateNodeResult,
  GetNodeResult,
  ListNodesResult,
  TerminalRunState,
} from '../../../shared/contracts/dto/nodeControl'
import { TERMINAL_SEND_MAX_BYTES } from '../../../shared/contracts/controlSurface/operations/domains/terminal'
import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
import { spawnedByOption } from '../core/nodeLineage'
import { requireWorkerOperation } from '../core/operationDiscovery'
import { shellWord } from '../core/shellWord'
import { declaredOutput } from './declaredOutput'
import { locator, locatorOptions } from './nodes'
import { nodeListScope, scopeFooter } from './listScope'
import { FULL_ROWS_HELP, compactList, wantsFullRows, withSpaceNames } from './kindListRows'
import { filterByState } from './nodeState'
import { bulkExitCode } from './bulkSelection'
import {
  executeBulkTerminalStop,
  isBulkTerminalStop,
  previewTerminalStop,
  stopAndSettle,
  stopFacts,
  terminalStopBulkOptions,
  terminalStopBulkRender,
  validateBulkTerminalStop,
} from './terminalStopBulk'
import {
  DEFAULT_TERMINAL_WAIT_MS,
  asTerminalNode,
  parseOutputCursor,
  parseTerminalUntil,
  readOutputBaseline,
  readTerminalLines,
  readTerminalNode,
  terminalCwd,
  terminalResult,
  reportCommandExit,
  terminalWaitCommand,
  terminalWaitExitCode,
  typedLines,
  waitForTerminal,
  workerLacksTerminalRuns,
  type OutputBaseline,
  type TerminalNode,
} from './terminalRun'
import { terminalRestartCommand } from './terminalRestart'
import { runStartError } from './terminalUnknownStart'

const STATES: readonly TerminalRunState[] = ['running', 'exited', 'unknown']
const KEYS: Record<string, string> = {
  enter: '\r',
  tab: '\t',
  esc: '\x1b',
  backspace: '\x7f',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  'ctrl-c': '\x03',
  'ctrl-d': '\x04',
  'ctrl-l': '\x0c',
  'ctrl-z': '\x1a',
}

const TITLE_MAX_CHARS = 40

/** Window title for a command: its first line, control characters removed, bounded length. */
function titleFromCommand(command: string): string {
  const line =
    command
      .split(/\r?\n/u)
      .map(part =>
        part
          .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
          .replace(/\s+/gu, ' ')
          .trim(),
      )
      .find(part => part.length > 0) ?? ''
  const chars = Array.from(line)
  return chars.length > TITLE_MAX_CHARS ? chars.slice(0, TITLE_MAX_CHARS - 1).join('') + '…' : line
}

const nodeOption: OptionSpec = {
  type: 'string',
  valueName: 'selector',
  required: true,
  description: 'Target terminal',
}
const timeoutOption: OptionSpec = {
  type: 'number',
  valueName: 'duration',
  description: 'Wait budget, e.g. 5m (default 10m)',
}
const resultFields = [
  'node',
  'node.id',
  'node.title',
  'node.projectId',
  'node.spaceId',
  'sessionId',
  'state',
  'exitCode',
  'stopped',
  'startedAt',
  'endedAt',
  'command',
]
const resultExample = {
  node: { id: 'node-123', title: 'Tests', projectId: 'project-123', spaceId: 'space-123' },
  sessionId: 'session-123',
  state: 'exited',
  exitCode: 0,
  startedAt: '2026-01-01T10:00:00.000Z',
  endedAt: '2026-01-01T10:00:04.000Z',
  command: 'npm test',
}
const waitFields = [...resultFields, 'outputTail', 'matched', 'quiet', 'reason', 'warnings']
const stateHelp =
  'state unknown: not observable here (after a restart); a dead session is never running.'

/** What a wait noticed on the way (baseline_lost), for the command's own warnings. */
const waitWarnings = (waited: object): string[] =>
  ('warnings' in waited && Array.isArray(waited.warnings) ? waited.warnings : []) as string[]

const timeoutMs = (ctx: Pick<CommandContext, 'options'>) =>
  ctx.options.timeout === undefined ? DEFAULT_TERMINAL_WAIT_MS : Number(ctx.options.timeout)

/** The directory the terminal started in, as the node records it; null when unknown. */
const waitCommand = terminalWaitCommand

const runCommand = defineCommand({
  path: ['terminal', 'run'],
  summary: 'Run a command in a new terminal window, optionally waiting for it',
  description:
    'Runs in your shell (-lc); the window stays after it ends. After -- every word is the command. Returns once started; --wait and --until add outputTail (and matched). Exit codes as terminal wait; after a timeout it keeps running.',
  connect: true,
  mutation: true,
  operation: 'node.create',
  targetSpace: 'required',
  currentContainer: true,
  quietIdPath: 'node.id',
  positionals: [{ name: 'command', required: true, freeText: true }],
  options: {
    ...locatorOptions,
    space: { ...locatorOptions.space, defaultSelfUnless: ['root-canvas'] },
    'root-canvas': {
      type: 'boolean',
      description: 'On the root canvas, outside every Space',
      conflicts: ['space', 'space-name', 'worker', 'branch', 'path'],
    },
    near: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      description: 'Place next to this node (@self for helpers)',
    },
    title: {
      type: 'string',
      valueName: 'text',
      description: 'Window name (default: the command, cut at 40)',
    },
    shell: { type: 'string', valueName: 'path', description: 'Shell executable' },
    profile: { type: 'string', valueName: 'id', description: 'Terminal profile' },
    wait: { type: 'boolean', description: 'Wait for the exit' },
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'exit, output:<regex> or quiet:<duration>',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal run "pnpm test" --wait',
    'opencove terminal run "pnpm dev" --until "output:Listening on" --timeout 2m',
  ],
  render: declaredOutput(
    [
      'changed',
      'revision',
      ...resultFields,
      'cwd',
      'outputTail',
      'matched',
      'quiet',
      'pushed',
      'warnings',
    ],
    {
      changed: true,
      revision: 12,
      ...resultExample,
      outputTail: ['ok'],
      pushed: [],
      warnings: [],
    },
  ),
  buildInput: ({ options: o, positionals }) => {
    const command = positionals[0] ?? ''
    if (!command.trim()) {
      usage(
        'The command to run must not be blank.',
        'Pass the command as one argument, for example: terminal run "npm test"',
      )
    }
    if (o.until !== undefined) {
      parseTerminalUntil(o.until)
    }
    if (o.timeout !== undefined && !o.wait && o.until === undefined) {
      usage('--timeout requires --wait or --until.')
    }
    const targetSpace = locator(o)
    return {
      kind: 'terminal',
      ...(targetSpace ? { space: targetSpace } : { projectId: o.project }),
      ...(o.near !== undefined
        ? {
            near: {
              nodeId: o.near,
              target: o['root-canvas'] ? 'root-canvas' : 'reference-container',
            },
            ...(o.project !== undefined ? { projectId: o.project } : {}),
          }
        : {}),
      title: o.title !== undefined ? o.title : titleFromCommand(command),
      data: { shell: o.shell ?? null, command, profileId: o.profile ?? null },
    }
  },
  exitCode: result => {
    const value = result as { outputTail?: unknown; matched?: unknown }
    return value.outputTail === undefined && value.matched === undefined
      ? 0
      : terminalWaitExitCode(result)
  },
  async execute(ctx) {
    // The run record ships with terminal.send: an older Worker fails here, before any mutation.
    await requireWorkerOperation(ctx.invoke, 'terminal.send')
    const created = (await ctx
      .invoke('node.create', ctx.input, { timeoutMs: 20_000 })
      .catch(error => {
        const { command } = (ctx.input as { data: { command: string } }).data
        throw runStartError(ctx, command, error)
      })) as CreateNodeResult
    const node = asTerminalNode(created.node)
    const base = { changed: true, revision: created.revision }
    // What placing the window did to its neighbours, as node create reports it.
    const placement = { pushed: created.pushed ?? [], warnings: created.warnings ?? [] }
    const untilText = ctx.options.until as string | undefined
    const cwd = terminalCwd(node)
    if (!ctx.options.wait && untilText === undefined) {
      return { ...base, ...terminalResult(node), cwd, ...placement }
    }
    // One waiting implementation with terminal wait; output counts from the command's start.
    const until = parseTerminalUntil(untilText)
    const waited = await waitForTerminal(ctx, node, {
      until,
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(node.id, untilText),
      announce: true,
    })
    reportCommandExit(ctx, waited, node.terminal.command ?? node.title)
    const warnings = [...placement.warnings, ...waitWarnings(waited)]
    if (until.kind !== 'exit') {
      return { ...base, ...waited, cwd, ...placement, warnings }
    }
    return {
      ...base,
      ...waited,
      outputTail: 'outputTail' in waited ? waited.outputTail : [],
      cwd,
      ...placement,
      warnings,
    }
  },
})

/**
 * `terminal list --spawned-by X` with no Space or project lists X's whole project, as agent list
 * does: what an agent started may sit in any Space. The project is X's own, never the one a
 * window happens to show.
 */
async function spawnedScope(ctx: CommandContext) {
  const input = ctx.input as { spawnedByNodeId?: string; space?: unknown; projectId?: unknown }
  if (input.spawnedByNodeId === undefined || input.space !== undefined || input.projectId) {
    return input
  }
  const { node } = (await ctx.invoke('node.get', {
    nodeId: input.spawnedByNodeId,
  })) as GetNodeResult
  return { ...input, projectId: node.projectId }
}

const listCommand = defineCommand({
  path: ['terminal', 'list'],
  summary: 'List terminal windows with their run state',
  description: `${FULL_ROWS_HELP} Agents: agent list. ${stateHelp}`,
  connect: true,
  operation: 'node.list',
  currentContainer: true,
  scopedList: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      description: 'Target Space',
      defaultSelf: false,
    },
    project: {
      type: 'string',
      valueName: 'selector',
      description: 'Target project',
    },
    'root-canvas': {
      type: 'boolean',
      description: 'Only the root canvas, outside every Space',
      conflicts: ['space'],
    },
    state: {
      type: 'string',
      valueName: 'running|exited|unknown',
      choices: STATES,
      description: 'Only terminals in this state',
    },
    'spawned-by': spawnedByOption,
  },
  examples: [
    'opencove terminal list',
    'opencove terminal list --state exited',
    'opencove terminal list --spawned-by @self',
    'opencove terminal list -o table',
  ],
  render: {
    defaultLimit: 50,
    listKey: 'terminals',
    fields: [
      'id',
      'title',
      'projectId',
      'spaceId',
      'space',
      'sessionId',
      'state',
      'exitCode',
      'stopped',
      'startedAt',
      'endedAt',
      'command',
      'spawnedBy',
    ],
    columns: ['id', 'title', 'space', 'state', 'exitCode', 'command'],
    // Ended by terminal stop reads "stopped", not as an exit without a code.
    tableCell: (column, row) =>
      column === 'state' && (row as { stopped?: true }).stopped ? 'stopped' : undefined,
    tableFooter: (value, count) => scopeFooter(value, count, 'terminal'),
    examples: [
      '--fields id,state,exitCode',
      '{"terminals":[{"id":"node-123","state":"exited","exitCode":0}]}',
    ],
  },
  buildInput: ({ options: o }) => ({
    kind: 'terminal',
    ...(o.space !== undefined
      ? { space: { kind: 'spaceId', spaceId: o.space } }
      : { projectId: o.project }),
    ...(o['spawned-by'] !== undefined ? { spawnedByNodeId: o['spawned-by'] } : {}),
  }),
  async execute(ctx) {
    const result = (await ctx.invoke('node.list', await spawnedScope(ctx))) as ListNodesResult
    // node.list already filtered by kind: terminal.
    const rootCanvas = ctx.options['root-canvas'] === true
    const terminals = (
      rootCanvas ? result.nodes.filter(node => node.spaceId === null) : result.nodes
    )
      .map(node => {
        if (!node.terminal) {
          throw workerLacksTerminalRuns()
        }
        const { node: owner, ...run } = terminalResult(node as TerminalNode)
        return {
          ...owner,
          ...run,
          ...(node.spawnedBy !== undefined ? { spawnedBy: node.spawnedBy } : {}),
        }
      })
      .filter(item => ctx.options.state === undefined || item.state === ctx.options.state)
    const scoped = await nodeListScope(
      ctx,
      result,
      terminals,
      {
        kind: 'terminal',
        rootCanvas,
        spawnedByNodeId: (ctx.input as { spawnedByNodeId?: string }).spawnedByNodeId,
      },
      nodes => filterByState(nodes, ctx.options.state),
    )
    const full = { projectId: result.projectId, spaceId: result.spaceId, ...scoped }
    const rows = await withSpaceNames(ctx, full, terminals)
    return wantsFullRows(ctx.options)
      ? { ...full, terminals: rows }
      : compactList('terminal', 'terminals', full, rows)
  },
})

const getCommand = defineCommand({
  path: ['terminal', 'get'],
  summary: 'Read one terminal’s run state, exit code and command',
  description: stateHelp,
  connect: true,
  operation: 'node.get',
  options: { node: nodeOption },
  examples: [
    'opencove terminal get Tests',
    'opencove terminal get node-123 --fields state,exitCode',
  ],
  render: declaredOutput([...resultFields, 'cwd'], resultExample),
  buildInput: ({ options: o }) => ({ nodeId: o.node }),
  async execute(ctx) {
    const node = await readTerminalNode(ctx, String(ctx.options.node))
    return { ...terminalResult(node), cwd: terminalCwd(node) }
  },
})

const readCommand = defineCommand({
  path: ['terminal', 'read'],
  summary: 'Read a terminal’s rendered screen or saved output',
  description:
    'Plain lines, no ANSI codes, a wrapped line as one: the visible screen (last 40), or --scrollback history. Also after the exit or a Worker restart (source: "saved"). Never sends input.',
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    scrollback: { type: 'boolean', description: 'Saved history and screen (last 200 lines)' },
    lines: { type: 'number', valueName: 'n', description: 'Last n lines, up to 5000' },
  },
  examples: [
    'opencove terminal read Tests',
    'opencove terminal read "Dev server" --scrollback -o text',
  ],
  render: {
    ...declaredOutput(['nodeId', 'sessionId', 'state', 'exitCode', 'command', 'source', 'lines'], {
      nodeId: 'node-123',
      sessionId: 'session-123',
      state: 'exited',
      source: 'live',
      lines: ['$ npm test', 'ok'],
    }),
    text: value => (value as { lines: string[] }).lines,
  },
  buildInput: ({ options: o }) => {
    const lines = Number(o.lines)
    if (o.lines !== undefined && (!Number.isSafeInteger(lines) || lines <= 0 || lines > 5000)) {
      usage('--lines must be a whole number from 1 to 5000.')
    }
    return { nodeId: o.node }
  },
  async execute(ctx) {
    const node = await readTerminalNode(ctx, String(ctx.options.node))
    const history = ctx.options.scrollback === true
    const { source, lines } = await readTerminalLines(ctx, node, history)
    const count = Number(ctx.options.lines ?? (history ? 200 : 40))
    if (ctx.options.lines !== undefined && lines.length < count) {
      // Fewer than asked: everything there is, said so a short answer is not taken as cut.
      const what = !history
        ? 'the whole screen'
        : source === 'saved'
          ? 'all the saved output holds'
          : 'all the terminal holds'
      ctx.io.stderr.write(
        `That is ${what}: ${lines.length} line${lines.length === 1 ? '' : 's'}.\n`,
      )
    }
    return {
      nodeId: node.id,
      sessionId: node.terminal.sessionId,
      state: node.terminal.state,
      // From the run record this read already has: no extra request.
      ...(node.terminal.state === 'exited' ? { exitCode: node.terminal.exitCode } : {}),
      ...(node.terminal.command ? { command: node.terminal.command } : {}),
      source,
      lines: lines.slice(-count),
    }
  },
})

const waitTerminalCommand = defineCommand({
  path: ['terminal', 'wait'],
  summary: 'Wait for a terminal to exit or print matching output',
  description:
    'Never sends input. output: also sees the output so far; quiet:<d> = nothing new printed for d, not proof a command ended. After a timeout (124) it keeps running: wait again. Exit 0: exited 0, matched or quiet; 1 otherwise (unknown: see reason); 3: Worker unreachable for 30s.',
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'exit (default), output:<regex> or quiet:<duration>',
    },
    after: {
      type: 'string',
      valueName: 'cursor',
      description: 'Only lines after this point (from next)',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal wait Tests',
    'opencove terminal wait "Dev server" --until "output:Listening on" --timeout 2m',
  ],
  render: declaredOutput([...waitFields, 'alreadyPrinted'], {
    ...resultExample,
    outputTail: ['ok'],
  }),
  buildInput: ({ options: o }) => {
    const until = parseTerminalUntil(o.until)
    if (o.after !== undefined) {
      parseOutputCursor(o.after)
      if (until.kind === 'exit') {
        usage('--after counts output lines: it needs --until "output:<regex>" or quiet:<duration>.')
      }
    }
    return { nodeId: o.node }
  },
  exitCode: terminalWaitExitCode,
  async execute(ctx) {
    const node = await readTerminalNode(ctx, String(ctx.options.node))
    const waited = await waitForTerminal(ctx, node, {
      until: parseTerminalUntil(ctx.options.until),
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(node.id, ctx.options.until as string | undefined),
      ...(ctx.options.after !== undefined ? { after: parseOutputCursor(ctx.options.after) } : {}),
      reportAlreadyPrinted: true,
    })
    reportCommandExit(ctx, waited, node.terminal.command ?? node.title)
    return waited
  },
})

function sendData(o: Record<string, unknown>): string {
  if (o.keys !== undefined) {
    return [o.keys]
      .flat()
      .flatMap(value => String(value).split(','))
      .map(key => {
        const name = key.trim().toLowerCase()
        if (!Object.hasOwn(KEYS, name)) {
          usage(
            `Unknown key ${JSON.stringify(key)}.`,
            `Use one or more of: ${Object.keys(KEYS).join(', ')} (comma-separated or repeated).`,
          )
        }
        return KEYS[name]
      })
      .join('')
  }
  if (typeof o.text !== 'string') {
    usage('Choose what to type: --text <text>, --text-file <path|->, or --keys <keys>.')
  }
  return o.enter ? `${o.text}\r` : o.text
}

function presentSendRefusal(error: unknown, nodeId: string): unknown {
  if (!(error instanceof CliError)) {
    return error
  }
  const details = (error.details ?? {}) as Record<string, unknown>
  const message = (
    typeof details.message === 'string' ? details.message : error.message
  ).replaceAll('<id>', nodeId)
  if (error.code === 'common.forbidden' && details.refusal === 'not_created_by_caller') {
    // The Worker states the whole refusal; its hint is a fact, never another action.
    return error
  }
  if (error.code === 'node.unsupported_operation' || error.code === 'session.not_found') {
    const agent = details.refusal === 'agent_node' || details.refusal === 'hosts_agent'
    return withMessage(
      error,
      `${message} Nothing was sent.`,
      agent ? 'Send messages to an agent with agent prompt --node <id> --text "…".' : undefined,
      [`opencove ${agent ? 'agent' : 'terminal'} get --node ${shellWord(nodeId)}`],
    )
  }
  return error
}

/**
 * The terminal a send --until waits on, read before typing. Anything but a terminal is left to
 * the send's own refusal; a terminal this Worker keeps no run record for is refused here, before
 * anything is typed: the wait could not follow it, and a retry would type a second time.
 */
function terminalBeforeSend(node: GetNodeResult['node'], o: Record<string, unknown>) {
  if (node.kind !== 'terminal') {
    return null
  }
  if (!node.terminal) {
    const typed =
      o.keys !== undefined
        ? `--keys ${shellWord([o.keys].flat().join(','))}`
        : `--text ${shellWord(String(o.text))}${o.enter === true ? ' --enter' : ''}`
    throw new CliError(
      'cli.unsupported',
      5,
      'The connected OpenCove Worker is older than this CLI and cannot wait for terminal output. Nothing was typed.',
      'Restart or update OpenCove to wait after typing.',
      undefined,
      undefined,
      [`opencove terminal send --node ${shellWord(node.id)} ${typed}`],
    )
  }
  return asTerminalNode(node)
}

/**
 * `--until exit` after typing would wait for the shell itself. A one-line command typed with Enter
 * can print its own end; anything else is typed, then waited for on its own.
 */
function refuseSendUntilExit(o: Record<string, unknown>): never {
  const node = shellWord(String(o.node))
  const text = typeof o.text === 'string' ? o.text : undefined
  const next =
    text !== undefined && o.enter === true && !/[\r\n]/.test(text)
      ? [
          `opencove terminal send --node ${node} --text ${shellWord(`${text}; echo done`)} --enter --until ${shellWord('output:^done$')}`,
        ]
      : undefined
  usage(
    '--until exit would wait for the shell itself to end, not for what you typed. Wait for what it prints with --until "output:<regex>". Nothing was sent.',
    undefined,
    next,
  )
}

const sendCommand = defineCommand({
  path: ['terminal', 'send'],
  summary: 'Type text or keys into a terminal you or your agents started',
  description:
    'Refused for a terminal someone else started or an agent runs in (use agent prompt). Keys: ctrl-c|d|z|l, enter, tab, esc, backspace, up, down, left, right. At most 32 KiB. --until: exit codes as terminal wait.',
  connect: true,
  mutation: true,
  operation: 'terminal.send',
  requireOperationDiscovery: true,
  options: {
    node: nodeOption,
    text: {
      type: 'string',
      valueName: 'text',
      description: 'Text to type, as written',
      fileVariant: true,
    },
    enter: { type: 'boolean', description: 'Press Enter after --text', conflicts: ['keys'] },
    keys: {
      type: 'string',
      valueName: 'keys',
      multiple: true,
      conflicts: ['text'],
      description: 'Keys to press, e.g. ctrl-c or up,enter',
    },
    until: {
      type: 'string',
      valueName: 'condition',
      description:
        'Then wait: output:<regex> or quiet:<duration>; counts what is printed after the typed line',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal send --node Shell --text "pnpm test" --enter --until "output:Tests .*(passed|failed)"',
    'opencove terminal send --node "Dev server" --keys ctrl-c',
  ],
  render: declaredOutput(
    [
      'changed',
      'nodeId',
      'sessionId',
      'bytes',
      'warnings',
      'matched',
      'quiet',
      'state',
      'outputTail',
    ],
    {
      changed: true,
      nodeId: 'node-123',
      sessionId: 'session-123',
      bytes: 9,
      warnings: [],
    },
  ),
  buildInput: ({ options: o }) => {
    const data = sendData(o)
    if (!data) {
      usage('There is nothing to type: --text is empty.')
    }
    if (new TextEncoder().encode(data).byteLength > TERMINAL_SEND_MAX_BYTES) {
      usage('Terminal input is limited to 32 KiB per send. Nothing was sent.')
    }
    if (o.until !== undefined && parseTerminalUntil(o.until).kind === 'exit') {
      refuseSendUntilExit(o)
    }
    if (o.timeout !== undefined && o.until === undefined) {
      usage('--timeout requires --until.')
    }
    return { nodeId: o.node, data }
  },
  // A send that waited carries the wait's state and exits as terminal wait does.
  exitCode: result => ('state' in (result as object) ? terminalWaitExitCode(result) : 0),
  async execute(ctx) {
    const input = ctx.input as { nodeId: string; data: string }
    const untilText = ctx.options.until as string | undefined
    // Read before typing: the wait counts only what is printed after it, with no race.
    let before: { node: TerminalNode; after: OutputBaseline } | null = null
    if (untilText !== undefined) {
      const { node } = (await ctx.invoke(
        'node.get',
        { nodeId: input.nodeId },
        { fresh: true, timeoutMs: 20_000 },
      )) as GetNodeResult
      const terminal = terminalBeforeSend(node, ctx.options)
      if (terminal) {
        before = { node: terminal, after: await readOutputBaseline(ctx, terminal) }
      }
    }
    let sent: { nodeId: string; sessionId: string }
    try {
      sent = (await ctx.invoke('terminal.send', input, { timeoutMs: 20_000 })) as typeof sent
    } catch (error) {
      throw presentSendRefusal(error, input.nodeId)
    }
    const result = {
      changed: true,
      nodeId: sent.nodeId,
      sessionId: sent.sessionId,
      bytes: new TextEncoder().encode(input.data).byteLength,
    }
    if (untilText === undefined) {
      return { ...result, warnings: [] }
    }
    const start = before?.node ?? (await readTerminalNode(ctx, input.nodeId))
    const waited = await waitForTerminal(ctx, start, {
      until: parseTerminalUntil(untilText),
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(start.id, untilText),
      ...(before ? { after: before.after } : {}),
      // --keys type no text: nothing echoes.
      echo: typeof ctx.options.text === 'string' ? typedLines(ctx.options.text) : [],
      typed: true,
      announce: true,
    })
    reportCommandExit(ctx, waited, start.terminal.command ?? start.title)
    return { ...result, ...waited, warnings: waitWarnings(waited) }
  },
})

const singleStopRender = declaredOutput(
  ['changed', ...resultFields, 'warnings', 'dryRun', 'requiresIncludingSelf'],
  {
    changed: true,
    stopped: true,
    ...resultExample,
    exitCode: null,
    warnings: [],
  },
)

const stopCommand = defineCommand({
  path: ['terminal', 'stop'],
  summary: 'Stop terminal processes and keep their windows',
  description:
    'Ends the process as closing it would; the window, saved output and run record stay (node delete removes it; terminal restart runs it again). Exited or unobservable: changed: false.',
  connect: true,
  mutation: true,
  operation: 'session.stopNode',
  // The session to stop is read from the terminal first; the Worker validates that request.
  serverValidation: true,
  options: {
    node: {
      ...nodeOption,
      required: false,
      multiple: true,
      description: 'Terminal to stop; repeat for several',
      conflicts: ['state', 'title', 'spawned-by', 'root-canvas', 'all'],
    },
    ...terminalStopBulkOptions,
  },
  examples: [
    'opencove terminal stop --node "Dev server"',
    'opencove terminal stop --state running --all --dry-run',
  ],
  render: singleStopRender,
  selectRender: ({ options: o }) =>
    isBulkTerminalStop(o) ? terminalStopBulkRender : singleStopRender,
  exitCode: bulkExitCode,
  validateBeforeConnect: ({ options: o }, env) => validateBulkTerminalStop(o, env),
  async execute(ctx) {
    if (isBulkTerminalStop(ctx.options)) {
      return executeBulkTerminalStop(ctx)
    }
    const node: TerminalNode = await readTerminalNode(ctx, String([ctx.options.node].flat()[0]))
    if (ctx.options['dry-run'] === true) {
      return previewTerminalStop(ctx, node)
    }
    const sessionId = node.terminal.sessionId
    if (node.terminal.state !== 'running' || !sessionId) {
      return {
        changed: false,
        ...terminalResult(node),
        warnings: node.terminal.state === 'unknown' ? ['session_not_observed'] : [],
      }
    }
    // The Worker refuses your own terminal unless --including-self (exit 2, nothing stopped).
    const stopped = await stopAndSettle(ctx, node, ctx.options['including-self'] === true)
    return { changed: true, ...terminalResult(stopped), ...stopFacts(stopped), warnings: [] }
  },
})

export const terminalCommands = [
  runCommand,
  listCommand,
  getCommand,
  readCommand,
  waitTerminalCommand,
  sendCommand,
  stopCommand,
  terminalRestartCommand,
]
