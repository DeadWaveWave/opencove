import { remoteOutputs } from './outputContracts'
import { readFinalMessage } from '../core/finalMessage'
import { defineCommand, type Command, type OptionSpec, type OperationId } from '../core/command'
import { usage } from '../core/errors'
import { AGENT_PROVIDER_IDS } from '../../../shared/contracts/dto'

export function option(
  description: string,
  valueName = 'id',
  required = false,
  type: OptionSpec['type'] = 'string',
): OptionSpec {
  return { type, description, valueName, required }
}
export function mapped(
  path: string,
  operation: OperationId,
  summary: string,
  fields: Record<string, [string, OptionSpec]>,
  nullEmpty = false,
): Command {
  return defineCommand({
    path: path.split(' '),
    ...(operation === 'worktree.create' ? { quietIdPath: 'worktree.path' } : {}),
    ...(operation === 'mount.create' ? { quietIdPath: 'mount.mountId' } : {}),
    operation,
    summary,
    render: remoteOutputs[operation],
    connect: true,
    options: Object.fromEntries(
      Object.entries(fields).map(([flag, [inputPath, spec]]) => [flag, { ...spec, inputPath }]),
    ),
    buildInput: ({ options }) => {
      const payload = Object.fromEntries(
        Object.entries(fields)
          .filter(([flag]) => options[flag] !== undefined)
          .map(([flag, [key]]) => [key, options[flag]]),
      )
      return nullEmpty && !Object.keys(payload).length ? null : payload
    },
  })
}
const id = (name: string, required = true): OptionSpec =>
  option(`Select the ${name}`, 'id', required)
