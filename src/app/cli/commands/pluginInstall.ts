import { resolve } from 'node:path'
import { defineCommand, type Command, type CommandArgs } from '../core/command'
import { CliError, usage } from '../core/errors'
import { option } from './remote'
import { pluginOutputs } from './pluginOutputs'
import { pluginChange } from './pluginOutcomes'

/** A Git URL (https, ssh, git, file, or scp-like user@host:path) or a path ending in `.git`. */
export function isGitPluginSource(source: string): boolean {
  return (
    /^(?:https?|ssh|git|file):\/\//i.test(source) ||
    /^[\w.-]+@[\w.-]+:/.test(source) ||
    /\.git\/?$/i.test(source)
  )
}

const GIT_ONLY_OPTIONS = ['ref', 'directory', 'build', 'script', 'build-output'] as const

/** Shared by `plugin install <git-url>` and the `plugin install-git` spelling. */
export const gitInstallOptions = {
  ref: option('Use this Git ref', 'ref'),
  directory: option('Select the plugin directory within the repository', 'path'),
  build: {
    ...option('Choose an explicit build strategy', 'none|npm|pnpm'),
    choices: ['none', 'npm', 'pnpm'],
  },
  script: option('Run this package script', 'name'),
  'build-output': option('Read the built plugin from this directory', 'path'),
}

export function gitInstallInput(repository: string, o: CommandArgs['options']) {
  const kind = (o.build as 'none' | 'npm' | 'pnpm' | undefined) ?? 'none'
  if (kind === 'none' && (o.script !== undefined || o['build-output'] !== undefined)) {
    usage(
      'Invalid plugin build options',
      'Choose --build npm or --build pnpm before specifying --script or --build-output.',
    )
  }
  return {
    repository,
    ...(o.ref !== undefined ? { ref: o.ref } : {}),
    directory: (o.directory as string | undefined) ?? '.',
    build:
      kind === 'none'
        ? { kind }
        : {
            kind,
            script: (o.script as string | undefined) ?? 'build',
            outputDirectory: (o['build-output'] as string | undefined) ?? '.',
          },
  }
}

export const pluginInstallCommand: Command = defineCommand({
  path: ['plugin', 'install'],
  summary: 'Install a plugin from a local directory or a Git repository',
  description:
    'Installs from a Git URL (cloned and built on the Worker) or a directory the Worker reads; a relative directory is resolved against this shell. Installing the same source again changes nothing (changed: false); a changed source is refused, and plugin reload applies it. A plugin an agent installs stays disabled until a person enables it in OpenCove under Settings → Plugins.',
  examples: [
    'opencove plugin install ./sample-clock',
    'opencove plugin install https://github.com/example/sample-clock.git --ref v1.2.0',
    'opencove plugin install https://github.com/example/tools.git --directory plugins/clock --build pnpm',
  ],
  connect: true,
  mutation: true,
  render: pluginOutputs.install,
  selectRender: ({ positionals }) =>
    positionals[0] !== undefined && isGitPluginSource(positionals[0])
      ? pluginOutputs['install-git']
      : pluginOutputs.install,
  operation: 'plugin.install',
  selectOperation: ({ positionals }) =>
    positionals[0] !== undefined && isGitPluginSource(positionals[0])
      ? 'plugin.git.install'
      : 'plugin.install',
  positionals: [{ name: 'source', required: true }],
  options: gitInstallOptions,
  buildInput: ({ positionals: [source], options }) => {
    if (isGitPluginSource(source)) {
      return gitInstallInput(source, options)
    }
    const misplaced = GIT_ONLY_OPTIONS.filter(name => options[name] !== undefined)
    if (misplaced.length) {
      usage(
        `--${misplaced[0]} applies only to a Git source; ${source} is installed as a local directory.`,
        'Pass a Git URL, or omit the Git options.',
      )
    }
    return { directory: resolve(source) }
  },
  async execute({ invoke, input, positionals, options }) {
    const source = positionals[0]
    const explicit = options['request-timeout'] ?? options.timeout
    const timeoutMs = (fallback: number) => (explicit === undefined ? fallback : Number(explicit))
    if (isGitPluginSource(source)) {
      const result = await invoke('plugin.git.install', input, { timeoutMs: timeoutMs(600_000) })
      if (
        result &&
        typeof result === 'object' &&
        'status' in result &&
        result.status === 'failed'
      ) {
        throw new CliError(
          'plugin.failed',
          1,
          'Plugin operation needs attention',
          'Inspect the candidate details before retrying.',
          result,
        )
      }
      return pluginChange(result)
    }
    return pluginChange(await invoke('plugin.install', input, { timeoutMs: timeoutMs(60_000) }))
  },
})
