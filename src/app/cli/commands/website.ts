import { defineCommand, type OptionSpec } from '../core/command'
import { usage } from '../core/errors'
import { kindGetCommand, kindUpdateCommand } from './kindVerbs'
import { declaredOutput } from './declaredOutput'
import { nodeCommands } from './nodes'
import { nodeListOutput } from './outputContracts'
import { scopeFooter } from './listScope'
import { FULL_ROWS_HELP, compactList, wantsFullRows, withSpaceNames } from './kindListRows'
import type { ListNodesResult } from '../../../shared/contracts/dto/nodeControl'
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
    summary: 'List website nodes with their addresses',
    description: `One row per website: id, title, space, url, pinned. ${FULL_ROWS_HELP}`,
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
    examples: [
      'opencove website list',
      'opencove website list --project @self',
      'opencove website list --fields id,title',
      'opencove website list -o table',
    ],
  }),
  kindGetCommand('website', {
    summary: 'Read one website node: saved address, pin and session',
    description: 'node get for one website. A page still loading may show another address.',
    examples: [
      'opencove website get Preview',
      'opencove website get node-123 --fields node.data.url',
    ],
  }),
  kindUpdateCommand('website', {
    summary: "Change a website node's title, address or pin",
    description: 'node update for one website; website navigate also loads the page.',
    examples: [
      'opencove website update Preview --url http://localhost:5173/',
      'opencove website update node-123 --no-pinned',
    ],
  }),
  defineCommand({
    path: ['website', 'navigate'],
    summary: 'Save an address on a website node and load it in every window showing it',
    description:
      'applied counts the windows that loaded it; with 0 the page loads when next shown (warning no_live_view). A bare host gets https://.',
    connect: true,
    mutation: true,
    operation: 'website.navigate',
    requireOperationDiscovery: true,
    // The address is the url slot or --url, as node create website spells it; exactly one.
    positionals: [{ name: 'url' }],
    options: {
      node: nodeOption('Target website'),
      url: { type: 'string', valueName: 'address', description: 'Or as an argument' },
    },
    buildInput: ({ options: o, positionals }) => {
      if (positionals[0] !== undefined && o.url !== undefined) {
        usage('Give the address once: as an argument or with --url, not both. Nothing was changed.')
      }
      const url = o.url ?? positionals[0]
      if (url === undefined) {
        usage('website navigate needs the address: as an argument or with --url.')
      }
      return { nodeId: o.node, url }
    },
    render: liveViewOutput,
    examples: [
      'opencove website navigate Preview http://localhost:5173/',
      'opencove website navigate --node node-123 https://example.com/docs',
    ],
  }),
  ...(['reload', 'back', 'forward', 'stop'] as const).map(action =>
    defineCommand({
      path: ['website', action],
      summary: controlSummaries[action],
      description: `Needs an OpenCove window showing the page (else website.no_live_view, exit 1); applied counts the windows. The saved address stays.`,
      connect: true,
      operation: 'website.control',
      requireOperationDiscovery: true,
      options: { node: nodeOption('Target website') },
      buildInput: ({ options: o }) => ({ nodeId: o.node, action }),
      render: liveViewOutput,
      examples: [`opencove website ${action} Preview`, `opencove website ${action} node-123`],
    }),
  ),
]
