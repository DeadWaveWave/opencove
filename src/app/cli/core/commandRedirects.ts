import { statSync } from 'node:fs'
import type { Command } from './command'
import type { LooseArgs } from './commandResolution'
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
  /** The target applies only to guesses this accepts (one redirect, several meanings). */
  when?: (args: LooseArgs) => boolean
  /** The caller's free words become the one positional slot, joined by spaces. */
  joinWords?: true
  /** Options the target does not take are left out instead of falling back to its help. */
  keepAccepted?: true
}
export interface CommandRedirect {
  paths: readonly (readonly string[])[]
  /** One sentence naming the command that does this; "Nothing was changed." is appended. */
  message: string
  targets: readonly RedirectTarget[]
  /**
   * The message is the answer and the target only where to look next ("undo" is not a spelling of
   * "activity list"): such a guess is always answered, never run as its target.
   */
  answer?: true
}

const nodeTarget = ['node', 'id', 0] as const
/** A Space named by --space, --name or the first word ("space tidy Review"). */
const spaceTarget = ['space', 'name', 0] as const

/** A URL has a scheme ("https://…") or names a host with a port, or localhost. */
function opensAsWebsite(args: LooseArgs): boolean {
  const word = args.positionals[0]
  return (
    args.options.url !== undefined ||
    (word !== undefined &&
      (/^[a-z][a-z\d+.-]*:\/\//i.test(word) ||
        /^localhost(:\d+)?(\/|$)/i.test(word) ||
        /^[\w-]+(\.[\w-]+)*:\d+(\/|$)/.test(word)))
  )
}

/**
 * A UNC or device path (`\\host\share`, `\\?\C:\x`, `//host/share`): never stat'ed, since on
 * Windows that contacts the host (and may authenticate or block); both answers are offered.
 */
function remotePath(path: string | undefined): boolean {
  return path !== undefined && /^[\\/]{2}/.test(path)
}

function isDirectory(path: string | undefined): boolean {
  try {
    return path !== undefined && statSync(path).isDirectory()
  } catch {
    return false
  }
}
const settingsVerbs = ['list', 'get', 'set', 'reset'] as const

/** "node create <word>" spelled with another name for a kind: each word and its real kind. */
const createKind = (words: readonly string[]) => words.map(word => ['node', 'create', word])
const hasWords = (args: LooseArgs) => args.positionals.length > 0
/** Under a web word ("node create browser example.com") a bare host is an address too. */
const webAddress = (args: LooseArgs) =>
  opensAsWebsite(args) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(args.positionals[0] ?? '')
