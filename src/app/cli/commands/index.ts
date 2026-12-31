import { taskNoteCommands } from './taskNotes'
import { projectForRead, treeCommand } from './tree'
import { searchCommand } from './search'
import { eventsCommand } from './events'
import { spaceUpdateCommand } from './spaceUpdate'
import { canvasArrangeCommand } from './canvasArrange'
import { canvasFocusByNameCommand } from './canvasFocus'
import { spaceCreateCommand } from './spaces'
import { readSpaceGit } from './spaceGit'
import { worktreeRenameBranchCommand } from './worktreeRenameBranch'
import {
  projectAddCommand,
  projectGetCommand,
  projectRemoveCommand,
  projectRenameCommand,
} from './projects'
import { spaceArchiveCommand, spaceMoveCommand } from './spaceLifecycle'
import { archivedOption, archivedRender, listArchived } from './spaceArchives'
import { agentStopCommand } from './agentStop'
import { agentRestartCommand } from './agentRestart'
import { activityListCommand } from './activity'
import { operationAccessCatalog, operationAccessInfo } from './operationAccessCatalog'
import { agentHistoryClearCommand } from './agentHistory'
import type { GetSpaceResult } from '../../../shared/contracts/dto'
import { agentDeliveryCommand } from './agentDelivery'
import { agentPromptCommand } from './agent'
import { agentQueryCommands } from './agentQueries'
import { skillCommand } from '../skill/command'
import { declaredOutput } from './declaredOutput'
import { identityCommands } from './identity'
import { projectListOutput, spaceListOutput, spaceGetOutput } from './outputContracts'
import { errorTargets } from './errorTargets'
import { lifecycleCommands } from './lifecycle'
import { ptyAttach } from './pty'
import { pluginCommands } from './plugins'
import { remoteCommands } from './remote'
import { filesystemCommands } from './filesystem'
import { settingsCommands } from './settings'
import * as z from 'zod'
import {
  CONTROL_SURFACE_OPERATIONS,
  getControlSurfaceOperation,
} from '../../../shared/contracts/controlSurface/operations'
import { defineCommand, type Command, type CommandContext } from '../core/command'
import { unknownOperation } from '../core/operationErrors'
import { CliError } from '../core/errors'
import { nodeCommands, stringOption } from './nodes'
import { nodeUpdateCommand } from './nodeUpdate'
import { nodeCreateFilesystemCommands } from './nodeCreateFilesystem'
import { nodeMoveCommand } from './nodeMove'
import { nodeConvertCommand } from './nodeConvert'
import { nodeCopyCommand } from './nodeCopy'
import { terminalCommands } from './terminal'
import { websiteCommands } from './website'
// @compat api-ops-contract
const INPUT_CONTRACTS = ['schema', 'legacy']
export const commands: Command[] = [
  eventsCommand,
  spaceCreateCommand,
  spaceUpdateCommand,
  spaceMoveCommand,
  spaceArchiveCommand,
  canvasArrangeCommand,
  canvasFocusByNameCommand,
  projectAddCommand,
  projectGetCommand,
  projectRenameCommand,
  projectRemoveCommand,
  ...identityCommands,
  agentPromptCommand,
  agentStopCommand,
  agentRestartCommand,
  activityListCommand,
  agentDeliveryCommand,
  agentHistoryClearCommand,
  ...agentQueryCommands,
  skillCommand,
  ...nodeCommands,
  ...nodeCreateFilesystemCommands,
  nodeUpdateCommand,
  nodeMoveCommand,
  nodeConvertCommand,
  nodeCopyCommand,
  ...terminalCommands,
  ...websiteCommands,
  ...taskNoteCommands,
  treeCommand,
  searchCommand,
  ...lifecycleCommands,
  ptyAttach,
  ...pluginCommands,
  ...remoteCommands,
  worktreeRenameBranchCommand,
  ...filesystemCommands,
  ...settingsCommands,
  ...(
    [
      ['ping', 'system.ping'],
      ['status', 'system.capabilities'],
    ] as const
  ).map(([name, operation]) =>
    defineCommand({
      path: [name],
      summary:
        name === 'ping'
          ? 'Ping control surface'
          : 'Show protocol, application and instance versions',
      connect: true,
      operation,
      render: {
        examples: [
          `opencove ${name} --fields ${name === 'ping' ? 'ok' : 'protocolVersion'}`,
          name === 'ping' ? '{"ok":true}' : '{"protocolVersion":2}',
        ],
        fields:
          name === 'ping'
            ? ['ok', 'now', 'pid']
            : [
                'ok',
                'now',
                'pid',
                'protocolVersion',
                'appVersion',
                'instanceId',
                'runtimeReady',
                'deploymentId',
                'runtimeBuild',
                'features',
              ],
      },
      buildInput: () => null,
    }),
  ),
  defineCommand({
    path: ['project', 'list'],
    summary: 'List the projects open in OpenCove',
    connect: true,
    operation: 'project.list',
    buildInput: () => null,
    render: projectListOutput,
  }),
  defineCommand({
    path: ['space', 'list'],
    summary: 'List the Spaces of a project',
    connect: true,
    operation: 'space.list',
    operationAliases: ['space.listArchived'],
    // Without --project the archive read finds its project first, as the plain list does.
    selectOperation: ({ options: o }) =>
      o.archived && o.project !== undefined ? 'space.listArchived' : 'space.list',
    options: { project: stringOption('Project ID'), archived: archivedOption },
    buildInput: ({ options: o }) => (o.project ? { projectId: o.project } : null),
    render: spaceListOutput,
    selectRender: ({ options: o }) => (o.archived ? archivedRender : spaceListOutput),
    description:
      'Rows carry nodeIds and nodeCount, not the nodes (--fields nodes adds them). rect is {x,y,width,height} in canvas coordinates, or null; boundary describes the Space’s access scope.',
    async execute(ctx) {
      const { input, invoke, options } = ctx
      if (options.archived) {
        return listArchived(ctx)
      }
      const result = (await invoke(
        'space.list',
        input ?? { projectId: await projectForRead(ctx, 'space list') },
      )) as import('../../../shared/contracts/dto').ListSpacesResult
      const includeNodes = String(options.fields ?? '')
        .split(',')
        .some(field => /^((spaces\.)?nodes)(\.|$)/.test(field.trim()))
      return {
        ...result,
        spaces: result.spaces.map(({ nodes, ...space }) => ({
          ...space,
          ...(result.projectId ? { projectId: result.projectId } : {}),
          nodeCount: space.nodeIds?.length ?? nodes?.length ?? 0,
          ...(includeNodes ? { nodes } : {}),
        })),
      }
    },
  }),
  defineCommand({
    path: ['space', 'get'],
    summary: 'Read one Space: rectangle, directory, members; --git adds branch and changes',
    description:
      'rect is {x,y,width,height} in canvas coordinates, or null if never saved; boundary describes the Space’s access scope.',
    connect: true,
    operation: 'space.get',
    render: spaceGetOutput,
    options: {
      space: stringOption('Space ID', true),
      git: {
        type: 'boolean',
        description: 'Add branch, changes and pull request (Git reads)',
      },
    },
    buildInput: ({ options: o }) => ({ spaceId: o.space }),
    async execute({ invoke, input, options }) {
      // activeSpaceId is the project's default Space, not the one read: it is left out.
      const { activeSpaceId: _projectDefault, ...result } = (await invoke(
        'space.get',
        input,
      )) as GetSpaceResult
      const space = {
        ...result.space,
        projectId: result.projectId,
        nodeCount: result.space.nodeIds?.length ?? result.space.nodes?.length ?? 0,
      }
      if (!options.git) {
        return { ...result, space }
      }
      const { git, warnings } = await readSpaceGit(invoke, result.space, result.projectId)
      return { ...result, space: { ...space, git }, warnings }
    },
  }),
  defineCommand({
    path: ['api', 'ops'],
    readOnly: true,
    summary: 'List Control Surface operations with their kind and CLI command',
    get description() {
      return `The full catalog is large, about ${Math.round(Buffer.byteLength(JSON.stringify(operationCatalog())) / 1024)} KB: start with --domains (rows: domain, operations, schema, commandOperations), then --prefix or --search with --fields. Inside OpenCove access is your Worker policy: allowed, denied or constrained; offline it is unknown.`
    },
    connect: false,
    options: {
      domains: {
        type: 'boolean',
        description: 'Count operations and command-kind operations by domain',
      },
      search: {
        type: 'string',
        valueName: 'text',
        description: 'Match operation IDs or summaries, ignoring case',
      },
      prefix: {
        type: 'string',
        valueName: 'domain',
        description: 'Filter by operation domain, such as node or filesystem',
      },
      kind: {
        type: 'string',
        valueName: 'query|command',
        choices: ['query', 'command'],
        description: 'Filter by operation kind',
      },
      // @compat api-ops-contract
      contract: {
        type: 'string',
        valueName: INPUT_CONTRACTS.join('|'),
        choices: INPUT_CONTRACTS,
        description: 'Filter by input contract availability',
        retired:
          '--contract has no use any more: every operation has a schema. It will be removed in a later version.',
      },
    },
    async execute({ options: o, io, invoke }) {
      const policy = await readWorkerPolicy({ io, invoke }, 'system.operations', {})
      const operations = operationCatalog(policy).filter(
        op =>
          (!o.kind || op.kind === o.kind) &&
          /* @compat api-ops-contract */ (!o.contract || op.contract === o.contract) &&
          (!o.search ||
            `${op.id} ${op.summary}`.toLowerCase().includes(String(o.search).toLowerCase())) &&
          (!o.prefix || op.id.startsWith(String(o.prefix).replace(/\.$/, '') + '.')),
      )
      if (!o.domains) {
        return operations
      }
      const domains = new Map<
        string,
        { domain: string; operations: number; schema: number; commandOperations: number }
      >()
      for (const op of operations) {
        const domain = op.id.split('.')[0]
        const row = domains.get(domain) ?? {
          domain,
          operations: 0,
          // @compat api-ops-contract
          schema: 0,
          commandOperations: 0,
        }
        row.operations++
        row.schema++
        row.commandOperations += Number(op.kind === 'command')
        domains.set(domain, row)
      }
      return [...domains.values()]
    },
    selectRender: ({ options }) =>
      options.domains
        ? {
            list: true,
            fields: ['domain', 'operations', 'schema', 'commandOperations'],
            columns: ['domain', 'operations', 'schema', 'commandOperations'],
          }
        : commands.find(c => c.path.join(' ') === 'api ops')!.render!,
    render: {
      list: true,
      examples: [
        'opencove api ops --prefix node --fields id,cliCommand',
        '[{"id":"node.create","cliCommand":"opencove node create"}, ...]',
      ],
      fields: [
        'id',
        'kind',
        'contract',
        'summary',
        'cliCommand',
        'scope',
        'access',
        'allowed',
        'reason',
        'policyVersion',
        'rejectedFields',
        'class',
      ],
      columns: ['id', 'kind', 'contract', 'cliCommand', 'scope', 'access'],
    },
  }),
  defineCommand({
    path: ['api', 'schema'],
    readOnly: true,
    render: declaredOutput(
      [
        '$schema',
        'type',
        'properties',
        'required',
        'oneOf',
        'anyOf',
        'allOf',
        'additionalProperties',
        'items',
        '$defs',
        '$ref',
        'description',
        'enum',
        'const',
        'not',
        'access',
        'allowed',
        'reason',
        'policyVersion',
        'rejectedFields',
        'class',
      ],
      { $schema: 'https://json-schema.org/draft/2020-12/schema' },
    ),
    summary: 'Show the input JSON Schema for an operation',
    description:
      'Works offline. Inside OpenCove, access, reason and rejectedFields describe your permissions; a field in the schema may still be refused.',
    connect: false,
    positionals: [{ name: 'operation-id', required: true }],
    options: {
      variant: {
        ...stringOption('Select one input kind from a discriminated union'),
        valueName: 'kind',
        choices: ({ positionals }) =>
          schemaVariants(positionals[0]).map(({ kind }) => String(kind)),
      },
    },
    async execute({ positionals, options, io, invoke }) {
      const op = getControlSurfaceOperation(positionals[0])
      if (!op) {
        unknownOperation(positionals[0])
      }
      let input: z.ZodType = op.input
      if (options.variant !== undefined) {
        input = schemaVariants(op.id).find(({ kind }) => kind === options.variant)!.branch
      }
      const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'throw', reused: 'ref' })
      const policy = await readWorkerPolicy({ io, invoke }, 'system.operation.describe', {
        id: op.id,
      })
      return {
        ...schema,
        ...(io.env.OPENCOVE_ENV === '1'
          ? (operationAccessInfo(policy) ?? { access: 'unknown' })
          : {}),
      }
    },
  }),
  defineCommand({
    path: ['api', 'call'],
    rawQueryFields: true,
    serverValidation: true,
    summary: 'Invoke a registered operation',
    description:
      'The input is sent as-is: IDs must be full IDs; @self, names and ID prefixes work only in the dedicated commands (node get --node "@self" --fields id resolves one).',
    connect: true,
    positionals: [{ name: 'operation-id', required: true }],
    options: {
      input: {
        type: 'json',
        description: 'Pass the operation input as JSON',
        valueName: 'json',
        fileVariant: true,
      },
    },
    buildInput: ({ options: o }) => o.input ?? null,
  }),
]

