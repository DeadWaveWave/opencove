import { GUIDES, exitLine, helpTopics } from './helpTopics'

const topicLine = Object.entries(helpTopics)
  .map(([name, topic]) => `${name} (${topic.purpose})`)
  .join(', ')

/**
 * The root help: a capability map organised by intent, kept short enough to read in one screen.
 * Every command it names resolves in the registry (tests/unit/app/cliRootHelp.spec.ts).
 */
export const rootHelp = `OpenCove CLI — operate the OpenCove canvas for the user

Usage: opencove <noun> <verb> [options]        First command: opencove tree

See
  tree                          Everything on the canvas: project, Spaces, nodes and their states
  context, whoami               Where you are; who you are and your access level
  node|space|project list|get   One kind of thing in detail
  task|note list|get|update     Tasks and notes; task done marks a task done
  search "<text>"               Find nodes and Spaces by remembered words
  terminal read, agent read     What a terminal shows; an agent's last reply or screen
  activity list                 What agents changed or were refused

Arrange the canvas
  node create|update|move|copy|convert|delete   space create|update|move|archive
  project rename|remove              canvas arrange|focus

Run things
  terminal run "<command>" --wait    Run in a visible terminal; returns the exit code
  terminal send --until "output:<re>"  Type into a terminal; wait for output
  terminal list|get|read|wait|send|stop|restart   worktree list|create|rename-branch|archive
  website list|get|update|navigate|reload|back|forward|stop

Work with agents
  node create agent --prompt "…" --wait --read
  agent list|get|prompt|wait|read|restart|stop   task run|claim|release   note append

Configure OpenCove (operator level)
  settings list|get|set|reset        plugin list|install|run|…

Advanced: api, events, fs, session, pty, mount, endpoint, worker, runtime, ping, status

Help      opencove help <command…>   or   opencove help <topic>
Topics    ${topicLine}
Guides    opencove skill ${GUIDES.join(' | ')}
Targets   --node/--space/--project take @self, @parent, an ID, an exact name, or a 6+ character ID prefix
Output    JSON on stdout (--json is accepted); errors on stderr with "next": commands you can run as written
Exit      ${exitLine}
AI agents: run \`opencove skill\` for a usage guide.
`