/** Kind synonyms under "node create"; all are writes, so they answer with next, never run. */
const createKindRedirects: readonly CommandRedirect[] = [
  {
    paths: createKind(['image', 'picture', 'photo', 'screenshot']),
    message:
      'An image opens as a document window (it shows image files too) with "opencove node create document".',
    targets: [{ path: ['node', 'create', 'document'] }],
  },
  {
    paths: createKind(['file', 'markdown', 'md', 'pdf', 'doc']),
    message: 'A file opens as a document window with "opencove node create document".',
    targets: [{ path: ['node', 'create', 'document'] }],
  },
  {
    paths: createKind(['dir', 'directory', 'files', 'explorer']),
    message: 'A directory opens as a folder window with "opencove node create folder".',
    targets: [{ path: ['node', 'create', 'folder'] }],
  },
  {
    paths: createKind(['browser', 'web', 'url', 'page', 'site', 'link', 'webpage']),
    message: 'A web page opens with "opencove node create website".',
    targets: [
      { path: ['node', 'create', 'website'], from: { url: ['url', 0] }, when: webAddress },
      { path: ['node', 'create', 'website'], when: args => !webAddress(args) },
    ],
  },
  {
    paths: createKind(['shell', 'term', 'console']),
    message: 'A shell opens with "opencove node create terminal".',
    targets: [{ path: ['node', 'create', 'terminal'] }],
  },
  {
    paths: createKind(['cmd', 'command', 'run']),
    message:
      'A command runs in a new terminal with "opencove terminal run"; a plain shell is "opencove node create terminal".',
    targets: [
      { path: ['terminal', 'run'], joinWords: true, when: hasWords },
      { path: ['node', 'create', 'terminal'], when: args => !hasWords(args) },
    ],
  },
  {
    paths: createKind(['todo', 'ticket', 'issue', 'card']),
    message: 'A task is created with "opencove node create task".',
    targets: [{ path: ['node', 'create', 'task'], from: { requirement: ['requirement', 0] } }],
  },
  {
    paths: createKind(['sticky', 'text', 'memo', 'comment']),
    message: 'A note is created with "opencove node create note".',
    targets: [{ path: ['node', 'create', 'note'], from: { text: ['text', 0] } }],
  },
  {
    paths: createKind(['space', 'group']),
    message: 'A Space is created with "opencove space create".',
    targets: [{ path: ['space', 'create'], from: { name: ['name', 0] } }],
  },
]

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
    paths: [
      ['node', 'duplicate'],
      ['node', 'clone'],
    ],
    message: 'Nodes are copied with "opencove node copy".',
    targets: [{ path: ['node', 'copy'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['node', 'mv']],
    message: 'Nodes are moved with "opencove node move".',
    targets: [
      { path: ['node', 'move'], from: { node: nodeTarget, to: ['to', 1] }, needs: ['node'] },
    ],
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
      ['agent', 'rm'],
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
      ['terminal', 'add'],
      ['terminal', 'exec'],
      ['terminal', 'start'],
      ['terminal', 'spawn'],
    ],
    message:
      'A shell that stays open is "opencove node create terminal"; one command in a visible terminal is "opencove terminal run".',
    targets: [
      { path: ['terminal', 'run'], when: hasWords },
      { path: ['node', 'create', 'terminal'], when: args => !hasWords(args) },
    ],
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
      ['agent', 'ask'],
      ['agent', 'msg'],
      ['agent', 'say'],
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
      ['agent', 'run'],
      ['agent', 'add'],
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
    paths: [['space', 'resize']],
    message: 'Spaces are resized with "opencove space update --width --height".',
    targets: [{ path: ['space', 'update'], from: { space: ['space', 'id', 0] }, needs: ['space'] }],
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
    paths: [
      ['note', 'create'],
      ['note', 'new'],
      ['note', 'add'],
    ],
    message: 'Notes are created with "opencove node create note".',
    targets: [{ path: ['node', 'create', 'note'], from: { text: ['text', 0] } }],
  },
  {
    paths: [
      ['note', 'write'],
      ['note', 'set'],
    ],
    message: 'Note text is replaced with "opencove note update --text".',
    targets: [{ path: ['note', 'update'], from: { node: nodeTarget, text: ['text', 1] } }],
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
      ['task', 'add'],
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
    paths: [['run'], ['exec']],
    message: 'A command runs in a new visible terminal with "opencove terminal run".',
    targets: [{ path: ['terminal', 'run'] }],
  },
  {
    paths: [['open']],
    message:
      'Things open on the canvas as nodes: a URL with "opencove node create website --url", a folder with "opencove node create folder", a file with "opencove node create document".',
    targets: [
      {
        path: ['node', 'create', 'website'],
        from: { url: ['url', 0] },
        needs: ['url'],
        when: opensAsWebsite,
      },
      {
        path: ['node', 'create', 'folder'],
        when: args =>
          !opensAsWebsite(args) &&
          (remotePath(args.positionals[0]) || isDirectory(args.positionals[0])),
      },
      {
        path: ['node', 'create', 'document'],
        when: args =>
          !opensAsWebsite(args) &&
          (remotePath(args.positionals[0]) || !isDirectory(args.positionals[0])),
      },
    ],
  },
  {
    paths: [['website', 'open'], ...['create', 'new', 'add'].map(verb => ['website', verb])],
    message: 'A web page opens on the canvas with "opencove node create website --url".',
    targets: [{ path: ['node', 'create', 'website'], from: { url: ['url', 0] }, needs: ['url'] }],
  },
  {
    paths: [['rm'], ['delete'], ['del'], ['remove']],
    message: 'Nodes are removed with "opencove node delete".',
    targets: [{ path: ['node', 'delete'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['describe'], ['show'], ['cat']],
    message: 'One node is read with "opencove node get".',
    targets: [{ path: ['node', 'get'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [['find'], ['grep']],
    message: 'Nodes and Spaces are found by their words with "opencove search".',
    targets: [{ path: ['search'], joinWords: true }],
  },
  {
    paths: [['focus'], ['goto'], ['go']],
    message: 'The canvas shows a node with "opencove canvas focus node".',
    targets: [{ path: ['canvas', 'focus', 'node'], from: { node: nodeTarget }, needs: ['node'] }],
  },
  {
    paths: [
      ['arrange'],
      ['tidy'],
      ['layout'],
      ...['tidy', 'layout', 'organize'].map(verb => ['canvas', verb]),
      ...['arrange', 'tidy', 'layout', 'organize'].map(verb => ['space', verb]),
      ['node', 'arrange'],
    ],
    message:
      'The canvas is tidied with "opencove canvas arrange"; check what moves with --dry-run first.',
    targets: [
      { path: ['canvas', 'arrange'], from: { space: spaceTarget }, fixed: ['--dry-run'] },
      { path: ['canvas', 'arrange'], from: { space: spaceTarget } },
    ],
  },
  {
    paths: [['log'], ['logs'], ['history']],
    message:
      'What agents changed is "opencove activity list", a terminal\'s output is "opencove terminal read", and an agent\'s replies are "opencove agent read".',
    targets: [{ path: ['activity', 'list'] }],
    answer: true,
  },
  {
    paths: [['undo']],
    message:
      'There is no undo command. A write returns "previous" (what it replaced) and "node delete" returns the removed note, task or website in "data": apply those values again to go back. "opencove activity list" shows what was changed.',
    targets: [{ path: ['activity', 'list'] }],
    answer: true,
  },
  {
    paths: [['restore'], ['undelete'], ['node', 'restore'], ['node', 'undelete']],
    message:
      'A deleted node is not kept. "node delete" printed its data, frame and Space: create it again from those (it gets a new ID). "opencove activity list" shows what was deleted when.',
    targets: [{ path: ['activity', 'list'] }],
    answer: true,
  },
  {
    paths: [['version']],
    message: 'The CLI version is printed by "opencove --version".',
    targets: [{ path: [], fixed: ['--version'] }],
  },
  {
    paths: [['task', 'start']],
    message: 'A task gets an agent that works on it with "opencove task run".',
    targets: [
      { path: ['task', 'run'], from: { task: ['task', 'node', 'id', 0] }, needs: ['task'] },
    ],
  },
  {
    paths: [['task', 'assign']],
    message: 'A task is given to an agent with "opencove task claim --agent".',
    targets: [
      {
        path: ['task', 'claim'],
        from: { task: ['task', 'node', 'id', 0], agent: ['agent', 1] },
        needs: ['task'],
      },
    ],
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
      ['task', 'close'],
    ],
    message: 'A task is marked done with "opencove task done".',
    targets: [{ path: ['task', 'done'], from: { node: ['node', 'task', 'id', 0] } }],
  },
]

/** Verb synonyms tried for every noun that has the canonical verb, after the curated list. */
const synonyms: readonly (readonly [string, readonly string[]])[] = [
  ['list', ['ls']],
  ['get', ['show', 'describe', 'info', 'read', 'cat', 'view']],
  ['move', ['mv']],
  ['create', ['new', 'add']],
]
/** A noun's removal verb, in order of preference, and the guesses that mean it. */
const removalVerbs = ['delete', 'remove', 'archive', 'uninstall']
const removalGuesses = ['delete', 'rm', 'remove', 'del']
/** Guesses that mean "print what it wrote", for every noun with a read command of its own. */
const readGuesses = ['cat', 'output', 'tail', 'log', 'logs', 'print']
/** Guesses that mean "show it on the canvas", for every noun "canvas focus" takes. */
const focusGuesses = ['focus', 'open', 'goto', 'go']

/** The plural a caller types for a noun: tasks, activities; none for a noun ending in s. */
export function pluralOf(noun: string): string | undefined {
  if (noun.endsWith('s')) {
    return undefined
  }
  return noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`
}

/**
 * The redirect for a single-target command: its selector takes the caller's first free word; a
 * move's destination takes the second ("node mv Progress Review" → --to Review), and so does the
 * text of a command that sends text ("tell Helper hi" → --text hi). A command with a free-text
 * slot gives its first word to the selector only when that selector is required.
 */
export function positionalSelector(command: Command): Pick<RedirectTarget, 'from'> {
  const selector = Object.entries(command.options ?? {}).find(([, spec]) => spec.selector)
  if (!selector) {
    return {}
  }
  if (command.positionals?.length) {
    return selector[1].required ? { from: { [selector[0]]: [selector[0], 0] } } : {}
  }
  const second = command.options?.to ? 'to' : command.options?.text ? 'text' : undefined
  return {
    from: {
      [selector[0]]: [selector[0], 'id', 0],
      ...(second ? { [second]: [second, 1] } : {}),
    },
  }
}

/** Guesses that mean "find": every node noun answers with search, kind nouns add --kind. */
const searchGuesses = ['search', 'find', 'grep']

function genericRedirects(commands: readonly Command[], curated: readonly CommandRedirect[]) {
  const exact = (path: readonly string[]) => commands.find(c => c.path.join(' ') === path.join(' '))
  const redirects: CommandRedirect[] = []
  const taken = (path: readonly string[]) =>
    commands.some(c => path.every((word, i) => c.path[i] === word)) ||
    [...curated, ...redirects].some(r => r.paths.some(p => p.join(' ') === path.join(' ')))
  const add = (redirect: CommandRedirect) => {
    const paths = redirect.paths.filter(path => !taken(path))
    if (paths.length) {
      redirects.push({ ...redirect, paths })
    }
  }
  const nouns = [...new Set(commands.map(c => c.path[0]))]
  // Before the synonyms of "get": "terminal cat" asks for the output, not for the window's state.
  for (const noun of nouns) {
    const read = exact([noun, 'read'])
    if (read) {
      add({
        paths: readGuesses.map(guess => [noun, guess]),
        message: `The command is "opencove ${noun} read".`,
        targets: [{ path: read.path, ...positionalSelector(read) }],
      })
    }
  }
  for (const noun of nouns) {
    const removal = removalVerbs.find(verb => exact([noun, verb]))
    const pairs: [string, string[]][] = [
      ...synonyms.map(([verb, guesses]): [string, string[]] => [verb, [...guesses]]),
      ...(removal ? [[removal, removalGuesses] as [string, string[]]] : []),
    ]
    for (const [verb, guesses] of pairs) {
      const target = exact([noun, verb])
      if (target) {
        add({
          paths: guesses.map(guess => [noun, guess]),
          message: `The command is "opencove ${noun} ${verb}".`,
          targets: [
            {
              path: [noun, verb],
              ...positionalSelector(target),
              ...(verb === removal && target.options?.['dry-run'] ? { fixed: ['--dry-run'] } : {}),
            },
          ],
        })
      }
    }
  }
  for (const noun of nouns) {
    const focus = exact(['canvas', 'focus', noun])
    if (focus) {
      add({
        paths: focusGuesses.map(guess => [noun, guess]),
        message: `The canvas shows a ${noun === 'space' ? 'Space' : noun} with "opencove canvas focus ${noun}".`,
        targets: [{ path: focus.path, ...positionalSelector(focus) }],
      })
    }
  }
  // A plural noun alone is its list: "opencove tasks" is "opencove task list".
  for (const noun of nouns) {
    const plural = pluralOf(noun)
    if (plural && exact([noun, 'list'])) {
      add({
        paths: [[plural]],
        message: `The list is "opencove ${noun} list".`,
        targets: [{ path: [noun, 'list'], keepAccepted: true }],
      })
    }
  }
  // Kind nouns (the nodes "node create <kind>" makes that are nouns themselves) take the node
  // verbs they lack: "note delete" is "node delete", "task rename" is "node rename" redirected.
  const kinds = nouns.filter(noun => exact(['node', 'create', noun]))
  const nodeRedirects = [...curated, ...redirects].filter(r =>
    r.targets.every(t => t.path[0] === 'node' || t.path[0] === 'canvas'),
  )
  for (const kind of kinds) {
    const article = /^[aeiou]/.test(kind) ? 'An' : 'A'
    const create = [...curated, ...redirects].find(r =>
      r.paths.some(p => p[0] === kind && (p[1] === 'create' || p[1] === 'new')),
    )
    add({
      paths: ['create', 'new', 'add'].map(verb => [kind, verb]),
      message:
        create?.message ?? `${article} ${kind} is created with "opencove node create ${kind}".`,
      targets: create?.targets ?? [{ path: ['node', 'create', kind] }],
    })
    // The caller said which kind: a delete carries it, so a node of another kind with that name
    // is refused instead of removed ("note rm Report" never deletes a task named Report).
    const ofKind = (target: RedirectTarget): RedirectTarget =>
      target.path.join(' ') === 'node delete'
        ? { ...target, fixed: [...(target.fixed ?? []), '--kind', kind] }
        : target
    for (const command of commands.filter(c => c.path.length === 2 && c.path[0] === 'node')) {
      add({
        paths: [[kind, command.path[1]]],
        message: `${article} ${kind} is a node: the command is "opencove node ${command.path[1]}".`,
        targets: [ofKind({ path: command.path, ...positionalSelector(command) })],
      })
    }
    for (const redirect of nodeRedirects) {
      add({
        ...redirect,
        targets: redirect.targets.map(ofKind),
        paths: redirect.paths.filter(p => p.length === 2 && p[0] === 'node').map(p => [kind, p[1]]),
      })
    }
  }
  if (exact(['search'])) {
    for (const noun of ['node', ...kinds]) {
      add({
        paths: searchGuesses.map(verb => [noun, verb]),
        message: 'Nodes and Spaces are found by their words with "opencove search".',
        targets: [
          {
            path: ['search'],
            joinWords: true,
            ...(noun === 'node' ? {} : { fixed: ['--kind', noun] }),
          },
        ],
      })
    }
  }
  return redirects
}

const cache = new WeakMap<readonly Command[], readonly CommandRedirect[]>()

/** The curated redirects followed by the verb synonyms the registry supports. */
export function allRedirects(commands: readonly Command[]): readonly CommandRedirect[] {
  let redirects = cache.get(commands)
  if (!redirects) {
    const curated = [...commandRedirects, ...createKindRedirects]
    redirects = [...curated, ...genericRedirects(commands, curated)]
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
