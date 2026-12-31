# OpenCove CLI

`opencove` operates the OpenCove canvas from a shell: projects, Spaces, notes, tasks,
terminals, websites, agents, settings and plugins. It talks to the Worker that owns the
canvas; it never edits the database itself.

- **Who it is for:** agents running in OpenCove terminals (the main reader), people who
  script their canvas, and OpenCove developers.
- **Where it comes from:** every OpenCove terminal has `opencove` on its `PATH`, already
  connected to its Worker and bound to its node. Outside OpenCove, see [Installation](INSTALLATION.md).
- **Grammar:** `opencove <noun> <verb> [target] [options]`. Output is JSON on stdout
  (except `tree`, `agent read` and `session final`, which print text unless `-o json`);
  errors are JSON on stderr and say what to run next.
- **Agents:** `opencove skill` prints a task-shaped guide bundled with this CLI version.
- **Canvas owners:** [Agent access](AGENT_ACCESS.md) explains what agents may do and how to limit it.

## Quick start

```sh
opencove whoami                 # who you are, your node and your access level
opencove tree                   # the whole project: Spaces, nodes, states; names other projects
opencove context                # your Space and its neighbours
opencove search "login flow"    # find nodes by remembered words
opencove node create note --near @self --title "Progress" --text "Review started"
opencove note append --node Progress --text "Tests pass"
opencove terminal run "pnpm test" --near @self --title Tests --wait --timeout 10m
opencove help                   # the command map; opencove help <command> for one command
```

## I want to…

Every row is a single command. Names such as `Progress`, `Review` and `Reviewer` stand
for titles on your canvas; IDs such as `node-123` for real IDs.

| I want to… | Command |
| --- | --- |
| See everything on the canvas | `opencove tree` |
| See where I am and who I am | `opencove context`, `opencove whoami` |
| Find a node by words I remember | `opencove search "login flow"` |
| List one kind of thing | `opencove note list`, `opencove task list`, `opencove terminal list`, `opencove website list`, `opencove agent list` |
| List nodes in the whole project | `opencove node list --project @self` |
| Read a note or task | `opencove note get Progress`, `opencove task get Docs` |
| Add a note | `opencove node create note --near @self --title "Progress" --text "Started"` |
| Add a task | `opencove node create task --near @self --title "Docs" --requirement "Update the CLI docs"` |
| Edit a note or task | `opencove note update Progress --text "Done"`, `opencove task update Docs --priority high` |
| Add a line to a note | `opencove note append --node Progress --text "Tests pass"` |
| Mark a task done | `opencove task done Docs` |
| Turn a note into a task | `opencove node convert Progress` |
| Copy a note, task or website into another Space | `opencove node copy Progress --to Review` |
| Rename, recolour or resize a node | `opencove node update Progress --title "Status" --color blue --width 320` |
| Move a node into another Space | `opencove node move --node Progress --to Review` |
| Move a node to a position | `opencove node update Progress --x 400 --y 200` |
| Group nodes into a new Space | `opencove space create --name "Ideas" --move Flow --move Beta` |
| Rename, move or grow a Space | `opencove space update --space Ideas --name "Later"`, `opencove space move --space Ideas --by 200,0`, `opencove space update --space Ideas --grow 200` |
| Tidy the canvas | `opencove canvas arrange` |
| Show a node or Space in the window | `opencove canvas focus Progress` (a node or Space by name), `opencove canvas focus space --space Review` |
| Open a file or folder window | `opencove node create document README.md`, `opencove node create folder src` |
| Delete nodes | `opencove node delete --node Progress --dry-run`, then without `--dry-run` |
| Delete every exited terminal here | `opencove node delete --kind terminal --state exited --all --dry-run` |
| Archive a Space | `opencove space archive --space Ideas --dry-run` |
| See archived Spaces | `opencove space list --archived` |
| Rename or remove a project | `opencove project rename --project @self --name "Docs"`, `opencove project remove --project Docs --dry-run` |
| Run a command in a visible terminal | `opencove terminal run "pnpm test" --near @self --title Tests --wait` |
| Read or wait for a terminal | `opencove terminal read Tests`, `opencove terminal wait --node Tests --until exit` |
| Type into a terminal | `opencove terminal send --node Tests --text "q"` |
| Stop a terminal | `opencove terminal stop --node Tests` |
| Open a web page on the canvas | `opencove node create website --near @self --url https://example.com --title Docs` |
| Navigate a web page | `opencove website navigate --node Docs https://example.com/next`, `opencove website reload --node Docs` |
| Start an agent and get its reply | `opencove node create agent --near @self --title Reviewer --prompt "Review the tests in src/app" --wait --read` |
| Start an agent on a task | `opencove task run --task Docs --wait --read` |
| Ask an agent something | `opencove agent prompt --node Reviewer --text "Check the docs too" --wait --read` |
| Wait for or read an agent | `opencove agent wait --node Reviewer`, `opencove agent read --node Reviewer` |
| Restart or close an agent | `opencove agent restart Reviewer`, `opencove agent stop Reviewer` |
| Claim and release a task | `opencove task claim --task Docs`, `opencove task release --task Docs --status ai_done` |
| See what agents did or were refused | `opencove activity list` |
| Find or change a setting | `opencove settings list theme`, `opencove settings set <key> <value> --dry-run` |
| Use a plugin | `opencove plugin list`, `opencove plugin run <id> <command>` |
| Work in a Git worktree | `opencove worktree create --space Review --name fix/login` |
| See a Space's branch and changes | `opencove space get --space Review --git` |
| Watch canvas events | `opencove events --type agent.turn_completed --count 1` |

