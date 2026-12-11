import type {
  CreateNodeResult,
  ListNodesResult,
  TerminalRunState,
} from '../../../shared/contracts/dto/nodeControl'
import { TERMINAL_SEND_MAX_BYTES } from '../../../shared/contracts/controlSurface/operations/domains/terminal'
import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { requireWorkerOperation } from '../core/operationDiscovery'
import { shellWord } from '../core/shellWord'
import { declaredOutput } from './declaredOutput'
import { locator, locatorOptions } from './nodes'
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

const nodeOption: OptionSpec = {
  type: 'string',
  valueName: 'selector',
  required: true,
  description: 'Select the terminal',
}
const timeoutOption: OptionSpec = {
  type: 'number',
  valueName: 'duration',
  description: 'How long to wait, e.g. 30s or 5m (default 10m)',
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
  'state: running (this Worker observes the session), exited (with exitCode and endedAt) or unknown (not observable, e.g. after a Worker restart); a dead session is never reported as running. command is the created command while the Worker that started it runs.'

const timeoutMs = (ctx: Pick<CommandContext, 'options'>) =>
  ctx.options.timeout === undefined ? DEFAULT_TERMINAL_WAIT_MS : Number(ctx.options.timeout)

const waitCommand = (nodeId: string, until?: string) =>
  `opencove terminal wait --node ${nodeId}${until && until !== 'exit' ? ` --until ${shellWord(until)}` : ''}`

const runCommand = defineCommand({
  path: ['terminal', 'run'],
  summary: 'Run a command in a new visible terminal',
  description: [
    'Create a terminal window running the command, the same as node create terminal --command: the window shows it and stays on the canvas after the command ends. The command runs in your shell with -lc (cmd /c or -Command on Windows shells); --shell picks another shell.',
    'Without --wait it returns as soon as the terminal started. With --wait it blocks until the command exits and adds outputTail (the last rendered lines). Exit status: 0 when the command exited 0, 1 for any other exit code or an unknown outcome (stdout still has the JSON), 124 on timeout with the terminal left running. ' +
      stateHelp,
  ].join('\n\n'),
  connect: true,
  mutation: true,
  operation: 'node.create',
  targetSpace: 'required',
  currentContainer: true,
  quietIdPath: 'node.id',
  positionals: [{ name: 'command', required: true }],
  options: {
    ...locatorOptions,
    space: { ...locatorOptions.space, defaultSelfUnless: ['root-canvas'] },
    'root-canvas': {
      type: 'boolean',
      description: "Create on the project's root canvas, outside every Space",
      conflicts: ['space', 'space-name', 'worker', 'branch', 'path'],
    },
    near: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      description: 'Place next to this node, e.g. --near @self',
    },
    title: { type: 'string', valueName: 'text', description: 'Set a fixed window name' },
    shell: { type: 'string', valueName: 'path', description: 'Run the command with this shell' },
    profile: { type: 'string', valueName: 'id', description: 'Use this terminal profile' },
    wait: { type: 'boolean', description: 'Wait for the command to exit' },
    timeout: { ...timeoutOption, description: 'With --wait: how long to wait (default 10m)' },
  },
  examples: [
    'opencove terminal run "npm test" --wait',
    'opencove terminal run "npm run dev" --near @self --title "Dev server"',
    'opencove terminal run "make build" --wait --timeout 20m -q',
  ],
  render: declaredOutput(['changed', 'revision', ...resultFields, 'outputTail', 'warnings'], {
    changed: true,
    revision: 12,
    ...resultExample,
    outputTail: ['ok'],
    warnings: [],
  }),
  buildInput: ({ options: o, positionals }) => {
    const command = positionals[0] ?? ''
    if (!command.trim()) {
      usage(
        'The command to run must not be blank.',
        'For example: opencove terminal run "npm test"',
      )
    }
    if (o.timeout !== undefined && !o.wait) {
      usage('--timeout requires --wait.')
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
      ...(o.title !== undefined ? { title: o.title } : {}),
      data: { shell: o.shell ?? null, command, profileId: o.profile ?? null },
    }
  },
  exitCode: result => {
    const value = result as { outputTail?: unknown }
    return value.outputTail === undefined ? 0 : terminalWaitExitCode(result)
  },
  async execute(ctx) {
    // The run record ships with terminal.send: an older Worker fails here, before any mutation.
    await requireWorkerOperation(ctx.invoke, 'terminal.send')
    const created = (await ctx.invoke('node.create', ctx.input, {
      timeoutMs: 20_000,
    })) as CreateNodeResult
    const node = asTerminalNode(created.node)
    const base = { changed: true, revision: created.revision }
    if (!ctx.options.wait) {
      return { ...base, ...terminalResult(node), warnings: [] }
    }
    const waited = await waitForTerminal(ctx, node, {
      until: { kind: 'exit' },
      timeoutMs: timeoutMs(ctx),
      resumeCommand: waitCommand(node.id),
    })
    return {
      ...base,
      ...waited,
      outputTail: 'outputTail' in waited ? waited.outputTail : [],
      warnings: [],
    }
  },
})

