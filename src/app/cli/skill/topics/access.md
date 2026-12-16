# Access: what you may do and what stays with the user

Grants prevent mistakes by cooperating agents; they are not a sandbox: your terminal still runs
programs as the user. Act on the user's request, even where more is allowed. Never print tokens or
seek another agent's credentials.

## Your level

```sh
opencove whoami --fields access
opencove api ops --prefix settings --fields id,class,access
opencove api schema session.launchAgent
```

`access` is `{level, allows, guide}`: your level, one sentence on what it allows, and this guide.
Agent control level (Settings → Agent → Permissions → Agent control):

- Operator (the default): everything the user can do in the app, in any project, including
  claiming and releasing tasks for any agent and `terminal send` into any plain terminal.
- Collaborator: you end or restart only windows you or agents you started created; you write
  only in your own project (a Space named without `--project` is looked up there; another
  project's Space is refused); settings, plugins, `project rename`, `project remove` and the
  installation changes under "Operator only" are refused. A session id no window owns cannot be killed or prompted by id (your own session can). A
  session counts as live unless it visibly ended; `space archive --dry-run` refuses as the real
  run would.
- `terminal send` never types into a terminal that runs an agent; a Collaborator types only into
  plain terminals it or agents it started created. The user's own shell (a terminal the user opened in
  which OpenCove sees no agent; in doubt it counts as an agent's) may end and restart any session
  in its project.
- You never see a provider's resume id: results say `resumable: true|false` instead.

A refusal exits 4 with `common.forbidden` and `retryable: false`, says "Nothing was changed."
and names the remedy.
`details.reason`: `operation_denied`, `field_denied`, `not_created_by_caller`,
`project_mismatch`, `agent_identity_mismatch`, `not_current_holder` or `canvas_unreachable`.
`api ops` and `api schema` show each operation's `class` and `access` (allowed, denied with a
reason, or constrained; launch schemas list `rejectedFields`).

## Operator only

At Collaborator these are refused with exit 4, "Nothing was changed." and the place where the
user can raise the level. Tell the user and stop; a refusal is not a reason to try another
route. At Operator they are allowed; act only as the user asked.

- Adding projects and approving folders; remote connections and mounts (Settings → Worker).
- Enabling plugins, applying code to an enabled one, running a repository's build script.
- Settings of every kind: the control level, Full Access Mode, provider environment and
  executables, quick commands, task templates, the guidance agents receive and others. Secret
  values are never shown to agents.
- Typing into a terminal the user opened, and raw input to any window (`session.writeNode`
  through `api call`). Another agent's dialog is still the user's to answer unless the user
  told you to answer it.

The Worker's own runtime (its configuration, shutdown, Browser Access, web session tickets) also
needs the user's "Agents manage the Worker" setting (`agentWorkerAccess`, on by default). There is
no command for it: use `opencove api call`, e.g. `worker.config.get`. `worker.shutdown` ends every
session on the Worker, yours included, so run it only when the user asked for it. You can turn the
setting off; only the user turns it on. Check it with `opencove settings get agentWorkerAccess`.

## Starting agents and terminals

Start runtimes with `node create agent`, `node create terminal`, `terminal run` or `task run`.
Agents you start inherit the user's saved settings; `--full-access` or `--no-full-access` chooses
Full Access for that one agent and its restarts and never changes Settings (default: Settings →
Agent → Providers → Permissions → Full Access Mode). Launch fields such as `env` or an executable
override are refused (`field_denied`). Agents and terminals that agents start share six live
slots per creation tree, three generations deep; `opencove whoami --tree` shows them.

<!-- initial-prompt-rules:start -->
Agent-terminal prompt rules:
- Launches: describe a task in a sentence; single ASCII words and provider command names are refused; unspaced Chinese/Japanese/Korean text is fine.
- Provider controls: no leading /; Claude also refuses ! # &; Codex, OpenCode, Pi, Gemini and Antigravity also refuse !.
- Exit aliases: no exit, quit, :q, :q!, :wq or :wq!.
- File references: no @ anywhere. Read approved content with opencove fs read --uri file:///workspace/README.md --fields content (replace the absolute URI), then paste the content.
- Codex skills: no $name or linked skill mentions; paste the instructions.
- Leading dashes: Claude Code and Pi launches refuse prompts starting with -.
- Null characters: remove NUL from the prompt.
<!-- initial-prompt-rules:end -->

A refused prompt changes nothing. Launch permission does not make an agent ready for
prompts; see `opencove skill coordinate`.

## How agents learn about OpenCove

Claude Code, Codex, Pi, OpenCode and Gemini agents launched in OpenCove receive a short primer
that names their node and level and points to `opencove tree`, `opencove help` and
`opencove skill <guide>`; Kimi does not. The user turns
it off in Settings → Agent → Tell agents about OpenCove; Off applies to agents started afterwards.
The primer never includes canvas titles or other agents' text.

## Terminals that run on another Worker

A terminal on a remote Worker keeps its project, Space and node IDs, but the canvas lives on the
user's own Worker. `opencove whoami` shows `canvasReachable: false`; canvas and agent commands
exit 4 with `details.reason: canvas_unreachable`, while files and Git on that machine still work.
Do not retry; tell the user the work needs a terminal on their own Worker.