async function readWorkerPolicy(
  ctx: Pick<CommandContext, 'io' | 'invoke'>,
  id: Parameters<CommandContext['invoke']>[0],
  payload: unknown,
): Promise<unknown> {
  if (ctx.io.env.OPENCOVE_ENV !== '1') {
    return
  }
  try {
    return await ctx.invoke(id, payload)
  } catch (error) {
    // Older Workers can lack discovery; authorization and transport errors stay visible.
    if (
      !(error instanceof CliError) ||
      error.exitCode === 4 ||
      error.code !== 'common.invalid_input'
    ) {
      throw error
    }
    return undefined
  }
}

for (const command of [...remoteCommands, ...pluginCommands, ...lifecycleCommands, ptyAttach]) {
  if (command.examples) {
    continue
  }
  const values: Record<string, string> = {
    id: 'sample',
    directory: './plugin',
    repository: 'https://github.com/example/plugin.git',
    'candidate-id': 'candidate-123',
    revision: 'revision-123',
    command: 'status',
    skill: 'usage',
  }
  const args = [
    ...command.path,
    ...(command.positionals ?? []).map(p => values[p.name] ?? 'sample'),
  ]
  for (const [name, spec] of Object.entries(command.options ?? {})) {
    if (!spec.required) {
      continue
    }
    args.push(
      `--${name}`,
      (
        {
          hostname: 'worker.example.com',
          port: '4312',
          'remote-token': 'remote-token',
          'root-path': '/workspace',
          prompt: '"Review the project"',
        } as Record<string, string>
      )[name] ?? `${name}-123`,
    )
  }
  command.examples = [`opencove ${args.join(' ')}`]
}

