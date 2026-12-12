import type {
  CreateNodeResult,
  ListNodesResult,
  TerminalRunState,
} from '../../../shared/contracts/dto/nodeControl'
import { TERMINAL_SEND_MAX_BYTES } from '../../../shared/contracts/controlSurface/operations/domains/terminal'
import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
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
  parseTerminalUntil,
  readTerminalLines,
  readTerminalNode,
  terminalResult,
  terminalWaitExitCode,
  waitForTerminal,
  workerLacksTerminalRuns,
  type TerminalNode,
} from './terminalRun'
import { terminalRestartCommand } from './terminalRestart'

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
  description: 'How long to wait, e.g. 5m (default 10m)',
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
const waitFields = [...resultFields, 'outputTail', 'matched', 'reason']
const stateHelp =
  'state unknown: this Worker cannot observe the session (e.g. after a restart); a dead session is never running.'

const timeoutMs = (ctx: Pick<CommandContext, 'options'>) =>
  ctx.options.timeout === undefined ? DEFAULT_TERMINAL_WAIT_MS : Number(ctx.options.timeout)

const waitCommand = (nodeId: string, until?: string) =>
  `opencove terminal wait --node ${nodeId}${until && until !== 'exit' ? ` --until ${shellWord(until)}` : ''}`

const runCommand = defineCommand({
  path: ['terminal', 'run'],
  summary: 'Run a command in a new terminal window, optionally waiting for it',
  description:
    'Runs in your shell (-lc); the window stays after it ends. After -- every word is the command. Returns once started; --wait adds outputTail, --until "output:<regex>" adds matched (null if it ended). Exit 0 when it exited 0 or matched, else 1; after a timeout (124) it keeps running.',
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
      description: 'Window name (default: the command, first 40 characters)',
    },
    shell: { type: 'string', valueName: 'path', description: 'Shell executable' },
    profile: { type: 'string', valueName: 'id', description: 'Terminal profile' },
    wait: { type: 'boolean', description: 'Wait for the command to exit' },
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'Wait for exit, or output:<regex> (a matching line)',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal run "pnpm test" --wait',
    'opencove terminal run "pnpm dev" --until "output:Listening on" --timeout 2m',
    'opencove terminal run "make build" --near @self -q',
  ],
  render: declaredOutput(
    ['changed', 'revision', ...resultFields, 'outputTail', 'matched', 'pushed', 'warnings'],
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
    const created = (await ctx.invoke('node.create', ctx.input, {
      timeoutMs: 20_000,
    })) as CreateNodeResult
    const node = asTerminalNode(created.node)
    const base = { changed: true, revision: created.revision }
    // What placing the window did to its neighbours, as node create reports it.
    const placement = { pushed: created.pushed ?? [], warnings: created.warnings ?? [] }
    const untilText = ctx.options.until as string | undefined
    if (!ctx.options.wait && untilText === undefined) {
      return { ...base, ...terminalResult(node), ...placement }
    }
    // One waiting implementation with terminal wait; output counts from the command's start.
    const until = parseTerminalUntil(untilText)
    const waited = await waitForTerminal(ctx, node, {
      until,
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(node.id, untilText),
      wholeOutput: true,
      announce: true,
    })
    if (until.kind === 'output') {
      return { ...base, ...waited, ...placement }
    }
    return {
      ...base,
      ...waited,
      outputTail: 'outputTail' in waited ? waited.outputTail : [],
      ...placement,
    }
  },
})

const listCommand = defineCommand({
  path: ['terminal', 'list'],
  summary: 'List terminal windows with their run state',
  description: `One row per terminal: id, title, space, state, exitCode and command. ${FULL_ROWS_HELP} Agents: agent list. ${stateHelp}`,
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
  },
  examples: [
    'opencove terminal list',
    'opencove terminal list --state exited',
    'opencove terminal list --fields id,title,state',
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
      'startedAt',
      'endedAt',
      'command',
    ],
    columns: ['id', 'title', 'space', 'state', 'exitCode', 'command'],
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
  }),
  async execute(ctx) {
    const result = (await ctx.invoke('node.list', ctx.input)) as ListNodesResult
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
        return { ...owner, ...run }
      })
      .filter(item => ctx.options.state === undefined || item.state === ctx.options.state)
    const scoped = await nodeListScope(
      ctx,
      result,
      terminals,
      { kind: 'terminal', rootCanvas },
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
  render: declaredOutput(resultFields, resultExample),
  buildInput: ({ options: o }) => ({ nodeId: o.node }),
  async execute(ctx) {
    return terminalResult(await readTerminalNode(ctx, String(ctx.options.node)))
  },
})

