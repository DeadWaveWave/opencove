# Agent access

For the person who owns the canvas: what an agent running in OpenCove may do with the
`opencove` CLI, how to limit it, and what the limit does not cover.

Every OpenCove terminal gets its own short-lived credential, bound to its node, Space and
project. The Worker checks each call against that identity. A person's own CLI (a
desktop or Worker token) is not limited by anything on this page.

## Agent control level

You choose it in **Settings → Agent → Permissions → Agent control**.

- **Operator** (the default) = an agent may do everything a person can do in the app, in any
  project. Managing [the Worker itself](#managing-the-worker) has its own switch, on by default.
- **Collaborator** = an agent:
  - ends or restarts only windows it started, or that an agent it started began (its own
    creation tree);
  - writes only in its own project;
  - has no `configure` operations (settings, plugins, `project rename|remove`) and no
    [`human`](#what-only-the-operator-level-adds) operations (adding projects, remote
    connections, mounts, typing into another session).

The desktop app says so once. When the first agent runs at the Operator level, on a new
installation and on one that was updated, a bar under the canvas reads "Agents on your canvas can
change anything in OpenCove, in every project (Operator)." with **Keep Operator**, **Use
Collaborator** and **Open settings**:

- It stays, also after a restart, until you answer it with one of the first two or by choosing a
  level in the app's Settings. It blocks nothing, and the level stays Operator meanwhile.
- No operation answers it. The answer is kept by the app's own window and is no setting, so there
  is no `opencove` command for it. An agent that writes `agentControlLevel` answers nothing: at
  Collaborator the bar is hidden because it would be untrue, and at Operator it is back. This is no
  barrier to an agent that changes OpenCove's own files: it runs as your user, and an Operator can
  add any folder as a project and write files there ([limits](#what-this-does-not-protect-against)).
- The Web UI neither shows nor answers it.

How the Collaborator rules apply:

- **Own project, however a Space is named.** A Space named without a project (`--space Review`,
  `--space-name`, `--worker --branch`, `--worker --path`) is looked up in the caller's own
  project first; a Space found only in another project is refused (`project_mismatch`). Plugin
  window operations (`plugin.view.close`, `plugin.view.setTitle`) follow the same rule; a view
  with no canvas node (a sidebar or preview) is checked by its project. File and Git worktree
  writes in a mount (the `*InMount` operations) follow it too: the mount must belong to the
  caller's own project.
- **Sessions no window owns.** `session kill`, and an `agent.prompt` call addressed by session
  id (`api call`), on a session that no canvas window owns are refused, because its project and creator cannot be known. The
  same holds for a node id that no saved agent or terminal window owns. The caller's own
  session is always its own.
- **A session counts as live** unless the runtime shows it ended, so the end-session rule also
  covers sessions OpenCove cannot observe. `space archive --dry-run` answers that rule exactly as
  the real run does. When the app state cannot be read, the call fails with
  `persistence.unavailable` and changes nothing; it is never let through unchecked.

A Collaborator's terminal types only into plain terminals its own creation tree started:
`terminal send` into a terminal a person opened is refused ("…at the Collaborator level an agent
types only into those. … Nothing was changed."). At the Operator level `terminal send` types into any plain
terminal, as a person's own CLI does. At every level agents are messaged with `agent prompt`.

A person's own shell (a canvas terminal the person opened, known to run no agent) is not
bound by the creation-tree rule: it ends and restarts any session in its own project, and it takes
a task there out of `doing` and releases it whichever agent holds it. It still acts at Collaborator
(writes only in its own project, claims tasks only for agents it started) and types only into
terminals it started.
"Hosts an agent" has one meaning for every rule: an agent window, or a terminal whose agent run
state is anything but exited (unknown included); when OpenCove cannot tell, the terminal counts
as hosting an agent and gets no exemption. An agent typed at a terminal's prompt counts only while
it runs (including while an agent it started inside runs); once it exits, the terminal is a
person's shell again. A terminal whose agent activity OpenCove cannot
observe (a WSL terminal, a shell other than an interactive bash or zsh, a terminal whose
activity setup failed, or one the Worker did not start itself) is treated as possibly hosting
an agent. Every install starts at Operator until a level is chosen in Settings.

The level applies to a terminal that hosts an agent: an agent window, or a plain terminal
in which an agent program is running. In a plain terminal OpenCove recognizes `claude`, `codex`,
`pi`, `agy`, `opencode` and `kimi` typed at the prompt; another program started there
leaves the terminal a person's shell. Other session callers, such as a terminal on a
remote Worker or a standalone `session run-agent`, act at Collaborator. An agent can see
its level with `opencove whoami` (`controlLevel`, and `access` with one sentence on what
the level allows and the guide `opencove skill access`) and what it may call with
`opencove api ops --fields id,access`. An Operator-level agent can change the level
(`opencove settings set agentControlLevel collaborator`); a Collaborator cannot.

## Refusals

A refused call changes nothing. It exits 4 with `common.forbidden` and `retryable: false`,
its message ends "Nothing was changed." and names the remedy: the Operator level and where to
turn it on (offered only to a caller known to host an agent), or that a person can do it in
OpenCove. It never suggests another credential. `details.reason` says why:

| `details.reason` | Meaning |
| --- | --- |
| `operation_denied` | The operation is not available at this level (`requires`: `operator_level`, `person` or `opencove`) |
| `field_denied` | A launch or prompt field agents may not set, such as `env` |
| `not_created_by_caller` | The session, agent or terminal is outside the caller's creation tree |
| `project_mismatch` | The target is in another project (Collaborator) |
| `agent_identity_mismatch` | A task claimed or released for an agent outside the caller's tree |
| `not_current_holder` | A task held by another agent: released, or taken out of `doing` |
| `canvas_unreachable` | The terminal runs on another Worker than its canvas |

A stop that a remote Worker did not confirm is reported, never assumed: `session kill` fails
with `terminal.kill_failed` (the session may still run), and `node delete` / `agent stop` rows
say `session: "stop_failed"` (the window is still closed). Stopping a session that already
ended changes nothing and succeeds.

## Resume ids stay with the person

An agent never reads a provider's resume id. Where a person sees `resumeSessionId`, an agent's
result says `resumable: true|false`: `agent read`, `session get`, `session final`, the task's
recorded agent sessions and `agent.listSessions` rows. A session of an agent that OpenCove no
longer has says `false`. Agents cannot launch with a resume id either. The guarantee covers these
structured fields; terminal text a provider prints (an exit banner in the screen or scrollback) is
not rewritten.

## What each class of operation covers

Every operation the Worker offers belongs to one class (`OPERATION_CLASSES` in
`src/app/main/controlSurface/http/operationClasses.ts`).

| Class | What it covers | Examples | Collaborator | Operator |
| --- | --- | --- | --- | --- |
| read | Queries that change nothing | `opencove tree`, `opencove agent read --node Reviewer`, `opencove activity list` | yes | yes |
| canvas | Create, change or remove canvas content | `opencove node create note --text "Review"`, `opencove node move --node Progress --to Review`, `opencove space archive --space Ideas --dry-run` | yes | yes |
| runtime | Processes, files and Git | `opencove terminal run "pnpm test" --wait`, `opencove agent stop --node Reviewer`, `opencove worktree create --space Review` | yes | yes |
| coordinate | Work between agents | `opencove agent prompt --node Reviewer --text "Check the docs too"`, `opencove task claim --task Docs` | yes | yes |
| configure | What a person configures in Settings | `opencove settings set uiTheme dark`, `opencove plugin install ./my-plugin`, `opencove project rename --project @self --name "Docs"` | no | yes |
| human | What a person decides about the installation | `opencove project add --path /workspace/app --name App`, `opencove mount create --project App --endpoint-id endpoint-id-123 --root-path /workspace`; see [below](#what-only-the-operator-level-adds) | no | yes |
| internal | OpenCove's own plumbing | sync, maintenance, plugin views | no | no |

Within an allowed class some operations carry extra limits, for example:

- An agent restarts or closes its own window only with `--including-self`. `agent prompt`
  refuses provider commands.
- Agents create other agents at most three generations deep and with at most six live
  descendants (`opencove whoami --tree`).
- `note append` reaches only notes in the caller's project; `task claim` and `task release`
  act only for the caller's own agents or agents it started (a person's own shell releases the
  task of any agent). At the Operator level an agent claims and releases tasks for any agent, as a
  person can; one task per agent and the same Space still apply.
- The status of a task that an agent holds in `doing` is that agent's: another agent does not
  change it with `task done` or `--status`. A Collaborator is refused (`not_current_holder`); an
  Operator is stopped with exit 1 (`task.already_claimed`) and the `task release` that does it on
  purpose ([Tasks](TASK_WORKFLOWS.md#the-status-of-a-held-task)).
- An agent cannot launch another agent with a different environment, executable or
  resumed conversation; the configured ones always apply (they are settings, which an
  Operator-level agent can change). `--full-access` may be chosen for one launched agent and
  never changes Settings.

Two cases worth knowing: `space archive` is a canvas operation although it stops the
sessions of every node in the Space; and `project remove` (configure) also drops the
project's entries from two settings maps, `taskPromptTemplatesByWorkspaceId` and
`projectRolesByWorkspaceId`.

## What only the Operator level adds

These are refused for a Collaborator and allowed for an Operator-level agent. A person does
the same in the app:

| Action | Where a person does it |
| --- | --- |
| Add a project or approve a folder | Add Project in the Sidebar |
| Remote Workers, endpoints and mounts | Settings → Worker → Remote Connections |
| Enable a plugin, apply code to an enabled plugin | Settings → Plugins |
| Type into a terminal a person opened | That window |
| Agent control level | Settings → Agent → Permissions → Agent control |
| The Worker itself, while [Agents manage the Worker](#managing-the-worker) is on | Settings → Worker |
| Full Access Mode | Settings → Agent → Providers → Permissions → Full Access Mode |
| Every other setting | Its Settings page; `opencove settings get <key>` names it |

Nothing is reserved for a person. To keep agents out of everything in this table, choose
Collaborator; an agent at that level cannot raise it.

### Managing the Worker

The Worker's own runtime is six operations: `worker.config.get`, `worker.config.set`,
`worker.shutdown`, `worker.webAccess.setSettings`, `worker.webAccess.setSecurity` and
`auth.issueWebSessionTicket`. An Operator-level agent may call them while **Settings → Agent →
Permissions → Agents manage the Worker** is on (`agentWorkerAccess`, on by default). They have no
command of their own; an agent calls them through `opencove api call`. The `worker.config` and
`worker.webAccess` ones exist only on the Worker that the desktop app starts.

- Turn the switch off to keep the Worker to yourself and stay at Operator for everything else.
  An agent can turn it off, but only a person turns it on: an agent's `settings set` or
  `settings reset` of it is refused.
- `worker.shutdown` stops the Worker, and with it every session on it, the caller's own included.
- The token saved for a remote Worker is never shown to an agent. `worker.config.get` and a
  refused `worker.config.set` return `{ "set": true }` in its place.
- `auth.issueWebSessionTicket` opens a signed-in Web session. That session acts as you, not
  as an agent, and it ends with your setting: turning **Agents manage the Worker** off, or lowering
  the level to Collaborator, ends every Web session opened from a ticket an agent issued, and every
  unclaimed ticket, at once; no ticket an agent issued can be claimed while either is off. Web
  sessions you opened yourself are not affected. Restart the Worker, or change the Browser Access
  password, to end all Web sessions. While Browser Access has a password, nobody is issued a ticket.
- A browser session and the Web UI's own listener never reach these operations.

Two things are the same at every level. Agents never read `secret` settings, and
Collaborators see `private` ones redacted ([Settings](SETTINGS.md#sensitivity-and-agent-access)).
`terminal send` does not type into a window that runs an agent, for a person's CLI either;
raw input to any window is the `session.writeNode` operation (`opencove api call`), which an
Operator-level agent may call. The guidance agents receive tells them never to answer another
agent's dialog on their own; at the Operator level that is guidance, not a refusal.

## Plugin code

A plugin's backend runs with your user's rights. At the Operator level an agent manages
plugins as a person does: a plugin it installs is enabled at once, it enables, updates,
applies, reloads and rolls back plugins whether or not they are enabled, and a Git install may
run the repository's build script in the Worker. A Collaborator has no plugin operations. A
plugin preview is opened only by an OpenCove window; agents open windows of enabled plugins
(`opencove plugin open`).

Details: [Plugins](PLUGINS.md).

## Claude Code permission prompts

Claude Code agents start with the CLI's read-only queries and non-destructive canvas edits
pre-allowed (65 `Bash(opencove <command>:*)` rules), so they do not ask permission for them.
Reading a file never asks: `opencove fs ls`, `fs read` and `fs stat` are pre-allowed, inside the
folders OpenCove serves to the agent. Deletes, archives, stops, process starts, settings, plugins
and `opencove fs write` are not pre-allowed; they go through your own Claude Code permission
mode. The list is in
`src/contexts/agent/infrastructure/providers/claude-code/claudePreallowedCommands.ts`.

A rule covers a command's options too. A text option's file form (`--text-file <path>`,
`--requirement-file <path>`) has the CLI read that file as you, so a pre-allowed note or task
edit can put the text of a file you can read on the canvas without a prompt.

## Protecting the agent's own work

An agent cannot close or delete its own node, restart its own agent, or archive or remove
the Space or project that holds it, unless it passes `--including-self`. The refusal is
`including_self_required`. The bundled guide tells agents to pass it only when you asked
for exactly that. `terminal restart` of the terminal the command runs in is refused
outright (`restart_self`): stopping it would end the restart halfway.

## What agents did

`opencove activity list` shows, newest first, every call an OpenCove terminal made that
changed something and every refused call: operation, class, decision, level, caller node,
target title, outcome and `changes`: the fields a write changed (`from`/`to` for title and
status only; the table's CHANGES column, e.g. `status doing→done, frame`). A refused call
carries `reason` (the table's REASON column, e.g. `operation_denied`, `not_created_by_caller`). A dry run writes
nothing, so only a refused one is recorded (marked as a dry run). A focus or an agent restart
that no window took has outcome `not_delivered`; a restart a window took is `ok`, or `failed`
when the window reported that it failed. A call that failed although the change may have been made
(the answer of another Worker was lost, or Enter was pressed for a prompt and no turn was seen to
start) is `unknown`, not `failed`; entries of older Workers say `failed` for it. Setting keys, plugin
sources and file paths are recorded; reads, prompt text, file contents and setting values never are. An agent sees only
its own project's entries. About 2 MB is kept.

```sh
opencove activity list -o table
opencove activity list --decision denied --since 2h
opencove activity list --node Reviewer --full
```

## What this does not protect against

Grants prevent mistakes by cooperating agents; they are not a sandbox. At the Operator level
nothing in OpenCove is held back from an agent. The control level
limits what the `opencove` tool will do for an agent's terminal, and a process running as
the same OS user can reach around it. An agent's terminal runs as your
user and can still run any program, read and write any file you can, and reach the network.
A plain terminal that starts an agent program gets that agent's level. The activity record
is a visibility aid stored with your user's rights, not a tamper-proof audit log. For work
you would not let a program do as you, use an operating-system sandbox, a separate user
account or a container in addition to these settings.