const listCommand = defineCommand({
  path: ['terminal', 'list'],
  summary: 'List terminals with their run state',
  description: [
    'List terminal windows of a project or one Space with state, exit code and timestamps. Inside OpenCove it lists your own project by default. Agent windows are listed by opencove agent list.',
    stateHelp,
  ].join('\n\n'),
  connect: true,
  operation: 'node.list',
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      description: 'List only terminals in this Space',
      defaultSelf: false,
    },
    project: {
      type: 'string',
      valueName: 'selector',
      description: 'List terminals of this project',
    },
    state: {
      type: 'string',
      valueName: 'running|exited|unknown',
      choices: STATES,
      description: 'Keep only terminals in this state',
    },
  },
  examples: [
    'opencove terminal list',
    'opencove terminal list --state exited',
    'opencove terminal list --space "Backend" -o table',
  ],
  render: {
    defaultLimit: 50,
    listKey: 'terminals',
    fields: [
      'id',
      'title',
      'projectId',
      'spaceId',
      'sessionId',
      'state',
      'exitCode',
      'startedAt',
      'endedAt',
      'command',
    ],
    columns: ['id', 'title', 'state', 'exitCode'],
    examples: [
      '--fields id,state,exitCode',
      '{"projectId":"project-123","spaceId":null,"terminals":[{"id":"node-123","state":"exited","exitCode":0}]}',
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
    const terminals = result.nodes
      .map(node => {
        if (!node.terminal) {
          throw workerLacksTerminalRuns()
        }
        const { node: owner, ...run } = terminalResult(node as TerminalNode)
        return { ...owner, ...run }
      })
      .filter(item => ctx.options.state === undefined || item.state === ctx.options.state)
    return { projectId: result.projectId, spaceId: result.spaceId, terminals }
  },
})

