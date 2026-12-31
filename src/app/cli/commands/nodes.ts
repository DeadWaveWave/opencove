import {
  prepareAgentBatch,
  recoverAgentBatchPreflight,
  createAgentBatch,
  agentBatchExitCode,
  agentBatchText,
  agentBatchOutput,
} from './nodeCreateAgentBatch'
import { NODE_MAX_SIZE_BY_KIND, NODE_MIN_SIZE_BY_KIND } from '../../../shared/types/nodeSizeLimits'
import { assertNever } from '../../../shared/utils/assertNever'
import type { ManagedCanvasNodeKind } from '../../../shared/contracts/dto/nodeControl'
import { hasNodeFrameCoordinates, NODE_NEAR_FRAME_ERROR } from '../../../shared/utils/nodeNearFrame'
import { mutateNode } from './nodeMutation'
import { nodeDeleteCommand } from './nodeDelete'
import { filterByState, stateOptionDescription, validateStateFilter } from './nodeState'
import {
  allowOverlapOption,
  colorOption,
  geometryOptions,
  labelColorInput,
  requestedFrame,
} from './nodeGeometry'
import { validateTurnWaitOptions } from '../core/agentTurnComposition'
import { spawnedByOption } from '../core/nodeLineage'
import { kindWithArticle } from '../core/kindWording'
import { nodeAgentMetadata } from '../core/agentMetadata'
import type {
  CanvasNodeSummaryDto,
  ListNodesResult,
} from '../../../shared/contracts/dto/nodeControl'
import { filterByTitle, nodeListScope, titleFilterOption } from './listScope'
import { noticeUnlistedNodes, unlistedNodesResult } from './unlistedNodes'
import { canvasFocusOutput } from './outputContracts'
import { withDetailFields } from '../core/nodeFields'
import {
  nodeDetailFields,
  nodeListOutput,
  nodeGetOutput,
  nodeText,
  nodeKindOutput,
  createdAgentWaitOutput,
} from './outputContracts'
import { defineCommand, type CommandArgs, type OptionSpec } from '../core/command'
import { usage } from '../core/errors'
import { SELECTABLE_AGENT_PROVIDERS } from '../../../shared/contracts/agentProviderSelection'
const nodeContentHelp =
  'Content by kind: note → data.text; task → data.requirement, data.status, data.priority, data.tags; website → data.url; document/folder → data.path; agent/terminal → status, sessionId.'
