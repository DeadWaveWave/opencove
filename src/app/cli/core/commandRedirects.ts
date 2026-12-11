/**
 * Common wrong guesses whose intent exists under another command name. A redirect only applies
 * when the guessed path is not a command, so a real command always wins over an entry here.
 * Every target must be a real command: tests/unit/app/cliCommandRedirects.spec.ts checks that
 * each one resolves and parses against the command registry.
 */
export interface RedirectTarget {
  path: readonly string[]
  /**
   * Where each target option takes its value from in the caller's guess: an option name the
   * caller passed, or the index of a positional word after the guessed path. Options not listed
   * here are copied when the caller passed an option of the same name.
   */
  from?: Readonly<Record<string, readonly (string | number)[]>>
  /** Options without which the command would run but not do what the caller asked. */
  needs?: readonly string[]
  /** Fixed arguments appended to the built command. */
  fixed?: readonly string[]
}
export interface CommandRedirect {
  paths: readonly (readonly string[])[]
  /** One sentence naming the command that does this; "Nothing was changed." is appended. */
  message: string
  targets: readonly RedirectTarget[]
}

const nodeTarget = ['node', 'id', 0] as const
const nodeKinds = ['note', 'task', 'website', 'agent', 'terminal'] as const

export const commandRedirects: readonly CommandRedirect[] = [
  {
    paths: [['node', 'rename']],
    message: `Nodes are renamed with "opencove node update <kind> --title", where <kind> is the node's kind (${nodeKinds.join(', ')}).`,
    targets: nodeKinds.map(kind => ({
      path: ['node', 'update', kind],
      from: { node: nodeTarget, title: ['title', 'name', 1] },
      needs: ['title'],
    })),
  },
  {
    paths: [['node', 'edit']],
    message: `Nodes are changed with "opencove node update <kind>", where <kind> is the node's kind (${nodeKinds.join(', ')}).`,
    targets: nodeKinds.map(kind => ({
      path: ['node', 'update', kind],
      from: { node: nodeTarget },
    })),
  },
  {
    paths: [
      ['node', 'remove'],
      ['node', 'rm'],
      ['node', 'close'],
    ],
    message: 'Nodes are removed with "opencove node delete".',
    targets: [{ path: ['node', 'delete'], from: { node: nodeTarget } }],
  },
  {
    paths: [
      ['agent', 'kill'],
      ['agent', 'close'],
      ['agent', 'terminate'],
      ['agent', 'delete'],
      ['agent', 'remove'],
    ],
    message:
      '"opencove agent stop" closes an agent window and ends its process, like Close in the app.',
    targets: [{ path: ['agent', 'stop'], from: { node: nodeTarget } }],
  },
  {
    paths: [['terminal', 'kill']],
    message:
      'A terminal’s process is stopped with "opencove terminal stop", which keeps the window; "opencove node delete" closes the window as well.',
    targets: [{ path: ['terminal', 'stop'], from: { node: nodeTarget } }],
  },
  {
    paths: [['terminal', 'close']],
    message:
      'A terminal window closes with "opencove node delete", which also ends its shell; to end only the process and keep the window, run "opencove terminal stop".',
    targets: [
      { path: ['node', 'delete'], from: { node: nodeTarget } },
      { path: ['terminal', 'stop'], from: { node: nodeTarget } },
    ],
  },
  {
    paths: [
      ['session', 'stop'],
      ['session', 'end'],
    ],
    message: 'Sessions are ended with "opencove session kill".',
    targets: [{ path: ['session', 'kill'], from: { session: ['session', 'id', 0] } }],
  },
  {
    paths: [
      ['agent', 'send'],
      ['agent', 'message'],
      ['agent', 'tell'],
    ],
    message: 'Agents receive text with "opencove agent prompt".',
    targets: [
      {
        path: ['agent', 'prompt'],
        from: { node: ['node', 0], text: ['text', 'message', 1] },
        needs: ['text'],
      },
    ],
  },
  {
    paths: [
      ['agent', 'reply'],
      ['agent', 'output'],
      ['agent', 'result'],
    ],
    message: 'An agent\'s reply is read with "opencove agent read".',
    targets: [{ path: ['agent', 'read'], from: { node: nodeTarget } }],
  },
  {
    paths: [['agent', 'screen']],
    message: 'An agent\'s screen is read with "opencove agent read --screen".',
    targets: [{ path: ['agent', 'read'], from: { node: nodeTarget }, fixed: ['--screen'] }],
  },
  {
    paths: [
      ['agent', 'create'],
      ['agent', 'start'],
      ['agent', 'spawn'],
      ['agent', 'new'],
      ['agent', 'launch'],
    ],
    message: 'Agents are launched as canvas nodes with "opencove node create agent".',
    targets: [{ path: ['node', 'create', 'agent'], from: { prompt: ['prompt', 'text', 0] } }],
  },
  {
    paths: [
      ['agent', 'show'],
      ['agent', 'status'],
    ],
    message: 'One agent is inspected with "opencove agent get".',
    targets: [{ path: ['agent', 'get'], from: { node: nodeTarget } }],
  },
  {
    paths: [
      ['node', 'show'],
      ['node', 'info'],
      ['node', 'inspect'],
    ],
    message: 'One node is read with "opencove node get".',
    targets: [{ path: ['node', 'get'], from: { node: nodeTarget } }],
  },
  {
    paths: [['space', 'show']],
    message: 'One Space is read with "opencove space get".',
    targets: [{ path: ['space', 'get'], from: { space: ['space', 'id', 0] } }],
  },
  ...(['node', 'agent', 'space', 'project'] as const).map(noun => ({
    paths: [[noun, 'ls']],
    message: `Lists are spelled "opencove ${noun} list".`,
    targets: [{ path: [noun, 'list'] }],
  })),
  {
    paths: [['space', 'rename']],
    message: 'Spaces are renamed with "opencove space update --name".',
    targets: [
      {
        path: ['space', 'update'],
        from: { space: ['space', 'id', 0], name: ['name', 'title', 1] },
        needs: ['name'],
      },
    ],
  },
  {
    paths: [
      ['project', 'create'],
      ['project', 'new'],
    ],
    message: 'Projects are added from an existing folder with "opencove project add".',
    targets: [{ path: ['project', 'add'], from: { path: ['path', 'directory', 0] } }],
  },
  {
    paths: [['node', 'focus']],
    message: 'The canvas shows a node with "opencove canvas focus node".',
    targets: [{ path: ['canvas', 'focus', 'node'], from: { node: nodeTarget } }],
  },
  {
    paths: [['space', 'focus']],
    message: 'The canvas shows a Space with "opencove canvas focus space".',
    targets: [{ path: ['canvas', 'focus', 'space'], from: { space: ['space', 'id', 0] } }],
  },
  {
    paths: [
      ['note', 'create'],
      ['note', 'new'],
    ],
    message: 'Notes are created with "opencove node create note".',
    targets: [{ path: ['node', 'create', 'note'], from: { text: ['text', 0] } }],
  },
  {
    paths: [
      ['note', 'update'],
      ['note', 'edit'],
    ],
    message:
      'Note text is replaced with "opencove node update note" and extended with "opencove note append".',
    targets: [
      { path: ['node', 'update', 'note'], from: { node: nodeTarget, text: ['text', 1] } },
      { path: ['note', 'append'], from: { node: nodeTarget, text: ['text', 1] } },
    ],
  },
  {
    paths: [
      ['task', 'create'],
      ['task', 'new'],
    ],
    message: 'Tasks are created with "opencove node create task".',
    targets: [
      {
        path: ['node', 'create', 'task'],
        from: { requirement: ['requirement', 'text', 0] },
      },
    ],
  },
  {
    paths: [['task', 'update']],
    message: 'Tasks are changed with "opencove node update task".',
    targets: [{ path: ['node', 'update', 'task'], from: { node: ['node', 'task', 'id', 0] } }],
  },
]

export function redirectFor(
  words: readonly string[],
): { redirect: CommandRedirect; guess: readonly string[] } | undefined {
  for (const redirect of commandRedirects) {
    const guess = redirect.paths.find(
      path => path.length <= words.length && path.every((word, i) => words[i] === word),
    )
    if (guess) {
      return { redirect, guess }
    }
  }
  return undefined
}
