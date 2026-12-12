import {
  spawnedByOption,
  lineageFields,
  lineageProjection,
  lineageFieldDescriptions,
} from '../core/nodeLineage'
import { shellWord } from '../core/shellWord'
import { projectTaskLinks } from '../core/agentMetadata'
import { kindWithArticle } from '../core/kindWording'
import { defineCommand } from '../core/command'
import { countElsewhere, describeScope, SCOPE_RULE_HELP, scopeFooter } from './listScope'
import { agentReadCommand } from './agentRead'
import { CliError, usage } from '../core/errors'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'
import { waitForAgents, type WaitUntil } from '../core/agentWait'
import type { AgentRunSnapshot } from '../../../shared/contracts/dto/agentRunState'
import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext } from '../core/command'

const runFields = [
  'nodeId',
  'title',
  'taskNodeId',
  'sessionId',
  'provider',
  'state',
  'blockedReason',
  'blockedSummary',
  'blockedSummary.kind',
  'blockedSummary.questions',
  'turn',
  'turn.id',
  'turn.startedAt',
  'turn.start',
  'lastTransitionAt',
  'source',
  'quality',
  'turnOutcome',
  'lastEndedTurn',
  'lastEndedTurn.id',
  'lastEndedTurn.outcome',
  'lastEndedTurn.endedAt',
  ...lineageFields,
]
const stateWaitRender = {
  ...declaredOutput(
    runFields
      .filter(field => field !== 'title' && !lineageFields.includes(field))
      .concat([
        'completion',
        'completion.nodeId',
        'completion.sessionId',
        'completion.turnId',
        'completion.outcome',
        'endedTurn',
        'endedTurn.id',
        'endedTurn.startedAt',
        'endedTurn.start',
        'endedTurnOutcome',
      ]),
    { until: 'idle', mode: 'all', agents: [{ nodeId: 'node-123' }] },
    { listKey: 'agents' },
  ),
  examples: [
    'opencove agent wait --node node-123 --until idle --fields nodeId,state',
    '{"until":"idle","mode":"all","agents":[{"nodeId":"node-123","state":"idle"}]}',
  ],
}

async function nodeMetadata(ctx: CommandContext, nodeId: string | null) {
  if (nodeId === null) {
    return null
  }
  try {
    return ((await ctx.invoke('node.get', { nodeId })) as GetNodeResult).node
  } catch (error) {
    // A concurrent node deletion must not hide the authoritative runtime snapshot.
    if (error instanceof CliError && error.code === 'node.not_found') {
      return null
    }
    throw error
  }
}
/** agent list covers one Space by default; count live agents of the same filters elsewhere. */
async function agentListScope(ctx: CommandContext, agents: AgentRunSnapshot[]) {
  const input = ctx.input as {
    spaceId?: string
    projectId?: string
    state?: string
    spawnedByNodeId?: string
  }
  const scope = await describeScope(ctx.invoke, {
    projectId: input.projectId ?? null,
    spaceId: input.spaceId ?? null,
  })
  if (!scope.space || !scope.project) {
    return { scope, elsewhere: 0 }
  }
  const wide = (await ctx.invoke('agent.list', {
    projectId: scope.project.id,
    ...(input.state !== undefined ? { state: input.state } : {}),
    ...(input.spawnedByNodeId !== undefined ? { spawnedByNodeId: input.spawnedByNodeId } : {}),
  })) as { agents?: AgentRunSnapshot[] }
  const ids = (list: AgentRunSnapshot[]) =>
    list.map(agent => ({ id: agent.nodeId ?? agent.sessionId }))
  return { scope, elsewhere: countElsewhere(ids(agents), ids(wide.agents ?? [])) }
}