Adding a project, remote Workers and mounts, enabling plugins and the sensitive settings need
the Operator agent control level. [Agent access](AGENT_ACCESS.md#what-only-the-operator-level-adds)
lists each one and where a person does it. Managing the Worker itself (its configuration,
shutdown and Browser Access) also needs **Agents manage the Worker**, on by default
([Managing the Worker](AGENT_ACCESS.md#managing-the-worker)).

## Conventions

### Targets and `@self`

`--node`, `--space` and `--project` take `@self` (your node, Space or project),
`@parent` (the node that created yours), a full ID, an exact case-sensitive title, or a
unique ID prefix of 6+ characters. A command with one target also takes it as a bare
word: `opencove node get Progress`, `opencove agent stop Reviewer`; this holds for the
read verbs and for `agent stop`, `terminal stop`, `events` and `activity list`. A second
bare word is the content where the command requires exactly one:
`opencove agent prompt Reviewer "Check the diff"`, `opencove note append Progress "Done"`,
`opencove website navigate Docs https://example.com/`. Elsewhere a second word is never
guessed: the usage error's `next` holds your command with the word under each option it
fits (`note update Progress "…"` offers `--text` and `--title`). Order does not matter
(`note append --node Progress "Done"` runs too); more bare words than the command reads are
never dropped: the refusal's `next` keeps every word, the text joined and quoted, or names the
word it leaves out. On
`task`, `note`, `website`, `terminal` and `agent`, `--<noun>` and `--node` are the same
option (`task get --task Docs` is `task get --node Docs`); giving both with different
values is a usage error (exit 2). Values with spaces need quotes. Several matches exit 6
with `candidates`; a miss returns near matches and `next`. Details:
`opencove help selectors`, [Lineage](LINEAGE.md) for `@parent` and `--spawned-by`.

### Scope

`tree` and `search` cover the whole project. Every list and every filter covers your
current Space unless you pass `--project`, `--space` or `--root-canvas`. Results carry
`scope`; when matches exist outside it they also carry `elsewhere: n` and a `next`
command for the whole project. Outside every Space a list covers your project, and a filter
that writes (`node delete`, `node move`, `node update`, `agent stop`, `terminal stop` with
`--all`) covers the root canvas only: name the whole project with `--project`. `tree` lists
nodes outside every Space under `(not in a Space)`.
Outside OpenCove, `tree` and `search` with several projects and no `--project` exit 6
(`cli.ambiguous`): `candidates` lists the projects and `next` repeats your command with
`--project` for each.

### Several nodes at once

`node update`, `node move`, `node delete`, `agent stop` and `terminal stop` accept
repeated `--node`, or a filter (`--kind`, `--state`, `--title`, `--spawned-by`) confirmed
with `--all`. A filter only narrows: the set stays in your current Space until you name
another with `--space` or the whole project with `--project`. With `--node`, `--kind` is a
check, not a filter: `node delete`, `node move` and `node update` change nothing unless every
named node is of that kind, and the Worker checks it again when it writes. The filter form sends
what it selected with (the kinds, `--state`, `--title`, and the Space it looked in unless
`--project`): the Worker writes only the nodes that still match when it commits and reports the
others as failed rows, so a node moved, reopened or renamed after it was listed is kept. A set result is `{changed, failed, dryRun, results: [...]}` and exits 1 when
any row failed. `node move` and `agent stop` take at most 50 targets. A set update shares
only `--color`, `--width`, `--height` and `--pinned`.

### Results and `changed`

stdout is the result itself: one JSON line, no envelope. Writes report `changed` (what
changed; `false` means it was already so), usually `revision`, and `warnings`. Each
leaf help ends with `Result: {…}` naming its top-level fields.

A write that replaces or removes content returns what it replaced or removed, in a dry run
too: `node update` (and `note|task|website update`, `task done`, each bulk row) returns
`previous` with only the fields it changed, as they were; `node delete` returns a removed
note, task, website, document or folder in `results[].node.data` (as `node get` shows it), and
every delete row has the node's `frame`, Space and `labelColor` (when set). There is no undo
command: apply those values again to go back (a node created again gets a new ID); `undo` and
`restore` answer with this rule and `opencove activity list`.

### Errors, `next` and exit codes

A command guessed from another tool that names exactly one command which only reads
(`opencove task show Progress`, `opencove ls`, `opencove find login`) runs as that command:
stderr first says `Ran "opencove task get" (there is no "task show").`, and stdout and the
exit code are the command's own. So does `canvas focus --node Progress` (the option names the
kind). Any other guess (a write such as `opencove rm Progress` or `opencove delete node
Progress`, several candidates, words that do not carry over) is not run: it exits 2, says
"Nothing was changed." and puts the real command, built from your words, in `next` (a delete
first as its `--dry-run` form). `api call` is never run from a guess.
A wrong value or a near option name is answered the same way, with the corrected command in
`next` and nothing run: `--status in_progress` → `"in_progress" is "doing"`; `--label red`,
`--label-color` or `--colour` → `use --color`; an output form written as a flag (`--text`,
`--plain`, `--raw`, `--table`) on a command that has that form → `use -o text` or
`use -o table` (a word after `--text` is content you are giving, so that line is answered as
any unknown option, never with the word read as a target; the name of an output form is never
read as an option spelt like it, so `--table` is not corrected to `--title`). Several mistakes in one line are answered
together, in one `next` that parses. When the corrected line would still be refused
(`node list --spaec` lacks a value), the answer is that refusal, its hint names the corrections
already made, and no failing command is printed (a file or stdin the line names is not read
for that check). A plural (`opencove tasks --status todo`) runs as its list
only when the list takes every option that was typed; otherwise the answer names the options
it left out of `next`. `space arrange|tidy|layout|organize` and
`node arrange` answer with `opencove canvas arrange --space <name> --dry-run`, then the real
command. `settings set|reset` refused for an agent (exit 4) has `next`
`opencove settings get <key>`.

stderr carries `{"error":{"code","message","hint"?,"next"?,"retryable","candidates"?,"details"?}}`.
`next` holds complete commands you can run as written; a refused write says "Nothing was
changed."; a refusal by access level names the place in the app where a person can do
it. `retryable: true` means the same command may succeed later unchanged; it is never
true after a write was sent unless the Worker itself says so. See [Output](OUTPUT.md).

| Exit | Meaning |
| --- | --- |
| 0 | Success |
| 1 | The operation failed or was refused |
| 2 | Invalid input; nothing was changed |
| 3 | No Worker answered |
| 4 | Not allowed for this caller |
| 5 | The Worker does not have the operation or option, in most cases because it is older than this CLI |
| 6 | A selector matched several targets |
| 10 | An agent is waiting for the user |
| 11 | The target exited during a wait |
| 124 | The wait or request timed out |
| 130 | Interrupted (Ctrl-C) |

`agent delivery` prints its evidence on stdout even with exit 1 (not sent, ambiguous
or unavailable); parse that result. `pty attach` is a stream: stdout is raw terminal
output, and the remote exit maps to 0 or 1.

### `--dry-run` and `--including-self`

A command takes `--dry-run` only where its help lists it: the result starts with `dryRun: true`,
`changed` says what the real run would change; nothing is written. stderr prints one
`Dry run: <what would happen>. Nothing was changed.` sentence, after any notice the real run would
print (as "would …"). Closing or deleting
your own node, or the Space or project that holds it, is refused (`including_self_required`)
unless you pass `--including-self`; so is `session kill` of your own session.
`opencove help dry-run` lists the commands. Every command a refusal of a preview suggests is itself
a preview or a read, whichever way the preview was spelled; `--dry-run false` and `--no-dry-run`
mean a real run. Any
other command refuses `--dry-run` (exit 2, `"opencove task claim" has no dry run. Nothing was sent.`) with
`next` `opencove help dry-run`.

### Output options

| Option | Effect |
| --- | --- |
| `--pretty` | Indent JSON |
| `--fields a,b.c` | Keep only these item fields; envelopes stay. On node lists a field only `node get` shows (`labelColor`, `text`) is read per listed node |
| `--limit <n>` | Keep n items per list; `0` means all |
| `--full` | Lift a default cap (`node list` and `agent list` show 50 rows) or show full rows; a note's text is `--fields text` or `note get` |
| `-o table` | Rows for people, where the leaf help lists it; columns are padded and cut by display width, so wide characters line up |
| `--json` | Same as `-o json` |
| `-q` | On any write: print only the new ID (creation commands) or path (`worktree create`), otherwise nothing on success; reads refuse it |

`agent read` and `session final` print message text by default; `-o json` gives the full
result. Long text takes a file form: `--text-file`, `--prompt-file`, `--content-file`,
`--params-file`; `-` reads stdin. Values may start with a dash (`--text "-v"`). Booleans
are `--flag` / `--no-flag`. There is never a confirmation prompt. Details:
`opencove help output`, `opencove help options`, [Output](OUTPUT.md).

### Timeouts

`--request-timeout` limits each request (default 20s; `30s`, `2m`, `1h` or milliseconds). Without it,
a read of file content (`api call filesystem.readFileBytes` and the like) may take longer: its 20s
count from the last data that arrived.
Commands that wait (`--wait`, `agent wait`, `terminal wait`, `agent delivery --wait`) have
their own `--timeout` wait budget and exit 124 when it runs out; the work continues, so
resume the wait instead of repeating the command. A bare number is milliseconds, and a wait
budget is at least 250 ms. `--timeout` on a command that does not
wait is the earlier spelling of `--request-timeout`. See `opencove help waiting`.

## Who may call what

Inside OpenCove every terminal has its own identity, and an agent's terminal acts at the
**Agent control level** the user chose: Operator (the default; everything a person can do in
the app) or Collaborator (its own project and the work it started). `opencove whoami` shows your level and
`opencove api ops --fields id,access` what you may call. The rules, the refusals and what
they do not protect against: [Agent access](AGENT_ACCESS.md).

## Commands by noun

**Seeing.** `tree` (whole project, `--depth`, `--full`), `context`, `whoami` (`--tree` for
your delegation tree), `search "<words>"` (ranked by matching words; `--kind`, `--space`).
See `opencove help tree`, [Connection and identity](CONNECTION.md).

**node.** `list`, `get`, `create note|task|website|agent|terminal|document|folder`,
`update`, `move`, `convert`, `delete`. Placement, layout guard, frames and selectors:
[Canvas node control](CANVAS_NODE_CONTROL.md); `opencove help placement`.

**note / task.** Typed views of nodes: `note list|get|update|append`,
`task list|get|update|done|claim|release|run`. [Task workflows](TASK_WORKFLOWS.md).

**space / project / canvas.** `space list|get|create|update|move|archive`
(`space get --git` adds the branch, changed files and pull request),
`project list|get|add|rename|remove`, `canvas arrange|focus node|focus space`.
[Spaces and projects](SPACE_PROJECT_CREATION.md).

**terminal.** `run`, `list`, `get`, `read`, `wait`, `send`, `stop`; `restart` runs the
command again in a new terminal that takes the old one's place. [Terminals](TERMINAL.md); `opencove skill terminal`.

**website.** `list`, `get`, `update`, `navigate`, `reload`, `back`, `forward`, `stop`.
[Websites](WEBSITE.md); `opencove skill web`.

**agent.** `list`, `get`, `prompt`, `delivery`, `wait`, `read`, `restart`, `stop`,
`history clear`; agents start with `node create agent` or `task run`. Summary below;
full contracts in [Agent replies and waiting](AGENT_READ_WAIT.md),
[Create an agent and wait](NODE_CREATE_AGENT_WAIT.md), [Prompt delivery](AGENT_PROMPT.md),
[Agent playbook](AGENT_PLAYBOOK.md).

**activity.** `activity list` (`--since`, `--node`, `--operation`, `--decision`): what
agents changed or were refused. Setting changes record the key, never the value. An
agent sees only its own project's entries.

**settings / plugin.** `settings list|get|set|reset`; `plugin list|details|install|run|open|…`.
[Settings](SETTINGS.md), [Plugins](PLUGINS.md); `opencove skill configure`.

**worktree.** `list`, `create`, `rename-branch`, `archive`: a Space's own Git worktree.
[Spaces and projects](SPACE_PROJECT_CREATION.md#git-worktrees-and-branches).

**fs / mount / endpoint.** File access through approved roots and mounts, remote Worker
endpoints. `fs read|write|stat|ls` take a path (`opencove fs ls src`; relative to the CLI's working
directory) or a `file://` URI; with `--mount` only the URI inside the mount is accepted. A path is
used exactly as written, spaces at either end included (`'draft.txt '` is not `draft.txt`); an
empty location is a usage error. [Installation](INSTALLATION.md), [Connection and identity](CONNECTION.md).

**events.** Resumable read-only NDJSON observations: consume `stream.ready`, save each
record's cursor, resume with `--cursor-file` or `--after`; `stream.gap` ends the stream.
[Events](EVENTS.md), [protocol](EVENT_STREAM_PROTOCOL.md).

**Local and advanced.** `api ops|schema|call`, `session`, `pty`, `worker`, `runtime`,
`ping`, `status`. `worker` and `runtime` act on the local machine.

### Agents in short

For a simple hand-off, `agent prompt --wait --read` (or `node create agent --prompt … --wait --read`)
sends the prompt, confirms delivery, waits for that exact turn and returns `outcome` and
`reply` in one result. To keep working meanwhile, split the same steps and keep the IDs:

```sh
opencove agent prompt --node Reviewer --text "Check the docs too"
opencove agent delivery delivery-123 --wait --timeout 2m
opencove agent wait --node node-123 --turn turn-123 --timeout 2m
opencove agent read --node node-123 --turn turn-123 -o json
```

Prompt, confirm delivery, wait `--turn <turnId>`, read the same turn, then check
`outcome`. Never resend after a timeout or an uncertain delivery: resume the wait or read
with the IDs you have. Snapshots carry `state` and `lastEndedTurn`; exact reads report
`persisted` and, when a reply is kept only in memory, `memoryOnlyReason`. `agent get`
works for agent windows and terminals with registered agent run state. `agent read`
takes up to 10 `--node` targets; `--turn` needs one target, and `--expect-turn` is
unsupported by `agent read` (it belongs to `agent prompt`). Waiting for the user exits 10:
ask the user to answer in OpenCove and inspect with `agent read --screen`, never answer
for them. More: `opencove skill coordinate`, `opencove skill wait`, `opencove skill read`.

## Help and introspection

- `opencove --help` shows the command map; `opencove help <noun>` lists a noun's verbs;
  `opencove <command> --help` (or `opencove help <command>`) shows usage, examples,
  options and `Result:`. Help never connects to a Worker.
- `opencove help <topic>` prints a short reference topic: `selectors`, `placement`,
  `output`, `waiting`, `errors`, `dry-run`, `options`.
- `opencove skill` prints the agent guide and `opencove skill <guide>` one of its nine
  guides: `canvas`, `coordinate`, `wait`, `read`, `access`, `events`, `terminal`, `web`,
  `configure` (bundled, offline; `-o json` gives `{version, content, topic}`). The root
  help lists them on its `Guides` line.
- `opencove api ops` lists every operation with `cliCommand`, `scope` and, inside OpenCove,
  the Worker's `access` (`allowed`, `denied` with a reason, or `constrained`) and
  `policyVersion`; offline or with an older Worker `access` is `unknown`. `api schema <id>`
  prints the input JSON Schema plus the same access and `rejectedFields`; a field in the
  schema does not grant permission to use it. `api call <id> --input-file request.json`
  uses the same validation and connection path; `--bytes base64` prints the
  [bytes of a file](OUTPUT.md#bytes-of-a-file) as base64.

```sh
opencove api ops --domains --fields domain,operations,commandOperations
opencove api ops --prefix node --fields id,cliCommand,scope,access --limit 10
```

For developers: build with `pnpm build:cli`; the entry point is `node out/cli/opencove.mjs`.
CLI tests run `pnpm build:cli` first, then `pnpm exec vitest run tests/unit/app/cli*.spec.ts`.
The test global setup rebuilds the CLI in a temporary directory and compares it byte for
byte with the working tree's build; a missing or stale build stops the run.

Help goldens are generated by Vitest; never edit `.snap` files by hand.

- CLI help goldens: `pnpm exec vitest run tests/unit/app/cliInputOutput.spec.ts tests/unit/app/cliOutputBehavior.spec.ts --update`.
- Agent creation help: `pnpm exec vitest run tests/unit/app/cliNodeHelp.spec.ts --update`.
- All help goldens, after `pnpm build:cli`: `pnpm exec vitest run tests/unit/app/cliCore.spec.ts tests/unit/app/cliHelpErrors.spec.ts tests/unit/app/cliSchemaValidation.spec.ts tests/unit/app/cliAgentQueries.spec.ts tests/unit/app/cliSkill.spec.ts tests/unit/app/cliEvents.spec.ts tests/unit/app/cliOutputBehavior.spec.ts tests/unit/app/cliCommandMapping.spec.ts tests/unit/app/cliOutputContracts.spec.ts tests/unit/app/cliNodeHelp.spec.ts --update`. Full help goldens of new commands come from `cliHelpErrors.spec.ts`.
- Error recovery goldens: `pnpm exec vitest run tests/unit/app/cliAgentPrompt.spec.ts tests/unit/app/cliAgentScreenAndState.spec.ts tests/unit/app/cliAgentHistoryClear.spec.ts --update`.
- Context and filesystem help: `pnpm exec vitest run tests/unit/app/cliContext.spec.ts tests/unit/app/cliOutputContracts.spec.ts tests/unit/app/cliCommandMapping.spec.ts --update`.
- Node wire schemas: `pnpm exec vitest run tests/contract/controlSurface/nodeSchemas.spec.ts --update`.

`tests/unit/app/cliDocExamples.spec.ts` parses every `opencove …` line in the fenced code
blocks of `docs/cli/*.md` and the bundled skill; a line with `<placeholders>`, `[optional]`
parts or `$variables` is treated as a synopsis and skipped.

## Compatibility

- The CLI works with Workers of its own minor version and the two before it, and refuses
  an older one before it does anything
  ([Versions that work together](CONNECTION.md#versions-that-work-together)).
- Within that range the versions may differ. When the Worker is older than the
  CLI and does not know an input field, the CLI refuses before sending anything: exit 5, for
  example "This Worker is older than this CLI and does not support the expectedTitles input of
  session.stopNode. Nothing was changed." The list of such fields is `GATED_INPUT_FIELDS` in
  `src/app/cli/core/wireFeatures.ts`. All options of 0.6.0 work with every supported Worker.
- A whole operation missing from an older Worker also exits 5; restart or update OpenCove
  and retry. A few operations are not for every Worker: `worker.config.get`, for example, exists
  only on the one that the desktop app starts. `api call` of it exits 5 on any other Worker too,
  and the message says which Worker offers it. Features negotiated through `system.capabilities`
  (for example near placement and agent creation from agent terminals) refuse with exit 5 before
  any write.
- Older Workers may omit newer result fields such as `blockedSummary` and `lineageQuota`.
  Against a Worker that does not keep a closed window's replies, `agent stop` adds a
  stderr notice that they may not stay readable; the exit code is unchanged.
- Error envelopes: read `error.candidates`; `details.candidates` remains for older callers
  and is deprecated. The envelope no longer repeats `details.retryable`; read the
  top-level `retryable`.
- `--timeout` on commands that do not wait is the earlier spelling of `--request-timeout`.
- `api ops --contract` has no use any more, because every operation has a schema. It is still
  accepted, prints one line on stderr and will be removed in a later version, together with the
  `contract` field and the `schema` column. An option that is retired like this is marked `retired`
  in its `OptionSpec`: no help page or correction names it.
- `api call filesystem.readFileBytes` (and `…InMount`) without `--bytes base64` prints one JSON key
  per byte, as before, and one line on stderr: a later version prints base64.
- Old command spellings have no aliases; `project list` no longer reports `activeProjectId`
  and `project get` no `active` (which project a window shows is per-window view state).
