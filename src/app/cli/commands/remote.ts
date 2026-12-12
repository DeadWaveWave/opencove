import { remoteOutputs } from './outputContracts'
import { readFinalMessage } from '../core/finalMessage'
import { defineCommand, type Command, type OptionSpec, type OperationId } from '../core/command'
import { usage } from '../core/errors'
import { AGENT_PROVIDER_IDS } from '../../../shared/contracts/dto'
import { projectForRead } from './tree'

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
  {
    ...mapped(
      'worktree list',
      'worktree.list',
      'List Git worktrees',
      { project: ['projectId', id('project', false)] },
      true,
    ),
    // One project, as space list reads it: never the Worker's "active" project.
    execute: async ctx =>
      ctx.invoke('worktree.list', { projectId: await projectForRead(ctx, 'worktree list') }),
  },
  mapped('worktree create', 'worktree.create', 'Create a worktree for a space', {
    space: ['spaceId', id('space')],
    name: ['name', option('Name of the new branch', 'branch')],
    base: ['base', option('Branch, tag or commit to start from (default: HEAD)', 'ref')],
    branch: [
      'branch',
      {
        ...option('Check out this existing branch instead', 'branch'),
        conflicts: ['name', 'base'],
      },
    ],
  }),
  {
    ...mapped(
      'worktree archive',
      'worktree.archive',
      'Remove a Space’s Git worktree; the Space stays and uses the project folder',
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
      'Not Archive in the app: the Space, its nodes and sessions stay and no record is written. Uncommitted changes refuse it unless --force. To archive the Space itself: space archive --dry-run.',
    examples: [
      'opencove worktree archive --space Review',
      'opencove worktree archive --space Review --delete-branch',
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
      model: ['model', option('Agent model', 'model')],
    },
  ),
  ...(
    [
      ['get', 'session.get', 'Inspect an agent session'],
      ['final', 'session.finalMessage', 'Read the final agent message'],
      ['kill', 'session.kill', 'Stop the process of an agent or terminal session'],
    ] as const
  ).map(([name, operation, summary]) => {
    const command = mapped(`session ${name}`, operation, summary, {
      session: ['sessionId', id('session')],
      ...(name === 'kill'
        ? {
            'including-self': [
              'includingSelf',
              { type: 'boolean', description: 'Allow your own session' },
            ] as [string, OptionSpec],
          }
        : {}),
    })
    if (name === 'final') {
      command.execute = readFinalMessage
      command.description =
        'An empty or unwritten message exits 1 with session.transcript_not_ready and empty stdout; check agent read --screen.'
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
  'Gives a Space its own Git worktree and binds the Space to it. A missing ref, or a branch another worktree has checked out, changes nothing.'
worktreeCreate.examples = [
  'opencove worktree create --base main',
  'opencove worktree create --space Review --branch feature/login',
  'opencove worktree create --space Review --name fix-login',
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