const optionChoices: Record<string, readonly string[]> = {
  'Node kind': [
    'note',
    'task',
    'website',
    'agent',
    'terminal',
    'plugin',
    'document',
    'folder',
    'image',
    'role',
  ],
  Priority: ['low', 'medium', 'high', 'urgent'],
  Status: ['todo', 'doing', 'ai_done', 'done'],
  'Session mode': ['shared', 'incognito', 'profile'],
  Provider: [...SELECTABLE_AGENT_PROVIDERS, ''],
}
const optionText: Record<string, [string, string]> = {
  'Node ID': ['id', 'Target node'],
  'Node kind': [
    'kind',
    'Only this kind: note, task, website, agent, terminal, plugin, document, folder, image, role',
  ],
  'Note text': ['text', 'Set the note contents'],
  Requirement: ['text', 'Describe the task requirement'],
  Priority: ['low|medium|high|urgent', 'Set the task priority'],
  Tag: ['tag', 'Add a task tag; repeat to add more'],
  Status: ['todo|doing|ai_done|done', 'Set the task status'],
  URL: ['url', 'Set the website address'],
  'Session mode': ['shared|incognito|profile', 'Choose the browser session mode'],
  Profile: ['id', 'Select a browser or terminal profile'],
  'Agent prompt': ['text', 'First prompt'],
  Provider: ['id', `${SELECTABLE_AGENT_PROVIDERS.join('|')} (default: Settings)`],
  Model: ['id', 'Agent model'],
  Shell: ['path', 'Shell executable'],
  Command: ['command', 'Run this command in the terminal'],
  Title: ['text', 'Set the node title'],
  'Project ID': ['id', 'Target project'],
  'Space ID': ['id', 'Target Space'],
}
export const stringOption = (description: string, required = false): OptionSpec => ({
  type: 'string',
  description: optionText[description]?.[1] ?? description,
  valueName: optionText[description]?.[0] ?? description.toLowerCase().replaceAll(' ', '-'),
  required,
  choices: optionChoices[description],
})
export const locatorOptions: Record<string, OptionSpec> = {
  space: { ...stringOption('Space ID') },
  'space-name': { type: 'string', valueName: 'name', description: 'Find a space by its name' },
  worker: {
    type: 'string',
    valueName: 'id-or-name',
    description: 'Select the worker that owns the space',
  },
  branch: { type: 'string', valueName: 'branch', description: 'Match the space by Git branch' },
  path: {
    type: 'string',
    valueName: 'absolute-path',
    description: 'Match the space by working directory',
  },
  project: { ...stringOption('Project ID') },
}
export function locator(o: Record<string, unknown>, required = false) {
  const modes = [o.space, o['space-name'], o.worker && o.branch, o.worker && o.path].filter(
    v => v !== undefined && v !== false,
  ).length
  if (modes > 1 || (o.worker && !o.branch && !o.path) || (!o.worker && (o.branch || o.path))) {
    usage(
      `Conflicting space locator flags: ${['space', 'space-name', 'worker', 'branch', 'path']
        .filter(key => o[key] !== undefined)
        .map(key => '--' + key)
        .join(', ')}`,
      'Choose exactly one space locator mode.',
    )
  }
  if (!modes) {
    if (required) {
      usage('Missing space locator')
    }
    return undefined
  }
  if (o.space !== undefined) {
    return { kind: 'spaceId', spaceId: o.space }
  }
  if (o['space-name'] !== undefined) {
    return { kind: 'spaceName', name: o['space-name'], projectId: o.project }
  }
  return {
    kind: o.branch !== undefined ? 'workerBranch' : 'workerPath',
    worker: o.worker,
    ...(o.branch !== undefined ? { branch: o.branch } : { path: o.path }),
    projectId: o.project,
  }
}
export function data(kind: ManagedCanvasNodeKind, o: Record<string, unknown>, create: boolean) {
  switch (kind) {
    case 'note':
      return { text: o.text ?? (create ? '' : undefined) }
    case 'task':
      return {
        requirement: o.requirement,
        priority: o.priority ?? (create ? 'medium' : undefined),
        tags: o['clear-tags'] ? [] : (o.tag ?? (create ? [] : undefined)),
        status: o.status,
      }
    case 'agent':
      return {
        prompt: o.prompt ?? '',
        provider: o.provider,
        model: o.model,
        ...(o.task === undefined ? {} : { taskNodeId: o.task }),
        ...(o['full-access'] === undefined ? {} : { agentFullAccess: o['full-access'] === true }),
      }
    case 'terminal':
      return { shell: o.shell, command: o.command, profileId: o.profile }
    case 'document':
    case 'folder':
      // The path is a positional word, resolved by the create command itself.
      return {}
    case 'website':
      return {
        url: o.url,
        pinned: create ? !!o.pinned : o.pinned === undefined ? undefined : o.pinned === true,
        sessionMode: o['session-mode'] ?? (create ? 'shared' : undefined),
        profileId: o.profile,
      }
    default:
      return assertNever(kind)
  }
}
const rootCanvasOption: OptionSpec = {
  type: 'boolean',
  description: 'On the root canvas, outside every Space',
  conflicts: ['space', 'space-name', 'worker', 'branch', 'path'],
}
export const nodeLocatorOptions: Record<string, OptionSpec> = {
  ...locatorOptions,
  space: { ...locatorOptions.space, defaultSelfUnless: ['root-canvas', 'spawned-by'] },
  'root-canvas': rootCanvasOption,
}
const kinds = ['note', 'task', 'website', 'agent', 'terminal'] as const
const NO_WINDOW_MESSAGE = 'No OpenCove window shows this project; nothing was focused.'
export const nodeCommands = [
  defineCommand({
    path: ['node', 'list'],
    summary: 'List nodes of every kind; for one kind use task|note|terminal|website list',
    description:
      "Rows are summaries: note → data.preview, data.chars (node get → data.text); task → data.requirement, data.status, data.priority, data.tags; website → data.url; agent/terminal → status, sessionId. Top-level status is an agent window's lifecycle (running, standby, exited, failed, stopped), not whether it works: agentState {state, quality, turnId} says that.",
    targetSpace: 'optional',
    currentContainer: true,
    scopedList: true,
    connect: true,
    operation: 'node.list',
    options: {
      ...nodeLocatorOptions,
      'root-canvas': {
        ...rootCanvasOption,
        description: "List only nodes on the project's root canvas, outside every Space",
      },
      kind: { ...stringOption('Node kind'), inputPath: 'kind' },
      state: { type: 'string', valueName: 'state', description: stateOptionDescription },
      title: titleFilterOption,
      'spawned-by': spawnedByOption,
    },
    validateBeforeConnect: ({ options: o }) => validateStateFilter(o.kind, o.state),
    buildInput: ({ options: o }) => ({
      space: locator(o),
      projectId: o.project,
      kind: o.kind,
      spawnedByNodeId: o['spawned-by'],
    }),
    render: nodeListOutput,
    async execute(ctx) {
      const { unlistedNodes = [], ...result } = (await ctx.invoke(
        'node.list',
        ctx.input,
      )) as ListNodesResult
      const input = ctx.input as { kind?: unknown; spawnedByNodeId?: unknown }
      const rootCanvas = ctx.options['root-canvas'] === true
      // Filter before any output limit, so --limit counts matching nodes only.
      const keep = (nodes: CanvasNodeSummaryDto[]) =>
        filterByTitle(filterByState(nodes, ctx.options.state), ctx.options.title)
      const nodes = keep(
        rootCanvas ? result.nodes.filter(node => node.spaceId === null) : result.nodes,
      )
      const unlisted = filterByTitle(unlistedNodes, ctx.options.title).filter(
        node => !rootCanvas || node.spaceId === null,
      )
      const scoped = await nodeListScope(
        ctx,
        result,
        nodes,
        { kind: input.kind, spawnedByNodeId: input.spawnedByNodeId, rootCanvas },
        keep,
      )
      const rows = await nodeAgentMetadata(nodes, ctx, result)
      const detailed = await withDetailFields(ctx, rows, {
        ...nodeListOutput,
        detailFields: nodeDetailFields,
      })
      // Last, so that the stderr of a run that fails is its error alone.
      noticeUnlistedNodes(ctx, unlisted)
      return {
        ...result,
        ...scoped,
        nodes: detailed.nodes,
        ...unlistedNodesResult(unlisted),
        ...(detailed.unavailable.length
          ? {
              warnings: [
                ...((result as { warnings?: string[] }).warnings ?? []),
                'detail_unavailable',
              ],
              detailUnavailable: detailed.unavailable,
            }
          : {}),
      }
    },
  }),
  defineCommand({
    path: ['node', 'get'],
    summary: 'Read one node with its content',
    connect: true,
    operation: 'node.get',
    render: { ...nodeGetOutput, text: nodeText },
    description: nodeContentHelp,
    options: { node: stringOption('Node ID', true) },
    buildInput: ({ options: o }) => ({ nodeId: o.node }),
  }),
  nodeDeleteCommand,
  ...(['create', 'update'] as const).flatMap(action =>
    kinds.map(kind => {
      const create = action === 'create'
      const specific: Record<string, OptionSpec> =
        !create && (kind === 'agent' || kind === 'terminal')
          ? {}
          : kind === 'note'
            ? { text: { ...stringOption('Note text'), fileVariant: true } }
            : kind === 'task'
              ? {
                  requirement: { ...stringOption('Requirement', create), fileVariant: true },
                  priority: stringOption('Priority'),
                  tag: {
                    ...stringOption('Tag'),
                    description: create
                      ? 'Set task tags; repeat for each tag'
                      : 'Replace all tags; repeat for each tag in the new list',
                    multiple: true,
                  },
                  ...(!create
                    ? {
                        'clear-tags': {
                          type: 'boolean' as const,
                          description: 'Remove all task tags',
                          conflicts: ['tag'],
                        },
                      }
                    : {}),
                  ...(!create ? { status: stringOption('Status') } : {}),
                }
              : kind === 'website'
                ? {
                    url: stringOption('URL', create),
                    pinned: {
                      type: 'boolean',
                      description: create
                        ? 'Keep the website pinned'
                        : 'Pin the website; --no-pinned unpins it',
                    },
                    'session-mode': stringOption('Session mode'),
                    profile: stringOption('Profile'),
                  }
                : kind === 'agent'
                  ? {
                      prompt: { ...stringOption('Agent prompt'), fileVariant: true },
                      'prompts-file': {
                        type: 'string',
                        valueName: 'path',
                        description: 'JSON array of 1–10 {prompt, title?}; needs --wait',
                        conflicts: [
                          'prompt',
                          'prompt-file',
                          'title',
                          'task',
                          'frame',
                          'x',
                          'y',
                          'width',
                          'height',
                          'quiet',
                          'fields',
                          'focus',
                          'limit',
                        ],
                      },
                      wait: {
                        type: 'boolean',
                        description: 'Wait for the first turn',
                      },
                      read: {
                        type: 'boolean',
                        description: "Include the first turn's reply; needs --wait",
                      },
                      timeout: {
                        type: 'number',
                        valueName: 'duration',
                        description: 'First-turn wait budget (default 20s)',
                      },
                      provider: stringOption('Provider'),
                      model: stringOption('Model'),
                      task: {
                        type: 'string',
                        selector: 'node',
                        valueName: 'selector',
                        description: 'Link a task (to run one: opencove task run --task <task>)',
                      },
                      'full-access': {
                        type: 'boolean',
                        description:
                          'Turn Full Access on (--no-full-access: off); omit to follow Settings',
                      },
                    }
                  : {
                      shell: stringOption('Shell'),
                      command: stringOption('Command'),
                      profile: stringOption('Profile'),
                    }
      return defineCommand({
        path: ['node', action, kind],
        summary: `${create ? 'Create' : 'Update'} ${kindWithArticle(kind)} node`,
        description: create
          ? kind === 'agent'
            ? 'Prompt rules: opencove help access. With --wait every ended turn exits 0: check outcome. After a timeout or error it exists: never create it again (agent wait, agent read). --prompts-file prints {index, ok, result|error} per entry.'
            : kind === 'terminal'
              ? 'To run a command and wait for its exit or output, use opencove terminal run.'
              : undefined
          : kind === 'agent' || kind === 'terminal'
            ? 'The title stays when the session changes.'
            : undefined,
        targetSpace: create ? 'required' : undefined,
        currentContainer: create,
        connect: true,
        quietIdPath: create ? 'node.id' : undefined,
        operation: `node.${action}`,
        render: nodeKindOutput(kind, create),
        selectRender:
          create && kind === 'agent'
            ? ({ options }) =>
                options['prompts-file'] !== undefined
                  ? { list: true }
                  : options.wait
                    ? createdAgentWaitOutput()
                    : nodeKindOutput(kind, create)
            : undefined,
        operationCommand: `opencove node ${action}`,
        ...(create && kind === 'agent'
          ? {
              prepare: prepareAgentBatch,
              recoverPreflight: recoverAgentBatchPreflight,
              exitCode: agentBatchExitCode,
              outputValue: agentBatchOutput,
              textOutput: agentBatchText,
            }
          : {}),
        options: {
          ...specific,
          ...(create ? nodeLocatorOptions : { node: stringOption('Node ID', true) }),
          title: {
            ...stringOption('Title'),
            ...(kind === 'agent' || kind === 'terminal'
              ? {
                  description: 'Set a fixed window name; omit on creation to keep automatic titles',
                }
              : {}),
          },
          frame: {
            type: 'json',
            description: `x, y, width, height as JSON; ${kind}: width ${NODE_MIN_SIZE_BY_KIND[kind].width}–${NODE_MAX_SIZE_BY_KIND[kind].width}, height ${NODE_MIN_SIZE_BY_KIND[kind].height}–${NODE_MAX_SIZE_BY_KIND[kind].height}`,
            valueName: 'json',
          },
          ...geometryOptions,
          'allow-overlap': allowOverlapOption,
          ...(create ? {} : { color: colorOption }),
          ...(create
            ? {
                near: {
                  type: 'string' as const,
                  selector: 'node' as const,
                  valueName: 'selector',
                  description: 'Place next to this node (@self for helpers)',
                },
                focus: { type: 'boolean' as const, description: 'Show it in the window' },
              }
            : {}),
        },
        examples: (create
          ? {
              note: [
                'opencove node create note --near @self --text "Review the release notes"',
                'opencove node create note --title Progress --text-file ./notes.md -q',
                "printf 'Build green\\n' | opencove node create note --near @self --text-file -",
                'opencove node create note --root-canvas --text "Review"',
              ],
              task: [
                'opencove node create task --near @self --requirement "Review the release notes"',
                'opencove node create task --title Review --requirement-file ./spec.md --priority high -q',
                'opencove node create task --space Review --requirement "Check the changelog" --tag docs',
              ],
              website: [
                'opencove node create website --near @self --url http://localhost:5173/',
                'opencove node create website --url https://example.com --title Docs --pinned -q',
              ],
              agent: [
                'opencove node create agent --near @self --prompt "Review" --wait --read',
                'opencove node create agent --near @self --provider codex --prompt "Fix lint" -q',
              ],
              terminal: [
                'opencove node create terminal --near @self',
                'opencove node create terminal --near @self --command "pnpm dev" --title "Dev server" -q',
              ],
            }
          : {
              note: [
                'opencove node update note Progress --text "Build green"',
                'opencove node update note node-123 --title Review',
              ],
              task: [
                'opencove node update task Review --status doing',
                'opencove node update task node-123 --requirement-file ./spec.md --priority high',
              ],
              website: [
                'opencove node update website Preview --url http://localhost:5173/',
                'opencove node update website node-123 --no-pinned',
              ],
              agent: [
                'opencove node update agent node-123 --title Reviewer',
                'opencove node update agent Reviewer --width 600 --height 800',
              ],
              terminal: [
                'opencove node update terminal node-123 --title "Dev server"',
                'opencove node update terminal "Dev server" --color green',
              ],
            })[kind],
        buildInput: ({ options: o }: CommandArgs) => {
          const frame = requestedFrame(o)
          if (create && o.near !== undefined && hasNodeFrameCoordinates(frame)) {
            usage(NODE_NEAR_FRAME_ERROR)
          }
          if (create && kind === 'agent') {
            validateTurnWaitOptions(o)
            if (
              o.wait &&
              o['prompts-file'] === undefined &&
              (typeof o.prompt !== 'string' || !o.prompt.trim())
            ) {
              usage(
                '--wait requires an initial prompt: start it with --prompt, or send one later with agent prompt --wait.',
              )
            }
          }
          const targetSpace = create ? locator(o) : undefined
          return {
            kind,
            ...(create
              ? targetSpace
                ? { space: targetSpace }
                : { projectId: o.project }
              : { nodeId: o.node }),
            ...(create && o.near !== undefined
              ? {
                  near: {
                    nodeId: o.near,
                    target: o['root-canvas'] ? 'root-canvas' : 'reference-container',
                  },
                  ...(o.project !== undefined ? { projectId: o.project } : {}),
                }
              : {}),
            title: o.title,
            frame,
            ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
            ...(create ? {} : labelColorInput(o)),
            ...(create || (kind !== 'agent' && kind !== 'terminal')
              ? { data: data(kind, o, create) }
              : {}),
          }
        },
        execute: ctx =>
          create && kind === 'agent' && ctx.options['prompts-file'] !== undefined
            ? createAgentBatch(ctx)
            : mutateNode(ctx, kind, create),
      })
    }),
  ),
  ...(['node', 'space'] as const).map(kind =>
    defineCommand({
      path: ['canvas', 'focus', kind],
      summary: `Center the OpenCove window on ${kindWithArticle(kind)}`,
      targetSpace: kind === 'space' ? 'required' : undefined,
      connect: true,
      operation: 'canvas.focus',
      render: canvasFocusOutput(kind),
      options: kind === 'node' ? { node: stringOption('Node ID', true) } : locatorOptions,
      buildInput: ({ options: o }) => ({
        target: kind === 'node' ? { kind, nodeId: o.node } : { kind, locator: locator(o, true) },
      }),
      async execute(ctx) {
        const result = (await ctx.invoke('canvas.focus', ctx.input)) as {
          deliveredClientCount?: number
        }
        const unseen = result.deliveredClientCount === 0
        if (unseen) {
          ctx.io.stderr.write(`Notice: ${NO_WINDOW_MESSAGE}\n`)
        }
        return {
          ...result,
          warnings: unseen ? [{ code: 'no_window', message: NO_WINDOW_MESSAGE }] : [],
        }
      },
    }),
  ),
]