// The generic API command uses these same command declarations for known operations.
for (const command of commands) {
  command.errorTargets = errorTargets
}
function dedicatedCommand(id: string): string | undefined {
  const command = commands.find(
    c => c.operation === id || c.operationAliases?.some(alias => alias === id),
  )
  return command ? (command.operationCommand ?? `opencove ${command.path.join(' ')}`) : undefined
}

function operationCatalog(policy?: unknown) {
  const access = operationAccessCatalog(policy)
  return CONTROL_SURFACE_OPERATIONS.map(({ id, kind, contract, summary, scope }) => ({
    id,
    kind,
    // @compat api-ops-contract
    contract,
    summary,
    cliCommand: dedicatedCommand(id),
    scope,
    ...(access.get(id) ?? { access: 'unknown' as const }),
  }))
}

function schemaVariants(id: string) {
  const op = getControlSurfaceOperation(id)
  if (!op && id) {
    unknownOperation(id)
  }
  const input = op?.input
  return input instanceof z.ZodDiscriminatedUnion
    ? input.options.flatMap(branch => {
        if (!(branch instanceof z.ZodObject) || !(branch.shape.kind instanceof z.ZodLiteral)) {
          return []
        }
        return [...branch.shape.kind.values].map(kind => ({ kind, branch }))
      })
    : []
}
