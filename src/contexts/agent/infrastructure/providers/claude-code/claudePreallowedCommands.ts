/**
 * `opencove` CLI command paths Claude Code runs without a permission prompt: queries that change
 * nothing, and canvas edits that only add or change content. The list is explicit and static so the
 * main process does not load the CLI command registry; a unit test pins it against that registry.
 *
 * Nothing here deletes, archives, stops, restarts, converts or clears, starts a process, writes
 * files, or changes preferences, plugins or endpoints. Kinds that start a process or load a page
 * are listed one by one (`node create note`), never as a bare `node create`, because a rule also
 * covers every longer command line that starts with its words. `node copy` re-creates a window
 * from one already on the canvas; a copied website opens the address its source already shows.
 *
 * Reading a file never asks: the file commands that only read are listed (`fs ls`, `fs read`,
 * `fs stat`), `fs write` is not. A rule covers a command's options too: a text option's file form
 * (`--text-file <path>`, `--requirement-file <path>`) has the CLI read that file as the user, and
 * `node create document` opens a file as a window.
 */
export const CLAUDE_PREALLOWED_COMMAND_PATHS: readonly string[] = [
  // Queries
  'activity list',
  'agent delivery',
  'agent get',
  'agent list',
  'agent read',
  'agent wait',
  'context',
  'endpoint list',
  'fs ls',
  'fs read',
  'fs stat',
  'mount list',
  'mount resolve',
  'node get',
  'node list',
  'note get',
  'note list',
  'ping',
  'plugin commands',
  'plugin details',
  'plugin get',
  'plugin guide',
  'plugin list',
  'plugin logs',
  'plugin prefs get',
  'plugin prefs list',
  'plugin skill',
  'plugin source',
  'plugin windows',
  'project get',
  'project list',
  'search',
  'session final',
  'session get',
  'settings get',
  'settings list',
  'skill',
  'space get',
  'space list',
  'status',
  'task get',
  'task list',
  'terminal get',
  'terminal list',
  'terminal read',
  'terminal wait',
  'tree',
  'website get',
  'website list',
  'whoami',
  'worktree list',
  // Canvas edits that add or change content
  'canvas arrange',
  'node copy',
  'node create document',
  'node create folder',
  'node create note',
  'node create task',
  'node move',
  'node update note',
  'node update task',
  'note append',
  'note update',
  'space create',
  'space move',
  'space update',
  'task done',
  'task update',
]

/** The Claude Code permission rule that allows one command path and anything after it. */
export function claudePermissionRuleForCommand(path: string): string {
  return `Bash(opencove ${path}:*)`
}

export function createClaudePreallowedRules(): string[] {
  return CLAUDE_PREALLOWED_COMMAND_PATHS.map(claudePermissionRuleForCommand)
}
