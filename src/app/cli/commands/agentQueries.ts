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
import { countElsewhere, describeScope, scopeFooter } from './listScope'
import { agentReadCommand } from './agentRead'
import { CliError, usage } from '../core/errors'
import { stringOption } from './nodes'
import { declaredOutput } from './declaredOutput'
import { waitForAgents, type WaitUntil } from '../core/agentWait'
import type { AgentRunSnapshot } from '../../../shared/contracts/dto/agentRunState'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
import { createdByCaller } from './bulkSelection'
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

/**
 * Who started each agent: the caller (createdByYou, derived as bulk dry runs derive it: the
 * caller or a node it started) or the title of the node that did. One node.list for both.
 */
async function startedBy(ctx: CommandContext, projectId: string | null, any: boolean) {
  if (!any) {
    return { mine: () => false, title: () => '-' }
  }
  const listed = (await ctx.invoke('node.list', {
    ...(projectId ? { projectId } : {}),
  })) as ListNodesResult
  const mine = await createdByCaller(ctx, projectId, listed)
  const titles = new Map(listed.nodes.map(node => [node.id, node.title]))
  return {
    mine,
    title: (nodeId: string | null, spawnedBy: string | null) =>
      nodeId && mine(nodeId) ? 'you' : ((spawnedBy && titles.get(spawnedBy)) ?? '-'),
  }
}

export const agentQueryCommands = [
  defineCommand({
    path: ['agent', 'list'],
    scopedList: true,
    connect: true,
    operation: 'agent.list',
    summary: 'List running agents with their work state',
    description:
      'One row per live agent session; an exited one is not listed (agent get reads it). state is the work state; taskNodeId is the linked task, or null.',
    options: {
      space: { ...stringOption('Space ID'), defaultSelfUnless: ['spawned-by'] },
      'spawned-by': spawnedByOption,
      state: {
        type: 'string',
        choices: ['working', 'waiting', 'idle', 'exited', 'unknown'],
        valueName: 'working|waiting|idle|exited|unknown',
        description: 'Only agents in this work state',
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
        [...runFields, 'createdByYou'],
        { epoch: 'e', seq: 1, agents: [{ nodeId: 'node-123' }] },
        { listKey: 'agents' },
      ),
      defaultLimit: 50,
      fieldDescriptions: lineageFieldDescriptions,
      columns: [
        'nodeId',
        'title',
        'by',
        'provider',
        'state',
        'blockedReason',
        'turn.startedAt',
        'lastTurn',
        'quality',
      ],
      // The outcome of the last ended turn: empty for an agent that never finished one.
      tableFields: { lastTurn: ['lastEndedTurn.outcome'], by: ['startedBy'] },
      tableFooter: (value: unknown, count: number) => scopeFooter(value, count, 'agent'),
    },
    examples: [
      'opencove agent list',
      'opencove agent list --state waiting',
      'opencove agent list --fields nodeId,title,state',
      'opencove agent list -o table',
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
      const scoped = await agentListScope(ctx, result.agents)
      const by = await startedBy(ctx, scoped.scope.project?.id ?? null, rows.length > 0)
      return {
        ...result,
        ...scoped,
        agents: rows.map(({ agent, node }) => ({
          ...agent,
          ...lineageProjection(node),
          ...(agent.nodeId && by.mine(agent.nodeId) ? { createdByYou: true } : {}),
          // Only the table shows who started an agent by title (the BY column).
          ...(ctx.options.output === 'table'
            ? { startedBy: by.title(agent.nodeId, node?.spawnedBy ?? null) }
            : {}),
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
    summary: "Read one agent's work state, current turn and title",
    description:
      'Also reads an agent running inside a terminal; a node without run state is agent.not_found (exit 1). unknown or degraded is never ready. lastEndedTurn {id, outcome, endedAt} stays while the next turn runs; use it rather than turnOutcome.',
    options: { node: stringOption('Node ID', true) },
    buildInput: ({ options: o }) => ({ nodeId: o.node }),
    render: {
      ...declaredOutput(runFields, { nodeId: 'node-123' }),
      fieldDescriptions: lineageFieldDescriptions,
    },
    examples: [
      'opencove agent get Reviewer',
      'opencove agent get --node node-123 --fields state,turn,lastEndedTurn',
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
    readOnly: true,
    connect: true,
    usage:
      '--node <selector> [--turn <turnId> | --until idle|waiting|exited|turn-end [--node <selector> ...] [--any|--all]] [--timeout <duration>] [options]',
    summary: 'Wait until agents reach a state or finish a turn',
    description: [
      'Sends no input. Prefer --turn <turnId> from agent prompt: it follows that turn, provider continuations included, and every ended outcome exits 0 (check outcome); turn-end sees only a turn ending after the wait starts. Never resend after a timeout: wait again.',
      'Exit codes: 0 met; 1 history unavailable; 10 waiting (the user must answer in OpenCove; --through-waiting keeps waiting); 11 exited first (an exit that ends the selected turn is 0, outcome unknown); 124 timeout. deliveryIds are correlations, not proof of delivery: agent delivery <id> checks one. Details: opencove skill wait.',
    ].join('\n\n'),
    options: {
      node: { ...stringOption('Node ID', true), multiple: true },
      until: {
        type: 'string',
        choices: ['idle', 'waiting', 'exited', 'turn-end'],
        conflicts: ['turn'],
        valueName: 'idle|waiting|exited|turn-end',
        description: 'Condition (default without --turn: idle)',
      },
      turn: {
        ...stringOption('Turn ID from agent prompt'),
        valueName: 'turnId',
        conflicts: ['until', 'any'],
      },
      any: {
        type: 'boolean',
        conflicts: ['all'],
        description: 'Stop at the first target that meets it, waits or exits',
      },
      all: {
        type: 'boolean',
        conflicts: ['any'],
        description: 'Wait until every target meets it (default)',
      },
      'through-waiting': {
        type: 'boolean',
        description: 'Keep waiting when a target waits for the user',
      },
      timeout: {
        type: 'number',
        valueName: 'duration',
        description: 'Wait budget, e.g. 30s or 2m (default 20s)',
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
