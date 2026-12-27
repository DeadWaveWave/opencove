# Changelog

All notable changes to **OpenCove** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Documents: a markdown file (`.md`, `.markdown`, `.mdown`, `.mkd`) now opens as a rendered preview instead of its source. The Preview / Source button in the window header switches to the editor and back, a relative link in the preview opens that file on the canvas, and a terminal link to a line opens the source at that line. The preview loads no images and shows their alt text, so opening a document contacts no remote server. (#952)

### Fixed

- Canvas: Arrange puts the card of an Agent that waits for an approval or an answer first in its block, with failed runs, terminals that exited with an error and tasks ready for review, in the app and with `opencove canvas arrange`. It read the saved status, which never says waiting, so a waiting Agent ranked as running or after it. (#966)

## [0.7.0] - 2026-12-19

OpenCove 0.7.0 turns collapsed windows into cards that show what each window is doing, reworks Agent and role windows so they say where a session stands and what you can do next, adds the Antigravity CLI as an experimental agent, removes Gemini CLI, and fixes the macOS Apple Silicon download.

### ✨ Highlights

- **Collapsed windows are cards**: every window collapses to the same card with its title, a line of context, and its state or a few facts, and only the cards of windows that are working, loading or waiting for you move. Arrange lays a Space's cards out as one block next to its windows.
- **Agent windows that say where they are**: a session without a title reads New session, the window marks whether a title came from the session or from you, a failed start says so with Retry and Copy error, and an ended session offers Continue session or a New session beside it.
- **Recent sessions by day**: the session list groups sessions into Today, Yesterday and Earlier, and switching to one in the same folder happens at once, with Undo.
- **Roles that are hard to misuse**: Run can no longer start two agents on a double click, a role you ran shows its runs and its open window, and a project without roles offers three starter roles.
- **Antigravity CLI, experimental**: `agy` is a new agent provider, and a typed `opencode` or `kimi` now runs at your Agent control level as other agents do.
- **macOS download fixed**: the Apple Silicon download is signed as a whole again, so macOS no longer says the app is damaged.

### Added

- Agents: the Antigravity CLI (`agy`) is a new, experimental agent provider. Its window shows when agy is working, waiting for you or idle, from the status agy reports in its own output, and is bound to its conversation, so Resume and restart reopen the same one. An `agy` typed into a canvas terminal is picked up the same way. On macOS and Linux agy also receives OpenCove's canvas guidance: OpenCove adds one hook named `opencove-canvas-guidance` to `~/.gemini/config/hooks.json`, which does nothing outside an agy started by OpenCove. Set `"enabled": false` on it to turn the guidance off; OpenCove will not turn it back on. A conversation started inside agy with `/new` does not move the window's binding. (#954)
- Canvas: collapsed windows are now cards instead of desktop icons. Every kind of window collapses to the same card, which shows its title, a line of context, and its state or a few facts; a document with unsaved changes says Unsaved. Only the cards of windows that are working, loading or waiting for you move, and they move in step. As you zoom out a card keeps its place and drops detail, down to a single dot. Click a card to open its window again; a card selected on its own offers Expand window, More actions and Close window. (#955)
- Agents: a session that ended shows a Session ended bar. Continue session picks the conversation up again when the agent can resume it, and New session opens a new window of the same agent beside the ended one, so its transcript stays readable. When there is nothing to resume, New session is the only action. (#964, #965)
- Roles: in a project without roles, the Run Role menu says in one line what a role is and offers three starter roles: Code reviewer, Test writer and Code explainer. One click saves the role and opens its window; Start from blank opens the creator. (#965)
- Roles: a role window shows how many times it ran and when ("Ran 3 times · …"); click it for the list of runs, where each run whose window is still open can be shown. While the last run's agent window is open, the window offers Show window and Run reads Run again. (#964)

### Changed

- Agents: the session list groups sessions into Today, Yesterday and Earlier and puts the current one first, marked Current. Each row shows the session's title and time, and its folder only when it differs. Choosing a session in the same folder switches at once and confirms it with Undo; only a session in another folder still asks first and names the folder. (#964)
- Agents: before a session has a title, its window says New session, with the model name faint beside it, instead of using the model name as its title. The window marks whether a title came from the session or from you, and clearing a title you set goes back to the session's automatic title. The sidebar names sessions the same way (a linked task's title still comes first), and a session that is not running shows Exited, Failed or Stopped instead of Standby. (#964, #965)
- Agents: when an agent cannot start, its window says "The agent could not start" above the error, offers Retry and Copy error, and folds a long error behind Show all. (#964, #965)
- Agents: an `opencode` or `kimi` typed into a canvas terminal is now recognized as an agent, as `claude`, `codex`, `pi` and `agy` are, so it runs at your Agent control level instead of at Collaborator. OpenCove runs the line exactly as you typed it and does not bind the terminal to their conversation. (#961)
- Canvas: Arrange lays out the collapsed cards of each Space, or of the canvas, as one block next to its windows, the cards that need a look first (an agent that failed to start, a terminal that exited with an error, a task ready for review), then running ones, then the rest, and done ones last. A Space holding only cards fits its cards, and each card keeps its window size for when you open it. This applies to Arrange in the app, to `opencove canvas arrange`, and to collapse-and-arrange in a Space header. (#956)
- Canvas: Arrange no longer lines many Spaces up in one long row; it chooses the layout that reads largest on screen. (#955)
- Roles: Delete in the role menu now asks in place, naming the role and how many windows use it, with Cancel first and Delete beside it, so a double click cannot delete a role. (#964)
- Roles: a role window whose role was deleted from the project is marked Deleted and cannot run; Recreate from these settings saves the window's own copy back as the role. (#964)
- Roles: the role creator marks every missing required field at once, on the field, and moves to the first one. (#964)
- Agents: an agent whose program cannot be found on the PATH it would start with is refused before it starts (`agent.launch_failed`, `details.reason: "executable_not_found"`), in the app and from the CLI; `node create agent` then creates no window. This is checked for agents started directly on macOS and Linux; Windows, WSL and shell-wrapped terminal profiles start as before. (#960)
- CLI: when an agent exits before its first turn, `node create agent --wait` quotes the end of its screen in the error and in `details.screenTail`, and `agent wait` on an exited agent says that waiting again will not help and points to `agent restart`. (#960)
- CLI: `project remove --dry-run` says which running sessions it would stop, and its session list marks each one as running or not. (#960)
- CLI: durations accept hours (`--timeout 1h`, `--until quiet:1h`), and `fs write --text` suggests `--content`. (#960)
- CLI: a canvas terminal that runs no agent is now told that it is an OpenCove terminal that stays at Collaborator when it runs a command such as `settings set` or `project add`, instead of being called an agent terminal. What it may do is unchanged. (#960)
- CLI: more refusals carry a `next` you can run: a `node create` without `--space` points to `space list`, a prompt to a stopped agent to `agent get`, and a path outside approved folders to `mount list` and `project list`. (#960)

### Removed

- Agents: Gemini CLI is no longer an agent provider. A saved Gemini agent window comes back as a plain terminal window in the same place, with the same size and title; it does not resume the Gemini session and may not keep its old output. Gemini settings you saved (default agent, order, executable, model) fall back to the defaults, and a `gemini` typed into a canvas terminal is not treated as an agent. (#963)

### Fixed

- macOS: the Apple Silicon download is signed as a whole again, so macOS no longer says the app is damaged. 0.6.0 and nightlies since 2 December shipped with only part of the app signed. The release build now checks the app's signature in every macOS download before publishing. (#953)
- Roles: double-clicking Run no longer starts two agents. Run is off and reads "Starting agent…" until its agent has started. (#964)
- Agents: a terminal in which you typed an agent is yours again once that agent exits. Before, it kept the agent's control level and `opencove terminal send` kept refusing to type into it. (#962)
- Canvas: when you open a project, cards that still sit on the grid of the old desktop icons and overlap at card size are laid out again once, in reading order, where they are; a Space grows to hold them. (#955)
- CLI: `opencove canvas arrange` no longer reports that a Space covers a collapsed window whose card it does not touch, and, when arranging a nested Space, no longer pushes windows aside for such an overlap. (#957)
- Worktrees: when a project's worktrees folder is inside its repository, creating a worktree, in the app or with `worktree create`, keeps that folder out of the repository's `git status` by adding it to the repository's own `.git/info/exclude`, never to a tracked `.gitignore`. (#960)
- CLI: `project add --path .` now takes a path relative to your working directory, and adding a folder that is already a project with `--name` says that the name was not changed and gives the `project rename` command. (#960)
- CLI: `node convert --dry-run` names what it converts ("would convert note into task …"), a `space move` overlap names the Space you moved, not the one it would run into, and `worktree create -q` help says it prints the new path. (#960)

## [0.6.0] - 2026-12-14

OpenCove 0.6.0 lets agents do from the `opencove` command line what you do in the app, adds Agent control levels that decide how far they may go, lets you add your own programs to Open in, moves to Electron 45, and fixes many terminal, sync and canvas issues.

### ✨ Highlights

- **Agents can run the canvas**: an agent started in OpenCove can do from the `opencove` command line what you do in the app. `opencove tree` shows the whole canvas, `opencove search` finds windows by the words you remember, and commands move, rename, copy and arrange windows, create and archive Spaces, and rename or remove projects; `--dry-run` says what would change first.
- **Agent control, in two levels**: Settings → Agent → Permissions → Agent control decides how far agents may go. Every install starts at **Operator**, where an agent can do everything you can do in the app, in any project, including changing settings, turning plugins on and adding projects. Choose **Collaborator** to keep agents to the canvas of their own project and to what they started.
- **Terminals an agent can use as you do**: `opencove terminal run "<command>" --wait` runs a command in a terminal you can see and returns its exit code and last lines, `--until` returns when a dev server is ready, and `terminal restart` runs the command again in its place.
- **Terminals that come back whole**: a terminal keeps its output across a restart even when it was started from the command line, comes back at a size that fits its window, and shows its notices over the terminal instead of cutting off its last lines.
- **Open in, with your own programs**: add any program to a Space's Open in menu in Settings → Open in; WezTerm is listed on Windows, macOS and Linux.
- **Electron 45**: OpenCove now runs on Electron 45 (Chromium 156, Node 24). macOS 13 (Ventura) or later is required.

### Added

- CLI: an agent running in OpenCove can now do from the command line what you do in the app. `opencove tree` shows the whole canvas in one call, `opencove search "<words>"` finds windows and Spaces by the words you remember, and `task`, `note`, `website`, `terminal` and `agent` each have `list` and `get`; tasks, notes and websites also have `update`, and `task done` marks a task done. (#941)
- CLI: arrange the canvas. `node move --to <space>` moves a window into another Space, `node update` renames, recolors and resizes a window (image, role and plugin windows excepted), `node copy` copies a note, task, website, document or folder window, `node convert` turns a note into a task, `canvas arrange` tidies with the app's own arrangement and says what it moved, `space create --move` groups windows into a new Space, `space create --in` creates a Space inside another, and `space update`, `space move`, `space archive`, `project rename` and `project remove` cover Spaces and projects. Commands that delete, stop, archive or rearrange take `--dry-run`, which says in one sentence what would change and changes nothing. (#941)
- CLI: act on several windows at once. `node delete`, `node update`, `node move`, `agent stop` and `terminal stop` take several targets, or a filter confirmed with `--all`: `--state` and `--spawned-by` on all of them, `--title` on all but `node update` (where it sets the title), and `--kind` on the `node` commands. A filtered `node delete`, `node move`, `node update` or `agent stop` changes only the windows that still match the filter when the change is applied: one that someone moved to another Space, renamed, converted or put in another state after it was listed is kept and reported. (#941)
- CLI: terminals. `terminal run "<command>" --wait` runs a command in a terminal you can see and returns its exit code and last lines; `--until "output:<regex>"` returns when a matching line appears, for example a dev server that is ready, and `--until quiet:5s` returns when the output has stopped. `terminal restart` runs a terminal's command again in its place; `terminal list`, `get`, `read`, `wait`, `send` and `stop` cover the rest. (#941)
- CLI: `node create document <file>` and `node create folder <directory>` show a file or a folder as a window, as dropping it on the canvas does. (#941)
- CLI: agents and tasks. `task run` starts an agent on a task with the task's requirement as its prompt, `agent restart` restarts an agent as Reload session does, and `agent wait` with no condition now waits until the agent is idle, with no turn in progress. (#941)
- CLI: `website navigate`, `reload`, `back`, `forward` and `stop` drive a website window's live page. (#941)
- CLI: Git. `space get --git` shows a Space's branch, changed files and pull request, `worktree create --base <ref> --name <branch>` starts a worktree on a new branch off a start point you choose, and `worktree rename-branch` renames a Space's branch as the Space header does. (#941)
- CLI: `settings list`, `get`, `set` and `reset` read and change settings, `plugin install`, `get`, `commands`, `logs` and `prefs` install and inspect plugins, and `activity list` shows what agents changed or were refused. (#941)
- CLI: the window a command acts on can be written as a bare word, by title or ID: `opencove node get Progress`, `opencove agent prompt Helper "Review the changes"`, `opencove note append Progress "Step 2 done"`. Words without quotes are never guessed: the answer is the same command with the text quoted. (#941)
- CLI: output for scripts. `--fields` also selects a window's content by name (`--fields text`, `--fields url`, `--fields status`), `-o text` prints a command's text alone for a pipe (`opencove terminal read Server -o text | grep ERROR`), and `-q` prints only the new ID of what a command created. (#941)
- Settings: Agent control (Settings → Agent → Permissions) decides how much agents may do through the CLI. With Collaborator an agent works on the canvas of its own project, and ends, restarts or writes to only what it or the agents it started created; Operator lets an agent do everything you can do in the app, in any project. Every install starts at Operator until you choose a level. (#941)
- Agents: Claude Code agents start with the CLI's read-only queries, file reads (`opencove fs ls`, `fs read`, `fs stat`) and non-destructive canvas edits pre-allowed, so they do not ask permission for them. (#941)
- Agents: an Operator-level agent can now manage the Worker itself (its configuration, shutdown, Browser Access and web session tickets) through `opencove api call`. **Settings → Agent → Permissions → Agents manage the Worker** turns this off; an agent can turn it off but only a person turns it on. The token saved for a remote Worker is never shown to an agent. (#941)
- Agents: Claude Code, Codex, Pi and OpenCode agents started in OpenCove are told at session start that the `opencove` command exists and how to begin. (#941)
- Open in: WezTerm on Windows, macOS and Linux. It now shows in a Space's Open in menu whenever it is installed, and opens a new WezTerm window in that folder; on Linux it is no longer hidden behind the other terminals. All terminal apps (Terminal, iTerm, Warp, Ghostty, WezTerm) are now listed together right after the file manager. (#886, #249)
- Open in: add your own programs to a Space's Open in menu in Settings > Open in. Each target is a program with arguments such as `{path}`, kept on this computer only. (#890)

### Changed

- CLI: an error now carries `next`, a list of complete commands you can run as written. A guessed command (`node rm`, `space delete`, `agent reload`, `get node …`, `list tasks`, `restart Helper`) is answered with the real command built from what you typed, and a wrong option, value or field name with your own command, corrected. Every command's help has the same layout, and `opencove help <topic>` explains the shared rules. (#941)
- CLI: inside OpenCove, lists and filters now cover your current Space unless you pass `--project`, `--space` or `--root-canvas`; each result names its scope and counts the matches elsewhere. From a terminal or agent outside every Space, a filter that changes windows covers the root canvas only, never the whole project. `task list`, `note list`, `website list` and `terminal list` print compact rows, and `--full` prints everything. `project list` no longer reports `activeProjectId`. (#941)
- CLI: a command can no longer leave the canvas in a state the app cannot produce. A new window is placed where it covers nothing, and its Space grows and pushes its neighbours aside as it does in the app; the result lists what was pushed (`pushed`) and one notice says so. Coordinates inside another Space or outside the destination, and a Space frame drawn over a window that is not its member, are refused; overlapping sibling Spaces need `--allow-overlap`. (#941)
- CLI: a command that would close, stop or archive the window, Space or project it runs in is refused unless you pass `--including-self`. (#941)
- CLI: a change whose answer never came back (a timeout, a dropped connection, Ctrl-C after it was sent) says so instead of reading as a failure: the error carries `details.outcome: "unknown"` and tells you to read the current state before sending it again. (#941)
- CLI: `fs read`, `fs write`, `fs stat` and `fs ls` take a path, relative to your working directory, as well as a `file://` URI. The path is used exactly as written, spaces at either end included, and an empty one is refused. (#941)
- CLI: a newer CLI now refuses, with the upgrade step, to send an older Worker an option that Worker does not know, instead of the option being ignored. (#941)
- CLI: `node create agent --provider gemini` is now refused with the providers you can choose. OpenCove no longer starts Gemini agents, and the command used to start your default agent in its place. (#941)
- CLI: a refused preview only suggests previews and reads, however `--dry-run` was written (`--dry-run true`, `--dry-run=true`); `--dry-run false` and `--no-dry-run` mean a real run. When a filtered `node delete`, `node move` or `node update` finds nothing in your Space but matches exist elsewhere in the project, the suggested whole-project command is always a preview. A suggested command never acts somewhere else, or on another kind of window, than you named: when the window you named is found in another Space or project, or only a similar title exists, the answer shows it first (`node get`) and then offers your command on it as a preview, also when you wrote `--dry-run false`. A value that looks like an option (a note titled `--dry-run`) is written joined to its option in `next` (`--title=--dry-run`). (#941)
- CLI: every suggested `next` command is checked the way a run of it is checked before it connects, in the caller's environment; one the CLI itself would refuse is not offered. When none is left, `next` is the help of that command and the hint says what the line would be refused for (a corrected line that still lacks its target; outside OpenCove, a create or filtered write that names no Space or project). (#941)
- CLI: `node move` refuses a named `--node` combined with `--state`, `--all`, `--title` or `--spawned-by`. `--node <x> --kind <kind>` on `node delete`, `node move` and `node update` changes nothing unless every named node is of that kind, and the Worker checks the kind again at the moment it writes, so `note rm Report`, `note rename Report Final` and `note move Report --to Review` never act on a task named Report. `node copy` takes `--kind` the same way, and a kind written in the plural or after the verb (`notes rm Report`, `terminals close --all`, `delete notes Report`) is answered with the same commands as the singular. (#941)
- CLI: `node create agent --prompts-file … --wait` with a provider that cannot wait now gives each entry its own command to run, without the wait. (#941)
- CLI: changing the status of a task an agent still holds (`task done`, `task update --status`, `node update --status`) says so and names `task release` to end the link. (#941)
- Settings: `defaultProvider` accepts only providers that can be selected (Claude Code, Codex, OpenCode, Pi, Kimi); any other value is refused and nothing changes. (#941)
- Agents: turning off **Agents manage the Worker**, or lowering Agent control to Collaborator, now ends the Web sessions that were opened from a ticket an agent issued, and no new one can be claimed while it is off. Web sessions you opened are not affected. (#941)
- CLI: `node create agent --wait` with a provider OpenCove cannot wait for (any but Claude Code and Codex) is now refused before the agent starts, instead of starting it and then failing. (#941)
- CLI: a wait budget (`--timeout` of `agent wait`, `events`, `terminal wait` and of a command with `--wait` or `--until`) is at least 250 ms everywhere; `agent delivery --wait` accepted less before. A bare number is milliseconds: `--timeout 120` is refused with the same command using `120s`, and a wait that runs out says how long it waited. (#941)
- CLI: titles, note text, terminal output and agent replies can no longer drive your terminal. Control characters in them are shown as escapes such as `\u001b` in tables, `tree`, messages and text output; JSON stays valid JSON, and a pipe still gets the raw text. (#941)
- CLI and control surface: a canvas position beyond ±10,000,000 or a size beyond 1,000,000 is now refused instead of stored, and so is a note with a width or height of zero or less. (#941)
- Plugins: an agent at the Operator level can install, turn on, update, reload, roll back and remove plugins and run their commands; a plugin it installs is on at once, and installing from Git may run the repository's build script. At Collaborator an agent can only list and read plugins. (#941)
- Desktop: OpenCove now runs on Electron 45 (Chromium 156, Node 24) instead of Electron 41, which no longer gets security fixes. macOS 13 (Ventura) or later is now required; on macOS 12 the app does not start. Installers are a few MB smaller. (#858, #864)
- Notifications: when the system refuses an agent notification, OpenCove now shows its in-app notification card instead, once per waiting agent, even if the in-app banner is turned off. Builds that are not code-signed get no macOS system notifications under Electron 45, so on those builds agent alerts come as in-app cards. (#864)
- Canvas: in far view a Space's name is now only a way in. Click it, or press Enter, to fly to the Space; it no longer shows the files and … buttons when you point at it, and you rename a Space up close. Names no longer run past their Space or cover other Spaces: a long name is cut to its Space's width and shows in full while you point at it, and when Spaces sit close together a name moves onto its own Space's edge instead of over the one above. (#869)

### Fixed

- Worktrees: creating or archiving a worktree from the command line no longer fails with "The workspace state could not be saved" when something else changes the canvas during the Git step. (#941)
- CLI: `terminal restart` starts the command once: when several restarts of the same terminal run at the same moment, one starts it and the others exit 1 with `terminal.restart_superseded`; when the answer to starting it is lost on the way back, the restart asks again as the same restart and continues with the terminal it already started. If no answer comes at all, it says that it does not know whether the terminal was started and points at `terminal list`, never at running the command again. (#941)
- CLI: `node copy` keeps the label color of the source and shows it in its result; a copied website window stays pinned and keeps its session mode and profile. (#941)
- CLI: `terminal restart` says which directory the new terminal runs in. A terminal that was moved into a Space of another directory restarts there, and the preview and the result name both directories. (#941)
- CLI: `node move … --near <window>` looks the reference up in the destination, not in the Space the windows are moved out of; `node move --space <name>` without a destination suggests the same move with `--to` as a preview and keeps `--project`. (#941)
- Terminal: a terminal created from the command line (`opencove node create`) or by anything other than a window now keeps its output across a restart, even if no window ever saved it, and a terminal whose command finished before the first save keeps its last screen. Windows and Web tabs no longer upload a running terminal's whole history every couple of seconds; the Worker saves it once. (#919)
- After a restart, a restored terminal no longer shows "Terminal size could not be confirmed" when its first resize happened before it finished connecting. (#900)
- Security: a project folder now becomes approved for terminals and file access only when it is approved on purpose, by you (the folder picker, Approve folder or Add Project) or by an agent at the Operator level (`opencove project add`), no longer because it appears in saved workspace data or because the app repaired a project's mount. Projects you already had are approved once when you upgrade. On Windows, an approved folder no longer also approves a sibling folder that differs only in letter case. (#889, #901)
- Sync: an open window or Web tab no longer stops showing other windows' changes after one of its own saves fails. A failed save now keeps your unsaved change, keeps pulling what other windows did, and tries again with a growing pause; a save that lost a race to another window is retried quietly and only reported if it keeps losing. Two windows opened together no longer fight over the terminal display baseline: the first one saved is kept. (#911)
- Starting a terminal or agent in a Space bound to a remote Worker no longer clears the binding or runs on this computer when the Space's folder is outside the Worker's mounted folder; it shows why instead. (#892, #894)
- On Windows, a Space whose folder differs from its project folder only in letter case can be opened and launched again. (#903)
- Terminal: when a window's size could not be confirmed, the "Retry sizing" notice now floats over the top of the terminal instead of pushing it down, so the bottom lines of a restored program such as Claude Code are no longer cut off. (#712)
- Terminal: the notices a window shows when it could not start or recover (the error, the reconnect and folder-approval messages) now float over the top of the terminal instead of pushing it down, so the last lines of a running program are no longer cut off. A tall set of notices scrolls instead of filling the window. (#899)
- Canvas: clicking a Space in the sidebar now moves the camera once instead of twice, and a plugin window that opens late no longer pulls you back to the project you left. (#891)
- Terminal: terminals running on a Worker with another operating system now wrap long lines as they do on that machine, in the terminal itself and in what OpenCove restores after a reconnect. (#893)
- Terminal: terminals no longer leave stale characters behind redrawn text, most visible on Windows with full-screen programs such as Claude Code, and emoji now take two columns in the terminal as they do in VS Code and Windows Terminal. (#885, #765)
- Terminal: a web link in Claude Code output that is followed by Chinese punctuation and more text no longer turns the whole sentence into the link. (#865)
- Canvas: the animated background now stops while OpenCove is not the focused window, so OpenCove uses far less CPU and GPU when you work in other apps, and the other apps stay smooth. It picks up again where it was when you come back. (#882)
- Linux: the OpenCove window now identifies itself as `OpenCove`, matching its launcher entry, instead of `opencove`. On Wayland desktops, which match these names exactly, the dock or taskbar can now link the window to the OpenCove icon. (#876)
- Agents: restored Claude Code and Codex windows no longer stay on Working after OpenCove restarts when the conversation was compacted or cut off mid-turn. (#872)
- Windows: `opencove` now also works in Git Bash after Settings → Install CLI; if you installed the CLI before this version, run Install CLI once more to add the Git Bash launcher. In WSL, the Windows launcher now says it does not run there instead of failing. (#839, #850)
- Terminal: the mouse wheel now scrolls full-screen terminal programs such as Codex on Windows, and in wide terminals on every platform; mouse input that has to arrive as raw bytes is no longer re-encoded on its way to the program. (#795, #847)
- Agents: when the Claude Code hook install fails, an agent's status now goes back to Standby after each turn instead of staying on Working. (#795, #847)
- CLI: `opencove worker stop` now asks the Worker to shut down, so it saves its state and cleans up on Windows too instead of being cut off; a signal is only the fallback. Two `opencove worker start` calls in quick succession no longer fail: the second waits up to 3 seconds for the first to come up and uses it. (#788, #844)
- Terminal: terminals no longer stay blank when their project folder arrives from a sync or a restore instead of from adding a project. They start without a reload; a folder that is still not approved now shows Approve folder and Retry on the window. (#884, #427)
- Canvas: the Files window of a Space whose folder is outside its project's mounted folder (a worktree beside the project, or a Space that arrived from a sync) now lists the folder instead of failing with "The request was invalid."; a folder that is not approved yet shows Approve folder, and a retry is offered only where it can help. (#895)
- Terminal: a restored terminal no longer starts at a small 80 × 24 grid inside a larger window when it was never resized; it starts at a size that fits its window. (#905)

## [0.5.3] - 2026-12-01

OpenCove 0.5.3 opens terminal file links that used to fail, keeps the CLI and Desktop on their own profile, fixes Install CLI on Windows, and fixes many canvas, agent and terminal issues.

### Added

- Canvas: right-click a folder window and choose Create Space from This Directory to create a top-level Space bound to that folder and its project mount; when the folder is outside every project mount, OpenCove warns and creates nothing. (#757)

### Changed

- Performance: moving, resizing or renaming a window, and terminal or agent activity on the canvas, no longer redraw the sidebar, the header and the open panels; only the part that shows the change redraws. (#821, #840)
- CLI: outside OpenCove, the installed `opencove` command now acts only on the installed app's profile, and a source checkout only on the development profile. It no longer starts or connects to a Worker of the other profile; when only that one runs, the error says so. Pass `--user-data` to choose a profile. Inside OpenCove nothing changes. (#783, #833)
- Desktop: opening OpenCove a second time on the same profile now brings the open window to the front instead of starting a second copy. (#783, #833)
- CLI: `opencove worker stop` refuses to stop a Worker that belongs to a managed (SSH) deployment unless you pass `--force`. (#783, #833)
- Settings: when the app uses a Worker started from the CLI with a different OpenCove version, Settings → Worker says so, with the step to restart it from its terminal. (#833)
- CLI: `opencove agent stop` now closes the agent's window, as Close in the app does, instead of only ending its process, and it refuses terminal windows (use `opencove node delete` for those). A closed agent window's replies stay readable with `opencove agent read --node <full id>`, each for 30 days after it was recorded, also after its Space is archived or its project removed. (#786, #804)

### Fixed

- Windows: Settings → Install CLI now adds the command's folder to your user PATH, keeping the entries already there as they are, and the installed `opencove` command finds the app wherever it is installed, including paths with spaces, `(x86)`, `&` or non-English letters such as a Chinese user name. Before, the PATH step always failed with "Something went wrong", and the command reported "CLI entry not found". (#766, #841)
- Canvas: a terminal running an agent (for example after typing `claude` in it) now takes the agent colour inside the window, not only in its header, and Arrange sizes and orders it as an agent; it goes back to the terminal colour and size after the agent exits. The agent window's Reload session button now shows the reload icon instead of an undo arrow. (#818)
- Canvas: when someone else (another client, or an agent) moves a window while you drag a different one past it, the window is pushed away from where it is now, instead of jumping back toward where it was when your drag started. (#760, #831)
- Canvas: switching projects while the "worktree mismatch" warning of a window drop is open now closes the warning as a Cancel and puts the window back, instead of losing the drop. (#774, #831)
- Canvas: after a Space is re-mounted or its folder changes, its folder, file and task windows show the new mount or working directory right away, instead of the old one until something else redraws them. (#810, #822)
- Tasks: clearing a task's requirement now sticks when you click away, and tasks without a requirement keep their status, labels, and agent sessions after a reload. (#815)
- Notes: a note longer than its window scrolls with the mouse wheel and trackpad again; so do plugin windows whose content overflows. (#817)
- Agents: a Claude Code window's title now follows the session's own title: a `/rename` shows up right away, a generated title replaces the first prompt when it arrives, and a session that starts with a command such as `/model` is no longer titled `<local-command-caveat>…`. Resumed windows follow their session too; a window you renamed in OpenCove keeps your name. (#811)
- Website windows: after you switch projects, hide a website window with a label filter, or reload the window, its page no longer leaves an invisible area behind that blocks clicks on the canvas and on other windows. The page keeps running in the background, and a website window that was showing when you left shows its page again when you return, without a click. (#814)
- Worker: saving Worker settings while no Worker runs is guarded by the same lock the Worker holds, so a crashed OpenCove process can no longer leave a lock directory behind that blocks those saves, and a Worker no longer waits up to 5 seconds for it at start-up. Quit an older OpenCove before starting a newer one on the same profile. (#721, #802)
- Terminal: switching projects no longer types text such as `1016;2$y2027;0$y` into a terminal whose history contains a TUI's startup probes; a restored terminal now answers nothing in replayed output, and each replay that dropped replies is logged to `runtime-diagnostics.log`. (#455, #806)
- Terminal: on macOS, Chinese (IME) text typed after moving the cursor with Option/Cmd+← now arrives as typed, instead of repeating the end of the line. (#812)
- Space Archives: a record's menu now opens above the Archives window, so Delete can be clicked; a menu opened from any dialog now always appears above it. (#689, #801)
- Agents: when an agent's process ends, the Worker records it as exited or failed with its exit code and time, also when no OpenCove window is open; `opencove node list` and `node get` report `exitCode` and `endedAt`, so the CLI no longer shows a finished agent as running. (#786, #799)
- Agent: Claude Code windows no longer show a degraded badge after background task notifications, and show working only while conversation compaction is running; each transition to degraded is now logged with its reason. (#813)
- CLI: a terminal or agent running on a remote Worker now gets one clear answer, `canvas_unreachable` (exit 4), when it tries to read or change the Home canvas, instead of misleading "not found" or "not running" errors; `opencove whoami` says whether the canvas is reachable. Such a session can no longer attach to the hosting Worker's terminals or read its agents' run state. (#785, #797)
- Windows: quitting OpenCove asks the Worker it started to finish saving terminal state and release its locks before it exits, as on macOS and Linux, instead of ending it at once; the quit is forced only after the usual stop timeout. Each local Worker start attempt now logs how it ended and how long it took. (#787, #722, #796)
- Terminal: clicking a file path outside the Space's folder (another worktree, `/tmp`, `~/Downloads`) opens the file, instead of showing a link card with a disabled Open button. For a file outside your approved folders the card offers Open file… (⌘/Ctrl-click goes straight there), and a native dialog asks whether to open only that file or allow its folder. A terminal on a remote Worker never opens a file from this computer instead. (#820)
- Terminal: a file path or URL next to full-width punctuation such as `（`, `：` or `，` links only the path, not the Chinese text in front of it. (#828)
- Terminal: a file path that Claude Code or Codex breaks across two lines at the window's right edge opens as one link from either half. (#830)
- Projects: after adding a project by typing its path instead of choosing Browse, terminals on its canvas start right away instead of failing with "The selected path is outside approved workspaces" until a restart, and file, worktree and open-path actions accept it too. (#819)
- Projects: when reading saved approvals fails at start-up (for example while the Worker is still starting), the approved project folders are read again on next use, instead of being treated as unapproved until a restart. (#720, #755)
- Spaces: opening a file into a Space from its explorer or from a terminal link grows the Space and pushes neighbours around where the new window actually lands. (#725, #756)
- Tasks: the task status menu shows each status in full instead of cutting it to one letter; a select's menu is as wide as its longest option and stays inside the window. (#823)
- Documents: a pending jump to a line in a document that was closed or replaced in the meantime is dropped instead of lingering. (#809)

## [0.5.2] - 2026-11-21

OpenCove 0.5.2 restores the Claude Code shortcut on Windows for supported npm installations.

### Fixed

- Windows: restore in-app shortcut launches of Claude Code with supported official npm native-executable wrappers while still refusing unrecognized wrappers and preserving prompt arguments.

## [0.5.1] - 2026-11-20

OpenCove 0.5.1 makes it easier for agents to coordinate from the CLI and improves desktop, terminal and workspace recovery.

### Added

- Agents: `opencove node create agent --full-access true|false` (also `node.create` `data.agentFullAccess` and plugin `agents.launch`) sets Full Access for that one agent, even when another agent starts it, without changing Settings; relaunch, resume and recovery keep the choice. (#462, #612)
- Agents: `opencove node create agent --task <id>` (also `node.create` `data.taskNodeId` and plugin `agents.launch`) links the new agent to a task in the same Space and moves the task to doing, as Run from the task does. (#463)
- CLI: when OpenCove refuses to start another agent because the lineage quota is full, the refusal lists which nodes hold the slots and how to free one; `opencove whoami` and `context` show the quota. `opencove agent read` reads several agents at once and returns one result per agent. (#614)
- CLI: `opencove events` streams agent state changes and completed turns as NDJSON, filtered by Space, node, the agents you started or a whole lineage, so agents can wait for each other without polling. Each record carries a cursor; `--after` resumes where a stream stopped and reports a gap instead of silently skipping events. (#618)
- CLI: `whoami` and `context` show how many more agents you can start; a quota refusal includes ready-to-run recovery commands and when each occupant started; `opencove events --cursor-file <path>` resumes after an interruption without missing or repeating events, and `--until-each-turn` waits until every listed agent finishes a turn. (#633)
- CLI: `opencove node create … --near @self` (or any node selector) places the new note, terminal or agent next to that node, clustered around it inside its Space, without overlapping anything and preferring spots that do not push the Space into its neighbours. A size-only `--frame` can be combined with it. (#636)
- CLI: `opencove task claim` makes an agent the holder of a task atomically (when two agents claim at once, one wins and the other is told who holds it), `opencove task release` hands it back with a status such as AI done, and `opencove note append` adds to a note without overwriting it. An agent can claim or release for the agents it started. (#661)
- Agents: after you run `/clear` in a Claude Code agent window, other agents can send it a prompt with `opencove agent prompt` right away, instead of being refused until the new conversation has finished a turn. A window cleared more than 256 times in one run refuses prompts with `history_saturated` until it is restarted; the conversation itself is unaffected. (#676)
- CLI: `opencove whoami --tree` shows the agents and terminals in your agent tree, how many more you can start, what each one is doing and the command that stops it. `opencove node create agent --prompts-file <file|-> --wait --read` starts up to ten agents with one command, creating each exactly once, and returns every agent's exact reply or error in input order. (#661)

### Changed

- Windows: the whole title bar now shows the grab cursor, including over the title, so it reads as the place to move a window from. A click on the title still renames it, and the text cursor appears only while you type the new name. (#687)

### Fixed

- Desktop: messages that explain why an action failed now actually appear (for example, that Claude restarts are paused by the Worker, that the Worker needs an upgrade, or that a `/clear` save could not be confirmed); they used to fall back to a generic “this agent has changed” message. A launch whose response is lost is no longer started a second time, and Git plugin sources that embed credentials are refused before anything runs. (#613)
- Agents: an agent's initial task can no longer be misread by the provider's command line as a subcommand, option or flag (for example `update`, `plugins`, `--agent-teams`), including through PowerShell and WSL wrapping. Tasks that agents write for other agents must be a sentence; slash commands, exit words, `@file` references, Codex `$skill` mentions and similar controls are refused with a message that says what was detected and how to rephrase it. Refusing a task never marks it as running or stops the agent it was linked to. (#620)
- Documents: typing fast in a document window, for example right after a terminal file link opens it, no longer drops characters or moves the caret. (#621)
- Agents: after a restart, `opencove agent` and `opencove events` find a restored Claude Code agent right away, instead of only after the next change on the canvas. (#625)
- Terminals: when the GPU drops a terminal's WebGL renderer, the terminal switches to plain rendering in place and keeps its scrollback, scroll position and selection, instead of reloading its history. (#622)
- Sync: changes the Worker makes to an existing agent window, such as the task it is linked to, are no longer undone by the next save from an open window. (#661)
- Agents: Claude Code, Codex and Pi agents that run for more than three days keep their hooks working. Their launch files used to live in the system temp folder, which macOS clears of files older than three days, so a long-running agent started failing every hook with "Cannot find module … relay.mjs" and its window showed Hook degraded. (#737)
- Persistence: saving the workspace no longer fails with "Persistence I/O failed" when another part of OpenCove, such as a website window recording history, writes to the database at the same moment; the save now waits for that write to finish. (#741)
- Canvas: closing a window with the pixel theme no longer occasionally leaves the last burst of pixels on screen when a frame runs long. (#742)
- Agents: an agent can again start another agent with a task written in Chinese, Japanese or Korean without spaces; only a single ASCII word is refused as a possible provider command. (#637)
- CLI: `opencove node update --frame` now grows the node's Space (and the Spaces around it) when a move or resize would leave the node sticking out, instead of leaving the Space for you to fix. Help lists each window kind's minimum and maximum size, and terminal output escapes bidirectional text controls in titles and replies. (#661)
- Persistence: a whole-state write, from the control surface or Desktop's agent-state updates, is no longer undone by an older edit the window was still saving; settings such as the theme stay as written, and the window's own edits still land. (#634)
- Terminal: clicking a link that a program marked with an explicit destination (OSC 8) opens its link card even while other output is arriving, instead of sometimes doing nothing. (#635)
- Explorer: Clear filter works when clicked right after reopening a search with a query set. (#652)
- App: when a window's renderer crashes (for example after a GPU reset or an out-of-memory kill), OpenCove reloads the window and restores the workspace instead of closing; crash details are logged. (#653)
- Agents: a resumed agent that is idle after an app restart shows its earlier terminal output instead of an empty window. (#654)
- Agents: an unnamed agent created through the CLI now takes its session title even when its first prompt arrives late. (#657)
- macOS: clicking the Dock icon while the last window is still closing opens a new window once the old one is gone, instead of leaving OpenCove with no window. (#666)
- Windows: a terminal restored after a restart no longer shows "Terminal size could not be confirmed" when the terminal process or the console observer is slow to start, for example on a busy machine or while Defender scans it. (#667)
- Desktop: update Electron from 41.5.1 to 41.10.7, the last 41.x release. It brings every Chromium, V8, Skia and ANGLE security and stability fix that Electron backported in between. (#679)
- Windows: the local Worker no longer fails to start, leaving the app with "Storage is unavailable; changes will not be saved", when its configuration lease is busy or was left behind by a Worker that stopped while starting. A lease whose owner is gone is now taken over, where before it blocked every later start, also after a restart, until its folder was deleted. (#718)

## [0.5.0] - 2026-11-12

OpenCove 0.5.0 redraws the app in pixels around one generated theme, shows on the canvas what every Agent is doing, tells you once when an Agent needs you, and lets Agents hand work to each other through a rebuilt `opencove` CLI. The Worker now owns what is saved and which conversation each Claude window resumes.

### ✨ Highlights

- **Cove, drawn in pixels**: one theme generated with checked contrast in light and dark, pixel icons across the app, glass windows on solid reading plates, and a pixel wall drawn on the GPU behind the canvas.
- **A canvas that shows the work**: windows light the wall in their kind colour, working Agents patrol their frame, finished runs flash and send a shockwave, waiting Agents pulse and point from the canvas edge, and far view turns every window into a readable tile.
- **Agents that need you, once**: the top-bar Agent pill lists every Agent, a card grows out of it when one waits for you, and one router decides the card, the system notification and a pixel sound.
- **Agents that work together**: Agents and terminals on the canvas know where they are, and `opencove` lets them start Agents, hand them a prompt, wait for that turn and read its reply, within limits you keep.
- **Saved means saved**: every window and browser tab converges on what the Worker stored, and each Claude window resumes the conversation it was in, also after `/clear`.

### 🚀 Added

- Agents: agents and terminals started on the canvas know which node, Space and project they belong to and get `opencove` on their PATH with a session-lifetime token for permitted API operations; `opencove whoami`, `opencove context` and `@self`, `@parent`, name and ID-prefix selectors let an agent orient itself, and `spawnedBy` / `lineageDepth` show which agent started each node. (#528, #540, #597)
- Agents: hand work to another agent. `opencove agent prompt` pastes a prompt into a Claude Code or Codex window OpenCove launched, confirms that it arrived and never sends it twice; a prompt to a working agent steers its current turn, and nothing is sent while it waits on a dialog. `agent wait --turn` and `agent read --turn` follow that exact turn, also after a restart (the last 60 turns per agent are kept for 30 days; `opencove agent history clear` deletes them). `agent prompt --wait --read` does all of it in one command, and `node create agent --prompt … --wait --read` starts an agent and returns its first reply. (#544, #549, #550, #553, #554, #556, #563, #566, #570, #572, #589, #594, #598)
- CLI: `opencove` is rebuilt for AI agents and scripts: grouped help with examples, compact JSON with `--fields`, optional table output, `--limit`, `--<option>-file <path|->` for long values, actionable errors with suggestions, stable exit codes, and `opencove api ops|schema|call` for every Control Surface operation. `opencove skill` prints a usage guide matching the CLI version, with topics for the canvas, coordinating, waiting, reading and access. (#521, #524, #525, #529, #532, #538, #551, #590)
- CLI: arrange the canvas from a terminal: `node create <kind> --root-canvas` and `node list --root-canvas` work outside Spaces; `space create` (with `--in` and `--move`) and `space update` create, rename and resize Spaces without moving their members; `project add` adds a project; `node update agent|terminal --title` renames windows; and `agent stop` stops an agent without deleting its window. (#581, #584, #588, #595)
- Control Surface: create projects and Spaces, address agent and terminal sessions by canvas node, and read and subscribe to each agent's run state and completed turns, so a headless Worker can be set up and driven from the CLI. (#526, #527, #533)
- Agents: Claude Code and Codex agents that OpenCove launches learn at session start that they run in OpenCove, with a short guide to posting notes, marking tasks `ai_done` and asking before starting other agents. Turn it off in Settings → Agent → Tell agents about OpenCove. (#585)
- Notifications: when an Agent waits for you, OpenCove tells you once. A card grows out of the top-bar Agent pill, a system notification appears only while OpenCove is in the background, and a pixel sound plays; each channel has its own switch, and Agents that start waiting together share one alert. (#568, #571)
- Top bar and sidebar: the Agent pill lists every Agent across projects, waiting ones first, and a "Needs you" inbox at the top of the sidebar jumps to each. The pill, inbox, project tile badge, Agent row and Space card all count the same Agents. (#458, #460, #571, #573)
- Canvas: choose the background in Settings → Appearance: Pixel, a pixel wall with soft colour clouds and a sparse twinkle that stays calm behind windows and keeps its colours across zoom; Minimal, a quiet dot grid; or Off. The wall draws on the GPU and falls back to Canvas 2D without hardware graphics. (#485, #486, #489, #491, #492, #498, #507, #535)
- Canvas: windows show what they are doing on the wall. Each lights the cells around it in its kind colour, terminal output ripples outward, a working agent sends a sonar wave while two trains of pixels patrol its frame, a finished run flashes and sends a shockwave with sparks, a failure glitches red, and windows assemble and shatter in their kind colour. Reduced motion keeps still equivalents. (#490, #493, #496, #497, #534, #539, #541, #543)
- Canvas: an Agent waiting for you pulses on the wall and wears an amber halo; when it is out of view, a beacon at the canvas edge names it and flies there on click. (#494, #543)
- Canvas: below 25% zoom every window becomes a tile in its kind colour with its icon, title and status at one size on screen, while terminals and pages keep running; click a tile to fly there, drag it to move the window, or right-click it for the window menu. A zoom HUD and a Far / Near switch sit on the canvas, and Settings → Appearance → Far View turns far view off. (#481, #500, #509, #518, #552)
- Tasks: the task window is a pixel task card with a four-step progress control, a priority flag and tags, the requirement, a row of session avatars and a Run button. (#561)
- Command Center: ⌘P finds windows (with their Space) as well as Spaces, projects and commands, lists Agents waiting for you first, and enters Showcase mode, which hides the interface for recordings until you press Esc. (#475, #504)
- Settings: search finds every row on every page. (#470)
- Plugin themes: a theme can declare four inputs (light or dark, a base tint, an accent colour and contrast), and OpenCove generates the whole palette with the same checked contrast as Cove. (#477)

### 💅 Changed

- Appearance: Cove, whose colours are generated with checked contrast, replaces Standard and is the default, with Cove Dark for new installs. Ember, Pixel and Pixel Light retire into Cove: existing choices and plugin themes that extend them move to Cove dark or light. (#439, #564)
- Appearance: every icon is a pixel icon on one 12-cell grid, and Agent icons show their provider's mark in the AI kind colour. (#510, #519, #558)
- Windows: every window shares one header: a tile in its kind colour (agents purple, terminals green, tasks orange, notes and documents blue, websites and images pink), the title, status, and the same collapse and close buttons; the whole title bar drags the window. Content sits on a solid reading plate, faintly tinted by kind, that melts into the glass frame. Settings → Appearance → Window Kind Colours turns kind colours off, and plugin windows can choose a kind with `view.kind`. (#450, #451, #453, #478, #520, #546, #552, #561)
- Windows: choose Window Material (Glass or Solid) in Settings → Appearance. Solid makes windows, menus and panels opaque, and windows turn solid whenever the system reduces transparency. (#449, #480)
- Terminals: Settings → Terminal → Terminal Background chooses Auto (transparent on macOS, opaque on Windows and Linux), Transparent or Opaque, and changing it keeps the running shell. (#456)
- Website windows: the page title sits in the header, and back, forward, reload and the address bar move to the toolbar below it. (#452)
- Agent windows: status pills use larger text and keep colour for what needs attention: working uses the accent, waiting is yellow and failed is red. (#443)
- Shell: the top bar and sidebar float on the pixel wall as glass, and the settings page is a frosted sheet over it. A top-bar button hides the sidebar completely and moves into the traffic lights' place in macOS full screen. The command entry names the current project and Space. (#458, #501, #503, #511, #555)
- Sidebar: projects are colour tiles on the rail with a waiting count and working dots; Focus, Normal and All are one segmented control; the project name shows its branch; and each Space is a card with a live pixel map of its windows, its worktree branch and its working and waiting counts. (#459, #466, #484, #502, #512, #546)
- Control Center: a pixel window with the appearance (light, dark or follow system) and switches for the minimap, in-app notifications, system notifications and sound. (#457, #564)
- Controls: themed tooltips that also open on keyboard focus, shared switches, checkboxes, chips, segmented controls and labelled text fields, settings rows whose labels name their control, and right-click menus that show shortcuts. (#442, #444, #445, #446, #448, #471, #483)
- Settings: new installs start with Agent Full Access off, so agents stay in their sandbox and ask before running commands or changing files; existing choices are kept. (#461)
- Canvas: decorative effects run at an even 30 frames a second while OpenCove is focused and slow to 10 in the background. (#485)
- Agents: agents in OpenCove terminals can run at most 6 agents or terminals per tree of agents they started, no deeper than a grandchild of an agent you started, and the refusal says how to free a slot. Agents and terminals you start yourself, task runs and restarts are never limited. (#600)
- Agents: OpenCove says why an agent is waiting (an approval, a question with its options, or a plan to review) in the CLI, sidebar, Agent pill, collapsed windows and edge beacons; `opencove agent wait` stops with exit 10 when an agent waits for the user and 11 when it exits. (#582, #587)
- Claude agents: the Worker owns which conversation each Claude window resumes, and every launch, relaunch and restart goes through one owner, so a stale window or a late save can no longer roll it back and restarting after `/clear` resumes the new conversation. Existing windows are adopted on their next cold start; `OPENCOVE_MANAGED_CLAUDE_BINDINGS=0` pauses adoption in an emergency without dropping protection. (#596, #599, #603, #604)
- Sync and persistence: every window and browser tab converges on what the Worker actually saved and catches up after reconnecting or a Worker restart. Changes made by the CLI, agents, plugins, the Web UI or the Worker reach every window and are no longer reverted; quitting waits briefly for your last edits; importing a workspace can no longer be undone by a pending autosave. Older Workers keep working, and features that need a newer one say so. (#530, #601, #602)
- CLI: errors say whether retrying can help and list ambiguity candidates; long lists show 50 rows with `truncated` / `total`; create commands accept `-q`; and the CLI ships as one built file inside the app, while launchers from earlier versions keep working. (#522, #592)

### 🐛 Fixed

- Agents: agent terminals can no longer use the OpenCove API to make the user's decisions: they cannot type into another session, change settings, launch agents with broader permissions than you configured, start shell or slash commands through prompts, or run plugin code. `opencove api ops` shows what an agent terminal may call. Project isolation is not yet enforced. (#583)
- Agents: with Full Access off, Claude Code agents start in Claude's ask-first mode, even when your own Claude default is auto mode or skips permissions. (#609)
- Agents: closing or deleting an agent window, or quitting OpenCove, also stops the commands and servers the agent started. Plain terminals are unchanged, so `nohup` still works there. (#576)
- Agent windows: after a workspace switch, reload, restart or font change, an agent window keeps the terminal state Claude Code set up (alternate screen, bracketed paste, mouse tracking), so multi-line pastes stay one message and the mouse wheel keeps working. (#579)
- Agents: Codex windows get OpenCove's lifecycle hooks even while the shared Codex app-server daemon runs, so their working and idle state is reliable; Settings → Agent → Codex → Reuse a running Codex app-server restores the old behaviour. (#574)
- Agents: each managed Claude launch gets its own conversation ID, so windows in the same directory no longer bind to the newest unrelated transcript. (#425)
- Agents: restoring sessions no longer replays past completions or repeats completion alerts, and repeated Agent title queries no longer flood the Worker and fail saves with "Unable to save data to storage." (#580)
- Agents: a message typed while Claude Code works stays in the current turn, and a Codex agent no longer shows as idle while it works on a prompt sent right after its previous turn. (#559, #562)
- Agents: when OpenCove is started from inside a Claude Code session, its agents no longer inherit that session's markers; Claude Code transcripts are found under `CLAUDE_CONFIG_DIR`; and agents keep `opencove` on PATH even when shell startup files replace it. (#547, #548, #560)
- Canvas: a node created in a full Space is placed beside its members and the Space grows to contain it, instead of landing outside. (#591)
- Canvas: dragging a window no longer re-renders every other window (about 60 → 120 fps with 100 windows), zooming stays smooth in large workspaces, and Worker refreshes no longer re-render unchanged tasks. (#429, #508, #536)
- Terminal: WebGL support is probed once, so workspaces with many terminals no longer evict active renderers, and a restored terminal no longer answers old terminal queries into the shell (such as "command not found: 11"). (#428, #455)
- Worker: only one Worker can own a profile at a time, so Desktop can no longer start a second Worker that writes the same database. (#523)
- Installation: installing the standalone server or a managed SSH runtime on Windows no longer fails with `EPERM` when antivirus briefly holds the freshly extracted files; OpenCove retries the move for up to 60 seconds. (#608)
- CLI: control tokens never start with `-`, so `--token <token>` always parses, and option values may start with `-`; a Worker that lacks a command exits 5 and says to update OpenCove. (#578, #586)
- Website windows: a frozen website window always gets its snapshot. (#474)

---

## [0.4.0] - 2026-10-12

OpenCove 0.4.0 introduces the Pixel workspace, desktop-style collapsed windows, and independently installable plugins and themes. It also improves file navigation, terminal links and Agent recovery.

### ✨ Highlights

- **Pixel workspace**: Cohesive dark and light themes, shared window styling, and configurable pixel effects for the canvas and Agent activity.
- **Desktop-style canvas**: Collapse live windows into persistent icons, organize them within Spaces, and create windows by clicking or dragging from the toolbar.
- **Plugins and themes**: Install local or Git packages, preview and manage them in Settings, and create extensions with the bundled documentation and CLI guide.
- **Files and navigation**: Browse folders in icon or tree views, drag files onto the canvas, and keep important Spaces and Agents in view with the redesigned Sidebar.

### 🚀 Added

- Appearance: add Pixel and Pixel Light themes, shared window chrome, provider icons, color accents and configurable canvas, window and Agent activity pixel effects. (#422)
- Canvas: collapse windows into persistent desktop icons, restore them with smooth motion and configurable placement, arrange compact windows within Spaces, and create nodes by clicking or dragging from the canvas toolbar. (#422)
- Files: add directory nodes with icon and tree views, breadcrumb navigation and path copying, plus file and folder drops onto the canvas. (#422)
- Sidebar: add a compact project rail, project hover navigation, pin and hidden visibility modes, direct unpin actions and project-switching shortcuts. (#422)
- Settings: use a main-area settings page with themed live previews, compact Agent ordering, simplified connection controls and plugin documentation. (#422)
- Plugins: install independent local or Git packages with standard canvas windows, commands, packaged Skills, preferences, Sidebar trees, themes and explicit project-scoped host operations. (#422)
- Themes: inherit built-in foundations and customize component skins, bundled images and fonts, typography, window metrics and lifecycle-managed effects; keep Desktop, Web UI and live plugin content synchronized while preserving user preferences. (#422)
- Plugins: manage details and interactive previews, entry-point visibility, enablement, reload and removal; inspect Git updates, preserve local edits, resolve update candidates, roll back code and discover repositories on GitHub. (#422)

### 🐛 Fixed

- Canvas: use compact geometry for Space resizing and collision handling, preserve collapsed windows across restarts, and keep window content mounted through collapse and expansion. (#422)
- Canvas: preserve local collapse changes when an older Worker snapshot arrives, and retry persistence after an unsuccessful legacy-state migration. (#422)
- Canvas: start new-window pixel effects on the next animation frame without waiting for the background refresh interval, while preserving the reveal duration. (#422)
- Themes: restore window color accents and material gradients, and keep terminal viewport styles within the shared theme layer. (#422)
- Plugins: keep documentation images, links and keyboard focus stable when the detail page updates. (#422)
- Files: preserve original mount bindings through navigation and layout changes, and restore existing collapsed documents when following terminal file links. (#422)
- Plugins: reject stale or ambiguous targets, preserve concurrent workspace changes during asynchronous node creation, and report filesystem failures through structured errors. (#422)
- Terminal: keep link actions focused on the terminal without accidentally selecting the canvas node. (#422)
- Files: replace unsupported-file warnings with a centered file icon, readable filename, format-aware explanation, and clear default-app action across themes. (#416)
- Files: preview terminal-linked images in their original file windows, retain audio/video playback, and offer explicit system opening for unsupported formats instead of treating binary files as text. (#416)
- Terminal: recognize complete wrapped URLs and file paths, preserve file line and column navigation, and use compact link actions with predictable selection and focus. (#416)
- Terminal: open verified local directory links in the system file manager without requiring a matching Space, while preserving remote source and path permissions. (#416)
- Agent: restore Pi session listing and switching, copy the last assistant reply from the saved branch, and target the correct managed session after recovery. (#414)
- Terminal: keep launch assets in the private application profile and repair missing or damaged scripts before starting new terminals, without disrupting existing shell paths. (#415)
- Terminal: preserve Unicode profile and runtime paths in Windows Agent command shims without changing the user's code page. (#415)

---

## [0.3.3] - 2026-09-12

OpenCove 0.3.3 improves the canvas workflow, keyboard control, terminal integrations, and release tooling.

### ✨ Highlights
- Unified native image paste mappings across Pi, Kimi, Codex, Claude Code, and OpenCode terminals.
- Safer Cmd/Ctrl+W window closing and deliberate double-press Cmd+Q application quitting.

### 🚀 Added
- Canvas: choose between Zoom Flight and Smooth Slide for viewport navigation across windows and Spaces, with a saved preference and support for system reduced motion. (#400)
- Terminal: support quick command execution after session attachment. (#408)

### 💅 Changed
- Sidebar: persist Project and Space disclosure state independently across restarts. (#411)

### 🐞 Fixed
- Terminal: route desktop image paste through provider-specific native key mappings while preserving text paste. (#409)
- Desktop: close the focused input node or selected canvas node with Cmd/Ctrl+W without closing the app. (#410)
- Desktop: require two non-repeat Cmd+Q presses within 1.5 seconds before quitting on macOS. (#410)
- Workspace: keep Space archive and other operation overlays local to their target Space, preventing unrelated Space backgrounds from tinting window nodes. (#401)
- Canvas: center windows created by double-click or the context menu within 120 pixels of the viewport center, avoiding small unnecessary pans while preserving Space ownership and pointer placement farther away. (#399)
- Agent: launch remote Project agents in the default remote mount instead of the local project metadata directory, while preserving explicit Space and worktree directories. (#398)

---

## [0.3.2] - 2026-09-06

OpenCove 0.3.2 adds native Pi activity tracking, improves Windows Agent startup and recovery, and keeps managed SSH runtimes aligned with Desktop updates.

### 🚀 Added
- Agent: monitor native Pi activity in ordinary terminals and managed Agent nodes, with launch-scoped hooks, stale-event protection, and verified conversation tracking across reload, new sessions, resume, and fork. (#389)

### 🐛 Fixed

- Installation: canonicalize both runtime publisher entrypoint paths so Windows short temporary paths and long paths dispatch the same installer operation. (#396)
- Installation: resolve macOS directory aliases before publishing standalone runtimes, preventing installers from generating launchers with an empty runtime path. (#395)
- Installation: let Windows standalone runtime verification exit after native checks and output flush, preventing installer timeouts caused by retained PTY threads. (#394)
- Remote: match managed SSH Workers to the Desktop build, safely upgrade idle runtimes with profile backups, and report active-session waits, credential mismatches, and recovery failures clearly. (#392)
- Development: restore Windows dev-server startup and build identity hot reload by keeping source directory watches out of Vite's module imports. (#392)
- Agent: speed up Windows Codex startup by observing session files without injecting hooks, while preserving ordinary-terminal Agent detection and verified conversation recovery. (#391)
- Terminal: resume Agents in fresh Windows PowerShell sessions without a control character being interpreted as part of the command. (#391)
- Agent: restore Claude status updates on Windows when PowerShell adds a UTF-8 BOM to hook events. (#391)


---

## [0.3.1] - 2026-09-05

OpenCove 0.3.1 improves Agent startup and completion notifications, terminal recovery and display stability, and managed SSH connection feedback.

### 🐛 Fixed

- Agent: show completion cards and system notifications for Agents launched inside ordinary terminals, using the same notification flow as dedicated Agent windows. (#388)
- Agent: preserve an existing local Codex app-server session by skipping OpenCove's `--config` hook override when its control socket is reachable, avoiding a conflicting embedded app-server. (#384)
- Agent: avoid a misleading Fallback badge before the first Hook observation on menu launch, while retaining warnings for explicit failures and expired working signals. (#385)
- Agent: prevent Codex and Claude hooks from launching desktop instances, timing out repeatedly, and disrupting input; keep status relays headless with bounded execution. (#385)
- Terminal: allow new terminals and Agents while existing sessions recover after startup, so slow recovery no longer causes creation failures, including on Windows. (#387)
- Terminal: keep verified display calibration stable during Windows startup, window resizing, and same-kind terminal changes; show current calibration blockers consistently in Settings and diagnostics. (#386)
- Terminal: fit new windows on first mount and confirm actual Windows Console dimensions before committing a resize, with a retry action when confirmation fails. Window fitting works independently of font calibration. (#382)
- Terminal: preserve shared WebGL glyph caches when creating or refreshing terminals, preventing fragmented text in existing windows. (#382)
- Terminal: restore ready sessions independently and retain durable bindings while recovery is pending, preventing one slow recovery from leaving other terminals unresponsive. (#382)
- Terminal: prevent stale sync snapshots from replacing newly recovered sessions, and keep sizing warnings above terminal content. (#382)
- Terminal: keep resize acknowledgements distinct across renderer reloads, preventing pending requests from colliding after refresh. (#382)
- Workspace: preserve local task-Agent links and project edits while shared-state reads are pending, and retain unsaved changes when persistence fails. (#382)
- Worker: keep draining output after startup and preserve live owned processes through health-check timeouts, preventing diagnostic output or temporary load from interrupting terminal sessions. (#382)
- Agent: wait for Electron preparation and cleanup helpers in Windows PowerShell shims so commands such as `codex` reliably start in interactive terminals. (#382)
- Settings: distinguish disabled calibration, invalid adjustments, and valid saved adjustments waiting for a matching display environment, in English and Chinese. (#382)
- Agent: show idle Claude terminal sessions as Standby, remove all Agent chrome after Claude Code or Codex exits while preserving conversation recovery data, and prevent stale Working status after dedicated Agent exits. (#383)
- Remote: keep managed SSH installation and connection progress visible across Settings and folder-picker reopen, instead of reporting cold setup as a Worker or tunnel failure; automatically enable browsing when ready. (#381)

---

## Earlier releases

Releases 0.3.0 and earlier are in [docs/changelog/0.3-and-earlier.md](docs/changelog/0.3-and-earlier.md).