const readCommand = defineCommand({
  path: ['terminal', 'read'],
  summary: 'Read a terminal’s rendered screen or saved output',
  description:
    'Plain lines without ANSI codes, a wrapped line as one line: the visible screen (last 40), or with --scrollback the saved history. Works after the command exited and after a Worker restart (source: "saved"). Never sends input.',
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    scrollback: { type: 'boolean', description: 'Saved history and screen (last 200 lines)' },
    lines: { type: 'number', valueName: 'n', description: 'Last n lines, up to 5000' },
  },
  examples: [
    'opencove terminal read Tests',
    'opencove terminal read "Dev server" --scrollback --lines 100',
  ],
  render: declaredOutput(['nodeId', 'sessionId', 'state', 'source', 'lines'], {
    nodeId: 'node-123',
    sessionId: 'session-123',
    state: 'exited',
    source: 'live',
    lines: ['$ npm test', 'ok'],
  }),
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
    return {
      nodeId: node.id,
      sessionId: node.terminal.sessionId,
      state: node.terminal.state,
      source,
      lines: lines.slice(-count),
    }
  },
})

const waitTerminalCommand = defineCommand({
  path: ['terminal', 'wait'],
  summary: 'Wait for a terminal to exit or print matching output',
  description:
    'Never sends input; after a timeout (124) the terminal keeps running: wait again. Exit 0 when the command exited 0 or the output matched, 1 otherwise (also an unknown outcome, with reason), 3 when the Worker stays unreachable for 30s.',
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'exit (default), or output:<regex>: a line printed from now on',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal wait Tests',
    'opencove terminal wait "Dev server" --until "output:Listening on" --timeout 2m',
  ],
  render: declaredOutput(waitFields, { ...resultExample, outputTail: ['ok'] }),
  buildInput: ({ options: o }) => {
    parseTerminalUntil(o.until)
    return { nodeId: o.node }
  },
  exitCode: terminalWaitExitCode,
  async execute(ctx) {
    const node = await readTerminalNode(ctx, String(ctx.options.node))
    return waitForTerminal(ctx, node, {
      until: parseTerminalUntil(ctx.options.until),
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(node.id, ctx.options.until as string | undefined),
    })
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

const sendCommand = defineCommand({
  path: ['terminal', 'send'],
  summary: 'Type text or keys into a terminal you or your agents started',
  description:
    'A terminal someone else started, or one running an agent, is refused (agent prompt talks to agents). Keys: ctrl-c, ctrl-d, ctrl-z, ctrl-l, enter, tab, esc, backspace, up, down, left, right. At most 32 KiB; it does not wait: terminal wait or terminal read.',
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
  },
  examples: [
    'opencove terminal send --node Shell --text "pnpm test" --enter',
    'opencove terminal send --node "Dev server" --keys ctrl-c',
    "printf 'line one\\nline two\\n' | opencove terminal send --node Shell --text-file -",
  ],
  render: declaredOutput(['changed', 'nodeId', 'sessionId', 'bytes', 'warnings'], {
    changed: true,
    nodeId: 'node-123',
    sessionId: 'session-123',
    bytes: 9,
    warnings: [],
  }),
  buildInput: ({ options: o }) => {
    const data = sendData(o)
    if (!data) {
      usage('There is nothing to type: --text is empty.')
    }
    if (new TextEncoder().encode(data).byteLength > TERMINAL_SEND_MAX_BYTES) {
      usage('Terminal input is limited to 32 KiB per send. Nothing was sent.')
    }
    return { nodeId: o.node, data }
  },
  async execute(ctx) {
    const input = ctx.input as { nodeId: string; data: string }
    try {
      const sent = (await ctx.invoke('terminal.send', input, { timeoutMs: 20_000 })) as {
        nodeId: string
        sessionId: string
      }
      return {
        changed: true,
        nodeId: sent.nodeId,
        sessionId: sent.sessionId,
        bytes: new TextEncoder().encode(input.data).byteLength,
        warnings: [],
      }
    } catch (error) {
      throw presentSendRefusal(error, input.nodeId)
    }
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
    'Ends the session as closing its process would; the window, its saved output and run record stay (node delete removes the window). An exited or unobservable terminal is changed: false.',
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
    'opencove terminal stop --node node-123 --node node-456',
    'opencove terminal stop --state running --all --dry-run',
  ],
  render: singleStopRender,
  selectRender: ({ options: o }) =>
    isBulkTerminalStop(o) ? terminalStopBulkRender : singleStopRender,
  exitCode: bulkExitCode,
  validateBeforeConnect: ({ options: o }) => validateBulkTerminalStop(o),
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
