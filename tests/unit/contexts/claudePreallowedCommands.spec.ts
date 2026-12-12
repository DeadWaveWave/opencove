// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { OPERATION_CLASSES } from '../../../src/app/main/controlSurface/http/operationClasses'
import {
  CLAUDE_PREALLOWED_COMMAND_PATHS,
  claudePermissionRuleForCommand,
  createClaudePreallowedRules,
} from '../../../src/contexts/agent/infrastructure/providers/claude-code/claudePreallowedCommands'

type CommandClass = 'read' | 'canvas' | 'unclassified'

/** Commands without a single operation of their own, with the class their behaviour falls in. */
const WITHOUT_OPERATION: Record<string, CommandClass> = {
  'node copy': 'canvas',
}

function classOf(command: (typeof commands)[number]): CommandClass | string {
  const path = command.path.join(' ')
  if (command.operation) {
    return (OPERATION_CLASSES as Record<string, string>)[command.operation] ?? 'unclassified'
  }
  if (path in WITHOUT_OPERATION) {
    return WITHOUT_OPERATION[path]!
  }
  return command.readOnly ? 'read' : 'unclassified'
}

/** Read-class commands that stay behind the user's own Claude Code permissions, and why. */
const EXCLUDED: Record<string, string> = {
  'api ops': 'generic API access',
  'api schema': 'generic API access',
  'endpoint ping': 'opens a network connection to a remote endpoint',
  'plugin prefs set': 'writes a plugin preference',
  'runtime inspect': 'runtime diagnostics, not canvas data',
  'runtime verify': 'runtime diagnostics, not canvas data',
  'terminal restart': 'restarts a terminal',
  'worker status': 'Worker diagnostics, not canvas data',
}

const NOT_COVERED = [
  'node delete',
  'space archive',
  'terminal run',
  'terminal send',
  'agent prompt',
  'agent stop',
  'settings set',
  'plugin install',
  'fs write',
  'api call',
  'node create agent',
  'node create terminal',
  'node create website',
  'node update agent',
  'node update terminal',
  'node update website',
  'node convert',
  'terminal restart',
  'terminal stop',
  'agent restart',
  'agent history clear',
  'plugin prefs set',
]

/** Claude Code matches `Bash(prefix:*)` against the command line start, on a word boundary. */
function covers(rules: readonly string[], commandLine: string): boolean {
  return rules.some(rule => {
    const prefix = /^Bash\((.*):\*\)$/.exec(rule)?.[1]
    return prefix !== undefined && (commandLine === prefix || commandLine.startsWith(`${prefix} `))
  })
}

describe('Claude Code pre-allowed opencove commands', () => {
  const byPath = new Map(commands.map(command => [command.path.join(' '), command]))

  it('lists each path once, as an existing command of class read or canvas', () => {
    expect(new Set(CLAUDE_PREALLOWED_COMMAND_PATHS).size).toBe(
      CLAUDE_PREALLOWED_COMMAND_PATHS.length,
    )
    for (const path of CLAUDE_PREALLOWED_COMMAND_PATHS) {
      const command = byPath.get(path)
      expect(command, `${path} is a CLI command`).toBeDefined()
      expect(['read', 'canvas'], `${path} class`).toContain(classOf(command!))
    }
  })

  it('maps each path to a prefix rule', () => {
    expect(claudePermissionRuleForCommand('node list')).toBe('Bash(opencove node list:*)')
    expect(createClaudePreallowedRules()).toHaveLength(CLAUDE_PREALLOWED_COMMAND_PATHS.length)
  })

  it('covers listed commands and no destructive, process-starting or configuring command', () => {
    const rules = createClaudePreallowedRules()
    expect(covers(rules, 'opencove node list --space Main')).toBe(true)
    expect(covers(rules, 'opencove node create note --text hi')).toBe(true)
    // Reading a file never asks; writing one does.
    for (const path of ['fs ls', 'fs read', 'fs stat']) {
      expect(covers(rules, `opencove ${path} notes.txt`), path).toBe(true)
    }
    for (const path of NOT_COVERED) {
      expect(covers(rules, `opencove ${path}`), path).toBe(false)
      expect(covers(rules, `opencove ${path} --node x`), `${path} with options`).toBe(false)
    }
  })

  it('accounts for every read-class command: listed or excluded with a reason', () => {
    const unaccounted = commands
      .filter(command => classOf(command) === 'read')
      .map(command => command.path.join(' '))
      .filter(path => !CLAUDE_PREALLOWED_COMMAND_PATHS.includes(path) && !(path in EXCLUDED))
    expect(unaccounted).toEqual([])
    for (const path of Object.keys(EXCLUDED)) {
      expect(byPath.has(path), `${path} exists`).toBe(true)
      expect(CLAUDE_PREALLOWED_COMMAND_PATHS).not.toContain(path)
    }
  })

  it('lists no path whose words name a destructive or process-starting verb', () => {
    const verbs =
      /\b(delete|remove|archive|stop|restart|convert|clear|kill|run|send|install|uninstall|prompt|spawn|reset|set|write)\b/
    expect(CLAUDE_PREALLOWED_COMMAND_PATHS.filter(path => verbs.test(path))).toEqual([])
  })
})