export const agentQueryCommands = [
  defineCommand({
    path: ['agent', 'list'],
    scopedList: true,
    connect: true,
    operation: 'agent.list',
    summary: 'List live agent run states and node titles',
    description:
      'Returns {epoch, seq, agents}, one row per live agent session. Exited sessions are excluded by agent.list (so --state exited returns no rows); use agent get or wait for a known exited node. taskNodeId is the task whose linkedAgentNodeId points here (null if absent/ambiguous). Titles come from node metadata; null means unbound or deleted. turn.startedAt is epoch milliseconds, or absent when no turn is active. ' +
      SCOPE_RULE_HELP,
    options: {
      space: { ...stringOption('Space ID'), defaultSelfUnless: ['spawned-by'] },
      'spawned-by': spawnedByOption,
      state: {
        type: 'string',
        choices: ['working', 'waiting', 'idle', 'exited', 'unknown'],
        valueName: 'working|waiting|idle|exited|unknown',
        description: 'Filter the authoritative run state',
      },
    },
    buildInput: ({ options: o }) => {
      if (
        o.output === 'table' &&
        String(o.fields ?? '')
          .split(',')
          .some(field => /^(agents\.)?blockedSummary(?:\.|$)/.test(field.trim()))
      ) {
        usage('Dialog summaries are available in JSON output only. Use -o json.')
      }
      return {
        spaceId: o.space,
        projectId: o.project,
        state: o.state,
        spawnedByNodeId: o['spawned-by'],
      }
    },
    render: {
      ...declaredOutput(
        runFields,
        { epoch: 'e', seq: 1, agents: [{ nodeId: 'node-123' }] },
        { listKey: 'agents' },
      ),
      defaultLimit: 50,
      fieldDescriptions: lineageFieldDescriptions,
      columns: [
        'nodeId',
        'title',
        'provider',
        'state',
        'blockedReason',
        'turn.startedAt',
        'quality',
      ],
      tableFooter: (value: unknown, count: number) => scopeFooter(value, count, 'agent'),
    },
    examples: [
      'opencove agent list -o table',
      'opencove agent list --space "Review" --state waiting --fields nodeId,title,state,blockedReason',
    ],
    async execute(ctx) {
      const result = (await ctx.invoke('agent.list', ctx.input)) as {
        epoch: string
        seq: number
        agents: AgentRunSnapshot[]
      }
      const rows = await Promise.all(
        result.agents.map(async agent => ({
          agent,
          node: await nodeMetadata(ctx, agent.nodeId),
        })),
      )
      const projects = [
        ...new Set(
          rows.map(({ node }) => node?.projectId ?? (ctx.options.project as string | undefined)),
        ),
      ]
      const linksByProject = new Map(
        await Promise.all(
          projects.map(
            async projectId => [projectId, await projectTaskLinks(ctx, projectId)] as const,
          ),
        ),
      )
      return {
        ...result,
        ...(await agentListScope(ctx, result.agents)),
        agents: rows.map(({ agent, node }) => ({
          ...agent,
          ...lineageProjection(node),
          lastEndedTurn: agent.lastEndedTurn ?? null,
          title: node?.title ?? null,
          taskNodeId: agent.nodeId
            ? (linksByProject
                .get(node?.projectId ?? (ctx.options.project as string | undefined))
                ?.get(agent.nodeId) ?? null)
            : null,
        })),
      }
    },
  }),
  defineCommand({
    path: ['agent', 'get'],
    connect: true,
    operation: 'agent.get',
    summary: 'Inspect an agent run-state snapshot with its node title',
    description:
      'Returns the Worker snapshot plus title and taskNodeId (reverse task-owned link, null if absent/ambiguous), including observed agents inside terminal nodes. A node without registered run state fails with agent.not_found (exit 1); use node get to inspect a terminal/note, or start/resume an agent window. State is runtime evidence, independent of persisted node status. Unknown/degraded is never ready. lastEndedTurn identifies the most recent ended turn with {id, outcome, endedAt} (epoch milliseconds), or null before any end in this incarnation. It persists while the next turn runs and resets on replacement/restart. turnOutcome keeps its legacy behavior: set on end (completed, failed, aborted or unknown), usually cleared on the next start; use lastEndedTurn for identity-bound results.',
    options: { node: stringOption('Node ID', true) },
    buildInput: ({ options: o }) => ({ nodeId: o.node }),
    render: {
      ...declaredOutput(runFields, { nodeId: 'node-123' }),
      fieldDescriptions: lineageFieldDescriptions,
    },
    examples: [
      'opencove agent get --node "Reviewer" --pretty',
      'opencove agent get --node @self --fields state,quality,turn',
    ],
    async execute(ctx) {
      const snapshot = (await ctx.invoke('agent.get', ctx.input)) as AgentRunSnapshot | null
      const nodeId = String(ctx.options.node)
      const node = await nodeMetadata(ctx, nodeId)
      // Terminals can host an agent typed into their shell; other node kinds never have run state.
      if (node && node.kind !== 'agent' && (node.kind !== 'terminal' || snapshot === null)) {
        throw new CliError(
          'agent.not_found',
          1,
          `${JSON.stringify(node.title)} is ${kindWithArticle(node.kind)}, not an agent window.`,
          undefined,
          undefined,
          undefined,
          [`opencove node get --node ${shellWord(nodeId)}`, 'opencove agent list'],
        )
      }
      if (snapshot === null) {
        throw new CliError(
          'agent.not_found',
          1,
          `${JSON.stringify(node?.title ?? nodeId)} has no registered agent run state.`,
          'Start or resume an agent window, then list agents to inspect its run state.',
          undefined,
          undefined,
          ['opencove agent list'],
        )
      }
      return {
        ...snapshot,
        ...lineageProjection(node),
        taskNodeId: (await projectTaskLinks(ctx, node?.projectId)).get(nodeId) ?? null,
        lastEndedTurn: snapshot.lastEndedTurn ?? null,
        title: node?.title ?? null,
      }
    },
  }),
  defineCommand({
    path: ['agent', 'wait'],
    connect: true,
    usage:
      '--node <selector> [--turn <turnId> | --until idle|waiting|exited|turn-end [--node <selector> ...] [--any|--all]] [--timeout <duration>] [options]',
    summary: 'Wait until agents reach a state or finish a turn',
    description: [
      'Wait without sending input. Save turnId: prompt → delivery status → wait --turn <turnId> → read --turn <turnId>. Never resend after timeout.',
      '--turn selects one exact turn and includes provider continuations. All ended outcomes exit 0; check outcome. --until selects idle, waiting, exited or a future turn-end. Idle requires no active turn and nondegraded evidence. --all remembers fulfilled bindings; a session change resets progress; --any stops on the first success OR waiting/exited observation of an unfulfilled target.',
      'Exit codes: 0 condition met; 1 unavailable history; 2 invalid input; 4 authentication or grant-policy refusal; 10 waiting observed (the agent may need the user — inspect before acting); 11 target exited before the condition was met (a PTY exit that ends the selected turn succeeds with outcome unknown); 124 timeout; 130 interruption. --through-waiting continues when waiting is reported; it does not suppress 11. Resolve in OpenCove, inspect agent read --screen with the same connection options and matching session/turn IDs, then repeat the wait. Prefer --turn: turn-end cannot resume an already observed completion. Details: opencove skill wait.',
      'deliveryIds are retained correlations, including refused or uncertain attempts; membership proves neither submission nor consumption. Records expire 30 minutes after resolving and clear on restart: inspect each deliveryId with opencove agent delivery <id>. promptIds are the provider prompt IDs, not delivery IDs.',
    ].join('\n\n'),
    options: {
      node: { ...stringOption('Node ID', true), multiple: true },
      until: {
        type: 'string',
        choices: ['idle', 'waiting', 'exited', 'turn-end'],
        conflicts: ['turn'],
        valueName: 'idle|waiting|exited|turn-end',
        description: 'Condition to observe (default without --turn: idle)',
      },
      turn: {
        ...stringOption('Exact OpenCove turn ID returned by agent prompt'),
        valueName: 'turnId',
        conflicts: ['until', 'any'],
      },
      any: {
        type: 'boolean',
        conflicts: ['all'],
        description:
          'Stop on the first success or waiting/exited observation of an unfulfilled target',
      },
      all: {
        type: 'boolean',
        conflicts: ['any'],
        description: 'Resolve when all selected nodes match (default)',
      },
      'through-waiting': {
        type: 'boolean',
        description: 'Continue waiting when a target reports waiting',
      },
      timeout: {
        type: 'number',
        valueName: 'duration',
        description: 'Overall wait budget, e.g. 30s, 2m or 20000ms (default: 20s; minimum: 250ms)',
      },
    },
    buildInput: ({ options: o }) => {
      if (
        o.turn !== undefined &&
        (String(o.turn).trim() === '' || (o.node as string[]).length !== 1 || o.any)
      ) {
        usage('--turn requires one nonempty turn ID, exactly one --node and no --any.')
      }
      if (
        o.timeout !== undefined &&
        (!Number.isSafeInteger(o.timeout) ||
          Number(o.timeout) < 250 ||
          Number(o.timeout) > 2147483647)
      ) {
        usage(
          'Wait timeout must be whole milliseconds from 250ms (minimum) to 2147483647ms (about 24 days).',
        )
      }
    },
    render: {
      ...stateWaitRender,
      fields: [
        ...stateWaitRender.fields!,
        'turnId',
        'deliveryIds',
        'promptIds',
        'outcome',
        'endedAt',
        'persisted',
        'memoryOnlyReason',
      ],
    },
    selectRender: ({ options: o }) =>
      o.turn !== undefined
        ? declaredOutput(
            [
              'nodeId',
              'sessionId',
              'turnId',
              'deliveryIds',
              'promptIds',
              'outcome',
              'endedAt',
              'persisted',
              'memoryOnlyReason',
              'state',
            ],
            {
              nodeId: 'node-123',
              sessionId: 'session-123',
              turnId: 'turn-123',
              outcome: 'completed',
              state: 'idle',
            },
          )
        : stateWaitRender,
    examples: [
      'opencove agent wait --node node-123 --turn turn-123 --timeout 2m',
      'opencove agent wait --node "Reviewer" --timeout 2m',
      'opencove agent wait --node node-123 --node node-456 --until waiting --any --timeout 30s',
    ],
    async execute(ctx) {
      return waitForAgents({
        nodeIds: ctx.options.node as string[],
        // "Wait until it finishes": without --turn or --until, wait for idle.
        until: (ctx.options.until ??
          (ctx.options.turn === undefined ? 'idle' : undefined)) as WaitUntil,
        turnId: ctx.options.turn as string | undefined,
        any: ctx.options.any === true,
        throughWaiting: ctx.options['through-waiting'] === true,
        timeoutMs: Number(ctx.options.timeout ?? 20000),
        connection: ctx.connection!,
        fetch: ctx.io.fetch,
        signal: ctx.io.signal,
        query: (id, payload, signal) => ctx.invoke(id, payload, { fresh: true, signal }),
      })
    },
  }),
  agentReadCommand,
]
