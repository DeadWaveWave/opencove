import type { Command } from './command'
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
const settingsVerbs = ['list', 'get', 'set', 'reset'] as const

const commandRedirects: readonly CommandRedirect[] = [
  {
    paths: [['node', 'rename']],
    message: 'Nodes of every kind are renamed with "opencove node update --title".',
    targets: [
      {
        path: ['node', 'update'],
        from: { node: nodeTarget, title: ['title', 'name', 1] },
        needs: ['title'],
      },
    ],
  },
  {
    paths: [['node', 'edit']],
    message: 'Nodes of every kind are changed with "opencove node update".',
    targets: [{ path: ['node', 'update'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['node', 'resize']],
    message: 'Nodes are resized with "opencove node update --width --height".',
    targets: [{ path: ['node', 'update'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['node', 'mv']],
    message: 'Nodes are moved with "opencove node move".',
    targets: [{ path: ['node', 'move'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [
      ['space', 'delete'],
      ['space', 'remove'],
      ['space', 'rm'],
    ],
    message:
      'Spaces are removed by archiving: "opencove space archive"; check the scope with --dry-run first.',
    targets: [
      { path: ['space', 'archive'], from: { space: ['space', 'id', 0] }, fixed: ['--dry-run'] },
    ],
  },
  {
    paths: [
      ['project', 'delete'],
      ['project', 'rm'],
    ],
    message:
      'Projects are removed from OpenCove with "opencove project remove"; check the scope with --dry-run first.',
    targets: [
      {
        path: ['project', 'remove'],
        from: { project: ['project', 'id', 0] },
        fixed: ['--dry-run'],
      },
    ],
  },
  {
    paths: [
      ['agent', 'resume'],
      ['agent', 'reload'],
      ['agent', 'relaunch'],
      ['node', 'restart'],
      ['node', 'reload'],
    ],
    message:
      'An agent starts again, resuming its conversation when it can, with "opencove agent restart".',
    targets: [{ path: ['agent', 'restart'], from: { node: nodeTarget } }],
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
    targets: [{ path: ['agent', 'stop'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['terminal', 'kill']],
    message:
      'A terminal’s process is stopped with "opencove terminal stop", which keeps the window; "opencove node delete" closes the window as well.',
    targets: [{ path: ['terminal', 'stop'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [
      ['terminal', 'create'],
      ['terminal', 'new'],
      ['terminal', 'open'],
    ],
    message: 'A command runs in a new visible terminal with "opencove terminal run".',
    targets: [{ path: ['terminal', 'run'] }],
  },
  {
    paths: [
      ['terminal', 'write'],
      ['terminal', 'type'],
      ['terminal', 'input'],
    ],
    message: 'Text and keys are typed into a terminal with "opencove terminal send".',
    targets: [{ path: ['terminal', 'send'], from: { node: nodeTarget, text: ['text', 1] } }],
  },
  {
    paths: [
      ['settings', 'show'],
      ['settings', 'ls'],
    ],
    message:
      'Settings are listed with "opencove settings list"; one is read with "opencove settings get".',
    targets: [{ path: ['settings', 'list'] }],
  },
  {
    paths: [
      ['settings', 'update'],
      ['settings', 'write'],
    ],
    message: 'A setting is changed with "opencove settings set <key> <value>".',
    targets: [{ path: ['settings', 'set'] }],
  },
  ...settingsVerbs.map(verb => ({
    paths: [['config', verb]],
    message: `OpenCove settings are read and changed with "opencove settings".`,
    targets: [{ path: ['settings', verb] }],
  })),
  {
    paths: [['config']],
    message: `OpenCove settings are read and changed with "opencove settings".`,
    targets: [{ path: ['settings', 'list'] }],
  },
  {
    paths: [['terminal', 'close']],
    message:
      'A terminal window closes with "opencove node delete", which also ends its shell; to end only the process and keep the window, run "opencove terminal stop".',
    targets: [
      { path: ['node', 'delete'], from: { node: nodeTarget } },
      { path: ['terminal', 'stop'], from: { node: nodeTarget }, needs: ['node'] },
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
    paths: [['note', 'edit']],
    message:
      'Note text is replaced with "opencove note update" and extended with "opencove note append".',
    targets: [
      { path: ['note', 'update'], from: { node: nodeTarget, text: ['text', 1] } },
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
    paths: [['ls'], ['list']],
    message: '"opencove tree" shows the projects, Spaces and nodes you can work with.',
    targets: [{ path: ['tree'] }],
  },
  {
    paths: [['ps']],
    message:
      'Terminals are listed with "opencove terminal list" and agents with "opencove agent list".',
    targets: [{ path: ['terminal', 'list'] }, { path: ['agent', 'list'] }],
  },
  {
    paths: [['run']],
    message: 'A command runs in a new visible terminal with "opencove terminal run".',
    targets: [{ path: ['terminal', 'run'] }],
  },
  {
    paths: [['open']],
    message: 'A web page opens on the canvas with "opencove node create website --url".',
    targets: [{ path: ['node', 'create', 'website'], from: { url: ['url', 0] }, needs: ['url'] }],
  },
  {
    paths: [
      ['task', 'edit'],
      ['task', 'set'],
    ],
    message: 'Tasks are changed with "opencove task update".',
    targets: [{ path: ['task', 'update'], from: { node: ['node', 'task', 'id', 0] } }],
  },
  {
    paths: [
      ['task', 'complete'],
      ['task', 'finish'],
    ],
    message: 'A task is marked done with "opencove task done".',
    targets: [{ path: ['task', 'done'], from: { node: ['node', 'task', 'id', 0] } }],
  },
]

/** Verb synonyms tried for every noun that has the canonical verb, after the curated list. */
const synonyms: readonly (readonly [string, readonly string[]])[] = [
  ['list', ['ls']],
  ['get', ['show', 'describe', 'info']],
  ['move', ['mv']],
  ['create', ['new', 'add']],
]
/** A noun's removal verb, in order of preference, and the guesses that mean it. */
const removalVerbs = ['delete', 'remove', 'archive', 'uninstall']
const removalGuesses = ['delete', 'rm', 'remove', 'del']

function genericRedirects(commands: readonly Command[], curated: readonly CommandRedirect[]) {
  const exact = (path: readonly string[]) => commands.find(c => c.path.join(' ') === path.join(' '))
  const taken = (path: readonly string[]) =>
    commands.some(c => path.every((word, i) => c.path[i] === word)) ||
    curated.some(r => r.paths.some(p => p.join(' ') === path.join(' ')))
  const nouns = [...new Set(commands.map(c => c.path[0]))]
  return nouns.flatMap(noun => {
    const removal = removalVerbs.find(verb => exact([noun, verb]))
    const pairs: [string, string[]][] = [
      ...synonyms.map(([verb, guesses]): [string, string[]] => [verb, [...guesses]]),
      ...(removal ? [[removal, removalGuesses] as [string, string[]]] : []),
    ]
    return pairs.flatMap(([verb, guesses]): CommandRedirect[] => {
      const target = exact([noun, verb])
      const paths = guesses.filter(guess => !taken([noun, guess])).map(guess => [noun, guess])
      if (!target || !paths.length) {
        return []
      }
      const selector = Object.entries(target.options ?? {}).find(([, spec]) => spec.selector)
      return [
        {
          paths,
          message: `The command is "opencove ${noun} ${verb}".`,
          targets: [
            {
              path: [noun, verb],
              ...(selector && !target.positionals?.length
                ? { from: { [selector[0]]: [selector[0], 'id', 0] } }
                : {}),
              ...(verb === removal && target.options?.['dry-run'] ? { fixed: ['--dry-run'] } : {}),
            },
          ],
        },
      ]
    })
  })
}

const cache = new WeakMap<readonly Command[], readonly CommandRedirect[]>()

/** The curated redirects followed by the verb synonyms the registry supports. */
export function allRedirects(commands: readonly Command[]): readonly CommandRedirect[] {
  let redirects = cache.get(commands)
  if (!redirects) {
    redirects = [...commandRedirects, ...genericRedirects(commands, commandRedirects)]
    cache.set(commands, redirects)
  }
  return redirects
}

export function redirectFor(
  commands: readonly Command[],
  words: readonly string[],
): { redirect: CommandRedirect; guess: readonly string[] } | undefined {
  for (const redirect of allRedirects(commands)) {
    const guess = redirect.paths.find(
      path => path.length <= words.length && path.every((word, i) => words[i] === word),
    )
    if (guess) {
      return { redirect, guess }
    }
  }
  return undefined
}