export const remoteCommands: Command[] = [
  mapped('endpoint list', 'endpoint.list', 'List registered endpoints', {}, true),
  mapped('endpoint register', 'endpoint.register', 'Register a remote worker', {
    hostname: ['hostname', option('Connect to this worker host', 'host', true)],
    port: ['port', option('Connect to this worker port', 'port', true, 'number')],
    'remote-token': ['token', option('Authenticate with the remote worker token', 'token', true)],
    'display-name': ['displayName', option('Name the worker connection', 'name')],
  }),
  mapped('endpoint ping', 'endpoint.ping', 'Check a remote worker connection', {
    'endpoint-id': ['endpointId', id('endpoint')],
    'ping-timeout': ['timeoutMs', option('Limit the remote ping duration', 'ms', false, 'number')],
  }),
  mapped('endpoint remove', 'endpoint.remove', 'Remove a registered endpoint', {
    'endpoint-id': ['endpointId', id('endpoint')],
  }),
  mapped('mount list', 'mount.list', 'List project mounts', {
    project: ['projectId', id('project')],
  }),
  mapped('mount create', 'mount.create', 'Mount a worker folder in a project', {
    project: ['projectId', id('project')],
    'endpoint-id': ['endpointId', id('endpoint')],
    'root-path': ['rootPath', option('Mount this absolute folder path', 'path', true)],
    name: ['name', option('Name the mount', 'name')],
  }),
  mapped('mount resolve', 'mountTarget.resolve', 'Resolve a mount location', {
    mount: ['mountId', id('mount')],
  }),
  mapped('mount remove', 'mount.remove', 'Remove a project mount', {
    mount: ['mountId', id('mount')],
  }),
  mapped(
    'worktree list',
    'worktree.list',
    'List Git worktrees',
    { project: ['projectId', id('project', false)] },
    true,
  ),
  mapped('worktree create', 'worktree.create', 'Create a worktree for a space', {
    space: ['spaceId', id('space')],
    name: ['name', option('Name the new branch', 'branch')],
    base: ['base', option('Start the new branch at this branch or ref; default HEAD', 'ref')],
    branch: [
      'branch',
      {
        ...option('Check out this existing branch instead of creating one', 'branch'),
        conflicts: ['name', 'base'],
      },
    ],
  }),
  {
    ...mapped(
      'worktree archive',
      'worktree.archive',
      'Remove a space’s Git worktree and point the space back at the project folder',
      {
        space: ['spaceId', id('space')],
        force: ['force', option('Remove despite uncommitted changes', '', false, 'boolean')],
        'delete-branch': [
          'deleteBranch',
          option('Also delete the worktree branch', '', false, 'boolean'),
        ],
      },
    ),
    description:
      'Removes the Git worktree the space is bound to and rebinds the space to the project folder. The space, its nodes and their sessions stay on the canvas, and no archive record is written; this is not Archive in OpenCove. Uncommitted changes refuse the removal unless --force is given. To archive a space (remove it with its contents and keep a record), use opencove space archive --space <selector> --dry-run first.',
    examples: [
      'opencove worktree archive --space space-123',
      'opencove worktree archive --space space-123 --delete-branch',
    ],
  },
  mapped(
    'session run-agent',
    'session.launchAgent',
    'Start a standalone agent as the user; agent sessions must use node create',
    {
      space: ['spaceId', id('space')],
      prompt: ['prompt', { ...option('Give the agent its task', 'text', true), fileVariant: true }],
      provider: [
        'provider',
        {
          ...option('Select the agent provider', 'provider'),
          choices: [...AGENT_PROVIDER_IDS, ''],
          normalize: value => value.trim(),
        },
      ],
      model: ['model', option('Select the agent model', 'model')],
    },
  ),
  ...(
    [
      ['get', 'session.get', 'Inspect an agent session'],
      ['final', 'session.finalMessage', 'Read the final agent message'],
      ['kill', 'session.kill', 'Stop an agent session'],
    ] as const
  ).map(([name, operation, summary]) => {
    const command = mapped(`session ${name}`, operation, summary, {
      session: ['sessionId', id('session')],
    })
    if (name === 'final') {
      command.execute = readFinalMessage
      command.description =
        'Returns the final message as JSON. A null, empty or whitespace-only message is no readable final message: exits 1 with session.transcript_not_ready, the same state-aware recovery as agent read, and empty stdout. The server does not distinguish a genuine empty reply. Inspect agent read --screen if the provider has not written a readable transcript.'
    }
    return command
  }),
  mapped('pty spawn-in-mount', 'pty.spawnInMount', 'Start a terminal in a mount', {
    mount: ['mountId', id('mount')],
    'cwd-uri': ['cwdUri', option('Start in this directory URI', 'uri')],
    shell: ['shell', option('Run this shell', 'path')],
    'profile-id': ['profileId', id('terminal profile', false)],
    cols: ['cols', option('Set terminal columns', 'count', false, 'number')],
    rows: ['rows', option('Set terminal rows', 'count', false, 'number')],
  }),
]
const register = remoteCommands.find(c => c.path.join(' ') === 'endpoint register')!
const registerInput = register.buildInput!
register.buildInput = args => {
  const port = Number(args.options.port)
  if (port <= 0 || port > 65535) {
    usage('Invalid --port: expected a number from 1 to 65535', undefined, [
      'opencove endpoint register --help',
    ])
  }
  return registerInput(args)
}

for (const command of remoteCommands.filter(c =>
  ['endpoint ping', 'pty spawn-in-mount'].includes(c.path.join(' ')),
)) {
  const build = command.buildInput!
  command.buildInput = args => {
    const payload = build(args) as Record<string, unknown>
    for (const key of ['timeoutMs', 'cols', 'rows']) {
      if (payload[key] === undefined) {
        continue
      }
      const value = Number(payload[key])
      if (value > 0) {
        payload[key] = Math.floor(value)
      } else {
        delete payload[key]
      }
    }
    return payload
  }
}

const worktreeCreate = remoteCommands.find(c => c.path.join(' ') === 'worktree create')!
worktreeCreate.description =
  'Give a root-bound Space its own Git worktree and bind the Space to it. By default a new branch starts at HEAD. Use --base to start it at another branch, tag or commit, or --branch to check out an existing branch that no worktree has checked out; --branch cannot be combined with --name or --base. Nothing is changed when a ref or branch does not exist or the branch is already checked out.'
worktreeCreate.examples = [
  'opencove worktree create --space "Review" --base main',
  'opencove worktree create --space "Review" --branch feature/login',
  'opencove worktree create --space "Review" --name fix-login',
]
const worktreeCreateInput = worktreeCreate.buildInput!
worktreeCreate.buildInput = args => {
  for (const flag of ['name', 'base', 'branch']) {
    const value = args.options[flag]
    if (value !== undefined && !String(value).trim()) {
      usage(`--${flag} must not be blank`)
    }
  }
  return worktreeCreateInput(args)
}
