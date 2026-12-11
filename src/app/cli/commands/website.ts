import { defineCommand, type OptionSpec } from '../core/command'
import { CliError } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { nodeCommands } from './nodes'
import { nodeKindOutput, nodeListOutput } from './outputContracts'
import { scopeFooter } from './listScope'
import { FULL_ROWS_HELP, compactList, wantsFullRows, withSpaceNames } from './kindListRows'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
import type { WebsiteControlInput } from '../../../shared/contracts/dto/websiteWindow'

const nodeOption = (description: string): OptionSpec => ({
  type: 'string',
  selector: 'node',
  valueName: 'selector',
  required: true,
  description,
})
const findNodeCommand = (path: string) =>
  nodeCommands.find(command => command.path.join(' ') === path)!
const nodeList = findNodeCommand('node list')
const nodeGet = findNodeCommand('node get')

const liveViewOutput = declaredOutput(
  [
    'changed',
    'revision',
    'node',
    'node.id',
    'node.title',
    'node.url',
    'applied',
    'warnings',
    'notes',
  ],
  {
    changed: true,
    revision: 12,
    node: { id: 'node-123', title: 'Preview', url: 'http://localhost:5173/' },
    applied: 1,
    warnings: [],
  },
)

const {
  kind: _kind,
  'spawned-by': _spawnedBy,
  state: _state,
  title: _title,
  ...listOptions
} = nodeList.options!

const controlSummaries: Record<WebsiteControlInput['action'], string> = {
  reload: 'Reload the page a website node shows',
  back: "Go back in a website node's page history",
  forward: "Go forward in a website node's page history",
  stop: 'Stop loading the page a website node shows',
}

export const websiteCommands = [
  defineCommand({
    ...nodeList,
    path: ['website', 'list'],
    summary: 'List the website nodes on the canvas',
    description: `Lists website nodes, one compact row each: id, title, space (name), url, and pinned when true. ${FULL_ROWS_HELP}`,
    options: listOptions,
    buildInput: args =>
      nodeList.buildInput!({ ...args, options: { ...args.options, kind: 'website' } }),
    render: {
      ...nodeListOutput,
      fields: [...nodeListOutput.fields!, 'space'],
      columns: ['id', 'title', 'space', 'url', 'pinned'],
      tableFields: { url: ['data.url'], pinned: ['data.pinned'] },
      tableFooter: (value: unknown, count: number) => scopeFooter(value, count, 'website'),
      examples: [
        'opencove website list --fields id,data.url',
        '{"nodes":[{"id":"node-123","data":{"url":"http://localhost:5173/"}}]}',
      ],
    },
    async execute(ctx) {
      const listed = (await nodeList.execute!(ctx)) as ListNodesResult
      const rows = await withSpaceNames(ctx, listed, listed.nodes)
      return wantsFullRows(ctx.options)
        ? { ...listed, nodes: rows }
        : compactList('website', 'nodes', listed, rows)
    },
    examples: ['opencove website list', 'opencove website list --project @self -o table'],
  }),
  defineCommand({
    ...nodeGet,
    path: ['website', 'get'],
    summary: 'Get a website node with its address and session',
    description:
      'Reads one website node: data.url, data.pinned, data.sessionMode and data.profileId. The address is the one saved on the node; a page that is still loading may show another.',
    options: { node: nodeOption('Select the website node') },
    render: nodeKindOutput('website', false),
    async execute(ctx) {
      const result = (await ctx.invoke('node.get', ctx.input)) as GetNodeResult
      if (result.node.kind !== 'website') {
        throw new CliError(
          'node.unsupported_operation',
          1,
          `Node "${result.node.id}" is ${result.node.kind}, not a website.`,
          'List the website nodes to pick one.',
          undefined,
          undefined,
          ['opencove website list'],
        )
      }
      return result
    },
    examples: [
      'opencove website get --node "Preview"',
      'opencove website get --node node-123 --fields data.url',
    ],
  }),
  defineCommand({
    path: ['website', 'navigate'],
    summary: 'Open an address in a website node',
    description:
      'Saves the address on the node, then every OpenCove window showing the page loads it, even when the saved address did not change. applied counts the windows that did. With applied 0 the address is still saved and loads when the node is next shown (warning no_live_view). A bare host gets https://.',
    connect: true,
    mutation: true,
    operation: 'website.navigate',
    requireOperationDiscovery: true,
    positionals: [{ name: 'url', required: true }],
    options: { node: nodeOption('Select the website node') },
    buildInput: ({ options: o, positionals }) => ({ nodeId: o.node, url: positionals[0] }),
    render: liveViewOutput,
    examples: [
      'opencove website navigate --node "Preview" http://localhost:5173/',
      'opencove website navigate --node node-123 https://example.com/docs',
    ],
  }),
  ...(['reload', 'back', 'forward', 'stop'] as const).map(action =>
    defineCommand({
      path: ['website', action],
      summary: controlSummaries[action],
      description: `Every OpenCove window showing the page applies it; applied counts them. The saved address does not change. Fails with website.no_live_view (exit 1, nothing changed) when no window shows the page.`,
      connect: true,
      operation: 'website.control',
      requireOperationDiscovery: true,
      options: { node: nodeOption('Select the website node') },
      buildInput: ({ options: o }) => ({ nodeId: o.node, action }),
      render: liveViewOutput,
      examples: [
        `opencove website ${action} --node "Preview"`,
        `opencove website ${action} --node node-123 --space "Review"`,
      ],
    }),
  ),
]