const getCommand = defineCommand({
  path: ['terminal', 'get'],
  summary: 'Show a terminal’s run state and exit code',
  description: stateHelp,
  connect: true,
  operation: 'node.get',
  options: { node: nodeOption },
  examples: [
    'opencove terminal get --node "Tests"',
    'opencove terminal get --node node-123 --fields state,exitCode',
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
    'Read the terminal as plain rendered lines without ANSI codes: the visible screen (last 40 lines), or with --scrollback the retained history and screen (last 200; --lines 1–5000). Works after the command exited. When the Worker no longer holds the session, for example after a restart, it reads the output saved for the window (source: "saved"). Reading never sends input.',
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    scrollback: { type: 'boolean', description: 'Include retained history (default 200 lines)' },
    lines: { type: 'number', valueName: 'n', description: 'Return the last n rendered lines' },
  },
  examples: [
    'opencove terminal read --node "Tests"',
    'opencove terminal read --node "Dev server" --scrollback --lines 100',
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
  description: [
    'Block until the terminal’s session exits (--until exit, the default) or a rendered line matches a regular expression (--until "output:<regex>"). Waiting never sends input and is resumable: run it again after a timeout.',
    'Returns the terminal state; exit adds outputTail, output adds matched (the first matching line, or null when the terminal ended first). Exit status: 0 when the command exited 0 or the output matched, 1 otherwise (including an unknown outcome, with reason), 124 on timeout with the terminal left running, 3 when the Worker stays unreachable for 30s. ' +
      stateHelp,
  ].join('\n\n'),
  connect: true,
  operation: 'node.get',
  options: {
    node: nodeOption,
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'exit (default), or output:<regex> to wait for a matching rendered line',
    },
    timeout: timeoutOption,
  },
  examples: [
    'opencove terminal wait --node "Tests"',
    'opencove terminal wait --node "Dev server" --until "output:Listening on" --timeout 2m',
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
    return new CliError(
      error.code,
      4,
      `${message} Nothing was sent.`,
      'Start your own with opencove terminal run "<command>", then send to it.',
      error.details,
    )
  }
  if (error.code === 'node.unsupported_operation' || error.code === 'session.not_found') {
    return new CliError(
      error.code,
      1,
      `${message} Nothing was sent.`,
      details.refusal === 'agent_node' || details.refusal === 'hosts_agent'
        ? `opencove agent prompt --node ${nodeId} --text "<message>"`
        : `opencove terminal get --node ${nodeId}`,
      error.details,
    )
  }
  return error
}

const sendCommand = defineCommand({
  path: ['terminal', 'send'],
  summary: 'Type text or keys into a terminal you started',
  description:
    'Type into a plain terminal: --text as written (add --enter to press Enter), --text-file <path|-> for longer input, or --keys for control keys (ctrl-c, ctrl-d, ctrl-z, ctrl-l, enter, tab, esc, backspace, up, down, left, right; comma-separated or repeated). Inside OpenCove you can type only into terminals that you or agents you started created; a terminal running an agent is refused, use opencove agent prompt for agents. Input is limited to 32 KiB. Returns {changed: true, nodeId, sessionId, bytes}; it does not wait for the command, use terminal wait or terminal read.',
  connect: true,
  mutation: true,
  operation: 'terminal.send',
  requireOperationDiscovery: true,
  options: {
    node: nodeOption,
    text: { type: 'string', valueName: 'text', description: 'Type this text', fileVariant: true },
    enter: { type: 'boolean', description: 'Press Enter after --text', conflicts: ['keys'] },
    keys: {
      type: 'string',
      valueName: 'keys',
      multiple: true,
      conflicts: ['text'],
      description: 'Press these keys, e.g. ctrl-c or up,enter',
    },
  },
  examples: [
    'opencove terminal send --node "Shell" --text "npm test" --enter',
    'opencove terminal send --node "Dev server" --keys ctrl-c',
    'printf \'line one\\nline two\\n\' | opencove terminal send --node "Shell" --text-file -',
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

const STOP_SETTLE_MS = 3_000

const stopCommand = defineCommand({
  path: ['terminal', 'stop'],
  summary: 'Stop a terminal’s process and keep its window',
  description:
    'End the terminal’s session the way closing its process would, and keep the window, its saved output and its run record on the canvas. Stopping a terminal that already exited, or whose session this Worker cannot observe, changes nothing (changed: false). To remove the window as well, run opencove node delete --node <id>. ' +
    stateHelp,
  connect: true,
  mutation: true,
  operation: 'session.stopNode',
  // The session to stop is read from the terminal first; the Worker validates that request.
  serverValidation: true,
  options: { node: nodeOption },
  examples: ['opencove terminal stop --node "Dev server"'],
  render: declaredOutput(['changed', ...resultFields, 'warnings'], {
    changed: true,
    ...resultExample,
    warnings: [],
  }),
  async execute(ctx) {
    let node: TerminalNode = await readTerminalNode(ctx, String(ctx.options.node))
    const sessionId = node.terminal.sessionId
    if (node.terminal.state !== 'running' || !sessionId) {
      return {
        changed: false,
        ...terminalResult(node),
        warnings: node.terminal.state === 'unknown' ? ['session_not_observed'] : [],
      }
    }
    await ctx.invoke('session.stopNode', { nodeId: node.id, sessionId }, { timeoutMs: 20_000 })
    // Report the recorded end when it lands promptly; the stop itself is already done.
    const settleBy = Date.now() + STOP_SETTLE_MS
    while (node.terminal.state === 'running' && Date.now() < settleBy) {
      await new Promise(resolve => setTimeout(resolve, 100))
      node = await readTerminalNode(ctx, node.id)
    }
    return { changed: true, ...terminalResult(node), warnings: [] }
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
]
