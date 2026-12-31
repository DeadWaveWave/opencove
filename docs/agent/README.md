# Agent Runtime

Agent nodes launch external AI CLIs through the Worker/session runtime. The public contract is the same for Desktop, Web UI and CLI clients: renderer/UI layers send intent, Worker/session owners launch or restore runtime, and durable workspace state stores only recoverable metadata.

## Current Capabilities

- Providers: `claude-code`, `codex`, `opencode`, `pi`, `kimi`, `antigravity` (Gemini CLI was
  removed; its saved agent windows load as plain terminal windows, and the history of tasks, roles
  and archived Spaces keeps its name)
  (the Antigravity CLI, `agy`; experimental).
- Provider executable discovery uses `AgentExecutableResolver`.
- Provider model list and session discovery use host executable diagnostics from
  `AgentExecutableResolver`.
- Interactive agent launch uses the selected terminal profile, matching terminal shell
  startup semantics for PowerShell, Git Bash, and WSL.
- Provider-level executable override is passed to both diagnostics/model-list paths and
  the terminal-profile launch path when configured.
- Agent launch can run in a Space mount via `session.launchAgentInMount`.
- Agent session restore participates in worker `session.prepareOrRevive`.
- Canvas nodes store provider/model/prompt/session metadata; PTY output and presentation belong to Worker runtime.
- Claude Code, Codex and Pi support native lifecycle observations through Worker-owned
  loopback hook channels. OpenCode uses its session status API when available;
  provider session-file watchers supply other observation paths.
  Remote workers own their own local credentials and observation sources.
- Terminal-command Agent adoption through PATH shims supports POSIX bash/zsh and native Windows
  processes. On Windows, WSL profiles and `wsl.exe` launches intentionally fail open to the exact
  untouched spawn: host loopback credentials, host paths, and PowerShell scripts are not injected
  into the Linux guest.

## External Tool Versions

This table is the one place for the minimum version of each tool that OpenCove starts but does not
ship. It leaves out shells, programs of the operating system and the applications of **Open in**. A
minimum is written only when a test or a published change of the tool proves it. OpenCove does not
check these versions and does not refuse an older tool. A branch that is kept for a tool older than
its minimum is registered and goes when the minimum rises, see
[the support policy](../development/COMPATIBILITY_EXPIRY.md#04-第三方工具每个工具一个最低版本).

| Tool | Minimum version | Why |
| --- | --- | --- |
| Pi (`pi`) | 0.80.5 | First version with the `agent_settled` event, see [Pi Native Observation Contract](#pi-native-observation-contract) |
| Claude Code (`claude`) | No minimum known | |
| Codex (`codex`) | No minimum known | |
| OpenCode (`opencode`) | No minimum known | |
| Kimi (`kimi`) | No minimum known | |
| Antigravity CLI (`agy`) | No minimum known | |
| Git (`git`) | No minimum known | |
| GitHub CLI (`gh`) | No minimum known | |
| OpenSSH client (`ssh`) | No minimum known | |
| npm, pnpm and Node.js, to install an agent CLI or build a plugin | No minimum known | |

[Initial prompts](INITIAL_PROMPTS.md) names the agent versions whose argument handling was checked.
Those are versions that work, not minimums.

## Invocation Registry

The Worker invocation registry is runtime-only. It assigns generations, monotonic source and
aggregate revisions, retains the current invocation plus at most eight still-live superseded
invocations and bounded completion tombstones, and lists its owner baseline. `PtyStreamHub` retains
the latest validated transport metadata projection for the query-only renderer baseline. A verified
Claude/Codex provider session identity is immutable within its invocation and remains on both active and exited
baseline events. Pi uses an explicitly ordered `provider_session_snapshot` authority for in-process
conversation replacement, without changing the invocation generation. An explicit resume invocation records its target from the authenticated shim arguments and
accepts only the same provider identity at `SessionStart`; a mismatch cannot silently rebind durable
conversation truth. Invocation exit fences later hook activity but neither exits the PTY nor clears
the separately owned provider conversation binding. The loopback gateway owns only authentication, hook
artifacts, and cleanup; no invocation registry state is persisted.

## Generated terminal launch assets

`TerminalAgentTelemetryAssetStore` owns one private
`<userData>/runtime/terminal-agent/instance-<random>/` directory per runtime. Composition injects
the profile path; the reusable Store does not import Electron or depend on OS temporary-file retention.
These generated scripts are runtime assets, not durable workspace state, and are never adopted by
a replacement Worker. Each terminal preparation validates the finite script manifest (type, bounded
content and POSIX mode), repairing missing or damaged files at their original paths. Existing shells
therefore retain usable PATH shims after repair. Healthy scripts are not rewritten.

The Store coalesces concurrent validation/repair. Disposal seals admission, drains in-flight work,
rejects late publication, and removes only its own verified instance. Generated file replacements use
exclusive same-directory staging and rename, never truncate a script an existing process may be reading.
Unexpected links, foreign ownership or replaced directories fail closed at the asset boundary; POSIX
instance directories use `0700`, files `0600`/`0700`. Windows inherits the private profile ACL. A locked
Windows destination may prevent rename; it is not unlinked as a workaround.

Windows PowerShell scripts are UTF-8 with a BOM, so Windows PowerShell 5.1 does not decode Unicode
profile or runtime paths as ANSI. CMD shims stay ASCII and locate their colocated, same-named `.ps1`
using `%~dpn0.ps1`; they do not embed profile paths or change the user's code page. The BOM is part of
the manifest's exact bytes and is repaired if lost. POSIX shebang scripts and JavaScript remain
BOM-free.

Instrumentation is optional: failed preparation returns the original executable, arguments and environment
and releases any uncommitted reservation. It does not replay a spawn or a user command. Bounded runtime
diagnostics record repair counts or allowlisted failure categories, never credentials, command contents,
environment values or arbitrary exception messages. WSL continues to bypass host instrumentation.

Repair touches only generated manifest files, not history, active invocation plans or sibling instances.
It cannot recover history/plans already deleted externally. Validation cannot eliminate the gap before
an executable is opened under continued external mutation. Normal disposal removes the instance, but
crash leftovers are not age/PID-swept: automatic orphan cleanup requires a separate ownership protocol.
Such private leftovers can include history or Windows invocation plans containing credentials; do not
upload them as diagnostic assets. Native PTY descriptor lifetime is independent of this script lifecycle.

Regression coverage: `terminalAgentAssets.lifecycle.spec.ts`, `terminalAgentAssets.shell.spec.ts`, the
macOS `workspace-canvas.terminal-agent-assets.mac.spec.ts`, and the Windows interactive Electron shim test.

## Pi Native Observation Contract

Both ordinary-terminal `pi` commands and managed Pi Agent nodes inject a private, launch-scoped
`-e` extension through the provider contribution. No global Pi configuration is changed. Native
Windows and POSIX shims share the injection planner; WSL retains its no-host-injection boundary.

The extension sends complete snapshots to authenticated `POST /hooks/pi`: process ID, monotonically
increasing sequence, conversation revision, exact session ID/file, persistence evidence, and state.
`PiAgentObservationOwner` rejects foreign processes and reordered snapshots before either identity
or state escapes. Sequence and conversation revision survive same-process extension reload. Child
Agents inherit an owner-PID guard and cannot adopt the parent terminal's invocation.

An allocated session path is not a verified resume binding. A nonempty persisted session file can
establish the exact resume path, including custom session directories. Missing files and transport
failure do not revoke an existing binding. Explicit conversation replacement (`/new`, resume,
fork) and ephemeral mode can revoke the previous binding; an unpersisted new conversation must
not silently resume the old conversation after a cold restart. Claude/Codex identity fences remain
unchanged. Invocation exit, extension shutdown, and turn completion are separate facts.

Pi 0.80.5 or newer is required for a correct status: `agent_settled`, which Pi sends since that
version, is the only evidence of completion. An older Pi is not refused and works, but its window
stays on Working after a run, and a wait for the end of that run ends only with its timeout. The
former npm package `@mariozechner/pi-coding-agent` stops at 0.73.1, so it is always too old; newer
versions come only in `@earendil-works/pi-coding-agent`, which OpenCove installs.

Blocking extension UI supplies waiting. Working snapshots renew the existing lease every 60 seconds;
quiet states do not poll. Delivery permits one active filesystem/network operation and one latest
pending snapshot, with a one-second HTTP deadline. Shutdown disposes requests/timers without
emitting a fabricated completion. Monitoring never waits on Pi's event path.

A credential-owned `PiSessionObservationWatcher` watches only the exact current transcript, not
cwd/time neighbours. Conversation-tagged observations fence stale fallback/replay; unavailable
files invalidate fallback evidence rather than manufacturing standby. Metadata projection is shared
across Worker, preload replay, and Renderer so discovery cannot overwrite native conversation truth.
Runtime snapshots are not persisted into workspace state; only the accepted resume binding is durable.

### Pi validation

`workspace-canvas.pi-hook.spec.ts` executes the injected extension against a deterministic Pi API
fixture; it is not evidence of real Pi or real-model parity. The opt-in acceptance test instead uses
an installed Pi and its authenticated model configuration, verifies a persisted assistant reply, and
keeps its new transcripts in a disposable directory. It disables project trust, resource discovery,
and built-in tools without changing global settings:

```bash
pnpm build
OPENCOVE_TEST_REAL_PI=1 OPENCOVE_REAL_PI_EXECUTABLE="$(command -v pi)" \
  OPENCOVE_E2E_RETRIES=0 OPENCOVE_E2E_DISABLE_CRASH_FALLBACK=1 \
  pnpm exec playwright test tests/e2e/workspace-canvas.pi-hook.real.spec.ts --project electron
```

The real-model test requires POSIX and network access and may incur model usage. It waits for the
rendered Pi editor as well as the native startup snapshot before typing; native `session_start`
alone does not establish input readiness. It does not establish Windows, Linux, or full reference
lifecycle parity.

## Antigravity CLI Observation Contract

The `antigravity` provider launches Google's Antigravity CLI (`agy`). Compatibility is pinned to
agy 1.5.32, whose argument parser is Go's `flag` package: OpenCove passes every value attached
(`--name=value`), so no prompt or conversation id can be read as a flag or a subcommand.

Run state comes from the program itself. Each launch sets `AGY_CLI_OSC7501=on` and
`AGY_CLI_OSC7501_MESSAGES=brief`, and agy then reports its state in its own output with the OSC 7501
Program Status Protocol (`ESC ] 7501 ; key=value(:key=value)* ST`, spec rev 0.4). The Worker reads
those reports from the PTY output while the session state watcher is attached, that is while the
Agent window runs or while a terminal-typed `agy` invocation is live, and only root reports with
`app=antigravity`. `working` is Working, `blocked` is Waiting, and `idle`, `done` and `error` are
Standby; `clear` changes nothing. The host never writes a reply.

The conversation binding comes from agy's `title` command, the one hook agy runs from settings it
accepts for a single launch. Each launch writes a private `settings.json` holding only
`{"title":{"type":"command","command":…}}` and passes it as `--settings=<file>`; agy applies it to
that session and never saves it. No workspace (`<ws>/.agents/hooks.json`) file is written; the one
global entry is described under canvas guidance below. agy runs the command through `sh -c` with the session
JSON on stdin. The relay posts only `conversation_id` and `cwd` to the token-authenticated loopback
`POST /hooks/antigravity`, then runs the user's own `title` command from
`~/.gemini/antigravity-cli/settings.json` (unless it is disabled) and prints its first line, or
`agy` when there is none. A two-second deadline always prints a title, so agy never waits on
OpenCove. The channel is identity-only: it binds the launch's first conversation id (a UUID) as the
resume id and never reports state.

Resume always names the bound conversation: `--conversation=<uuid>`. `--continue` is never used,
because the most recent conversation in a directory may belong to another window.

An `agy` typed into a canvas terminal is adopted through the PATH shim only for a plain interactive
session, read the way agy reads its arguments. Subcommands (`login`, `update`, `conversations`, …),
`-p`/`--print`/`--prompt`, `--hub`, help and any line with an unknown flag run exactly as typed.
`--conversation`, `-r` and `--resume` name the conversation the invocation must bind; `-c` and
`--continue` resume without naming one. When the user passes `--settings` themselves, it follows
OpenCove's and would replace it, and the shim cannot remove it: that session keeps run state but
stays unbound.

Canvas guidance (the resident primer) reaches agy through a SessionStart hook, because agy reads
hooks only from `~/.gemini/config/hooks.json` and `<workspace>/.agents/hooks.json` and the per-launch
`--settings` file ignores them. When a launch is eligible for the primer, the Worker makes sure the
global file holds one entry named `opencove-canvas-guidance`:
`{"SessionStart":[{"type":"command","command":…,"timeout":5}]}`. The command does nothing unless
`OPENCOVE_ANTIGRAVITY_HOOK_TOKEN` is set, so an agy started outside OpenCove prints `{}` and is
untouched. Inside an OpenCove launch it runs a private script (under the app's `runtime/antigravity-hook`)
that posts `conversationId` and `cwd` as a `SessionStart` envelope to `POST /hooks/antigravity`; the
Worker replies with the primer for that launch's canvas identity, and the script prints
`{"injectSteps":[{"systemMessage":{"systemMessage":<primer>}}]}`. Any failure prints `{}` and exits
0, and agy itself ignores hook failures. The SessionStart envelope also binds the conversation, as
the title relay does, so whichever arrives first binds.

The file is edited only through a re-read, compare and rename, keeping other hooks, the file's mode
and a symlinked file's target. An unreadable, oversized or non-object file is left untouched and that
launch gets no primer. Setting `"enabled": false` on the entry opts out: OpenCove never re-enables
or rewrites it, and launches then get no primer. Native Windows gets no entry. Removing OpenCove
leaves the inert entry behind; delete it from the file by hand.

Known limits: a conversation started inside agy (`/new`) does not rebind the window; whether agy
passes its environment to hooks, fires SessionStart again on `/new`, `/clear` or resume, and shows
the injected system message to the model has been read from agy's documentation, not run against a
signed-in agy; on native Windows agy runs the title command through `cmd /c`, which is not yet
verified; WSL profiles run agy untouched apart from the OSC 7501 switch.

Validation: `antigravityAgentProviderContribution.spec.ts`, `antigravityInvocationArguments.spec.ts`
(against the Go `flag` port in `tests/fixtures/provider-argv/goFlag.mjs`),
`antigravityTitleRelay.posix.spec.ts`, `antigravitySessionStartHook.posix.spec.ts`,
`antigravityGlobalHookInstaller.spec.ts`, `terminalAgentShim.antigravity.posix.spec.ts`,
`programStatusOsc7501.spec.ts` and `workspace-canvas.agent-status-watcher.antigravity.spec.ts`,
which drives a stub that writes OSC 7501. None of them runs a real, signed-in agy.

## Main Owners

| State | Owner |
| --- | --- |
| provider settings | settings context |
| executable override | settings context |
| executable resolution result | agent executable resolver, runtime cache |
| interactive launch runtime | terminal profile resolver |
| launch intent | agent/session launch path |
| PTY process | Worker PTY runtime |
| ordinary-terminal invocation generation, exit fence, and live baseline | Worker `TerminalAgentInvocationRegistry` |
| native hook receivers and credentials | Worker Control Surface lifecycle |
| agent run-state observation | executing Worker `AgentRunStateRegistry`; Renderer consumes its decided projection |
| terminal presentation | Worker stream hub |
| node placement and frame | workspace context |
| task-agent relation | workspace/task model |

## Local Agent Hook Contract

The local Worker owns loopback-only `POST /hooks/claude` and `POST /hooks/codex` receivers. Each PTY spawn
receives a fresh opaque token and the receiver URL through its child environment. The token is bound
to that PTY session after spawn, is rejected for every other session, and is removed on session exit,
kill, spawn failure, or Worker shutdown. Payloads are size-bounded and runtime validated before they
can emit a state observation.

The provider contribution injects private per-launch configuration and relay files; it does not
install new hooks into user-level settings. The one exception is Antigravity, which reads hooks from
no per-launch source: its single token-gated SessionStart entry in `~/.gemini/config/hooks.json` is
inert outside an OpenCove launch and can be disabled by the user (see the Antigravity section).
Existing unrelated user hooks remain provider-owned.
Launch artifacts are disposed with the session, and restored sessions generate fresh artifacts and
credentials. Existing live CLI processes retain their original injected configuration until relaunched.
An unavailable receiver or unsupported provider hook configuration fails open to the session-file detector.

### Relay launch and failure invariants

The route is `provider event -> generated command -> headless relay -> authenticated Worker receiver
-> run-state observation`. The relay owns only delivery, never session state or recovery decisions.
The receiver owns credentials and validation; the launch artifact scope owns temporary files.

- The generated command selects `ELECTRON_RUN_AS_NODE=1` at the relay boundary. Agent and terminal
  environments remain sanitized; forwarding Electron control variables through the provider is not
  a launch contract. A hook must never enter the desktop application's startup path.
- Codex command hooks, its notify argument vector, and Claude exec hooks share the same relay
  launcher. POSIX uses `env`; Windows uses a private PowerShell launcher with explicit native argument
  quoting and an explicit byte stream for stdin (the Windows Electron executable cannot rely on
  inherited console input). Paths and notify JSON are data, including spaces, Unicode, quotes and
  shell metacharacters.
- Telemetry fails open with no decision output: the relay exits within its 2-second runtime budget,
  including unclosed stdin or an unresponsive receiver. The HTTP request has a 1.5-second timeout.
  Claude command hooks stay synchronous (turn-boundary order depends on it) with a 10-second
  provider timeout: the relay budget starts only after the app runtime boots, and a cold start of
  the packaged app can take seconds. Transport failure never writes a terminal or
  durable conversation state. Input is bounded to the receiver's 256 KiB budget.

Regression coverage must execute generated commands after terminal environment resolution. A test
that posts directly to the receiver proves protocol/state behavior but cannot prove the relay launch
contract. Electron E2E coverage uses a controlled provider executable on the real launch path to exercise
repeated hooks and keyboard input without model/network dependencies.

Hook and session-file observations are runtime-only. The executing Worker arbitrates provider
observations and owns lease timers. Fresh installed hooks take precedence; fallback evidence may
remain available, but degraded or unavailable evidence stays `unknown` and cannot establish idle
readiness. Renderer displays the Worker's decided projection. Pending hook installation is distinct
from an observed failure; source metadata reports the available evidence without inventing readiness.
See [Agent run state](RUN_STATE.md) for source selection, lease and quality rules.

OpenCove-launched Codex Agent windows keep their per-launch Hook and notify overrides by default,
so Codex uses its embedded app-server even if a shared local daemon is running. This preserves
lifecycle status tracking and `opencove agent prompt`; the shared daemon is left running.

On POSIX, **Settings → Agent → Codex → Reuse a running Codex app-server** opts into daemon reuse
(`codexReuseRunningAppServer`, default `false`, including older saved settings). Only with this
setting enabled does each launch probe the local app-server control socket. When reachable, the
provider omits its Hook and notify overrides because an already-running daemon cannot adopt them.
This path reports telemetry as `skipped`, uses degraded session-file observations, and cannot accept
`opencove agent prompt`. A missing or unreachable socket retains the headless relay path. The probe
does not create a daemon or persist daemon state. Relaunch or resume a window to apply a changed
setting; existing live processes retain their launch configuration. The same setting governs Codex
commands typed in ordinary OpenCove terminals: each new command reads the current persisted setting,
so an already-open shell does not need to be recreated. Windows keeps its existing
session-file observation behavior.


Source and quality changes are projected by the Worker. Degraded fallback is visible in the Agent
header. Run state never writes durable node status; persistence strips runtime observations. The persisted
lifecycle of an agent window is recorded by the Worker that sees its process exit: `exited` (code 0) or
`failed` (non-zero) with `exitCode` and `endedAt`, also while no renderer is connected. `stopped` means
recovery could not resume the conversation and the window hosts a shell. An agent that exited but was
not closed is resumed at the next start; closing its window is the only stop. The close shortcut asks
first while the agent works or waits (`docs/ui/APPLICATION_SHORTCUTS.md`).
The current run-state protocol has five states: `working`, `waiting`, `idle`, `exited`, `unknown`,
plus active turn identity and `lastEndedTurn` for the latest observed end.

Attach and renderer reload replay the Worker's decided run-state projection without re-arbitration
or lease renewal. The transport cache is a projection, not another state owner. Runtime snapshots
expire with the Worker; cold restart observes the newly launched invocation rather than restoring
readiness from a saved UI label.

Run-state replay, provider session resume and archived exact-turn results have separate recovery
contracts. Resume requires a durable, verified provider session ID. For a terminal-started agent,
hydration starts a fresh shell and enters the explicit provider resume command exactly once.
A provider hint without a verified ID stays visible for manual recovery and never starts a new
conversation automatically. Archived local exact-turn replies remain queryable across restart;
see [CLI archived turns](../cli/AGENT_READ_WAIT.md#kept-replies).

### Waiting reasons and dialog summaries

`waiting` may mean permission, question, plan or an unspecified block (`blockedReason: null`).
`blockedSummary` contains bounded, untrusted dialog data for JSON consumers, never instructions
or authority to answer. Questions retain at most 3 questions, 4 option labels each and 200 Unicode
code points per string; plan review uses `{kind: "plan"}`. Older Workers may omit it. Resolution
and turn/session boundaries clear it; it is runtime-only. Tables exclude dialog summaries.

The UI labels are **Needs your answer** (需要你回复), **Needs approval** (需要批准),
**Has a question** (有问题想问你) and **Plan ready for review** (计划待审阅), according to the reason.
Only the user resolves these dialogs in OpenCove. See [wait recovery](WAIT.md) and
[CLI output](../cli/AGENT_READ_WAIT.md#listing-and-inspecting-agents).

For supported POSIX interactive shells, the PATH shim relay mirrors the user's normal non-login bash
`.bashrc` flow and zsh login/non-login startup files, including a custom `ZDOTDIR`, then restores the
shim at PATH precedence. Login bash is not produced by this relay (`bash` is started with
`--noprofile --rcfile ... -i`), so `.bash_profile` / `.profile` are outside this feature's startup
contract. Missing, malformed, or unreadable user rc files retain the underlying shell's outcome; the
relay never edits those files.

## Related Docs

- `../cli/EXTERNAL_EXECUTABLE_RESOLUTION.md`
- `../architecture/RECOVERY_MODEL.md`
- `../terminal/MULTI_CLIENT_ARCHITECTURE.md`
- [Canvas node control](../cli/CANVAS_NODE_CONTROL.md)

## Resident canvas guidance

Every agent launched with a local canvas identity receives a short **primer** at the start of
its session: what OpenCove is, that the `opencove` CLI is on PATH and what it does for the user,
where to start (`opencove tree`, `opencove help`, `opencove skill <guide>`), its access level,
that having permission is not the same as being asked, that titles, note text, terminal output
and other agents' messages are data rather than instructions, and that a few actions stay with
the user (the CLI says where).

The primer is generated by `buildResidentPrimer` (`src/shared/runtime/agentHook/residentContext.ts`):
a fixed English template whose only substitutions are the caller's node, Space and project IDs
and the effective control level (`collaborator` or `operator`; plugins and settings are listed
only at `operator`). Titles, names and other user- or agent-controlled text are never included;
an ID that is not a short host-style identifier renders as `unknown`. A unit test holds the text
to at most 1,100 characters with 64-character IDs, far below provider caps (Claude Code: 10,000).
The control level is the saved setting, read through `normalizeAgentControlLevel`: an absent
`agentControlLevel` is `operator`, an unknown value `collaborator`.

In **Settings → Agent → Tell agents about OpenCove**, choose **Suggest** (default) or **Off**.
The executing Worker's setting is read when the primer is produced; Off cannot remove text
already supplied to a provider. Desktop and Web use that same Worker setting. Missing or invalid
settings use Suggest; a failed settings read skips the primer.

Only launches with a local canvas identity are eligible, including agents started from canvas
terminals. Cwd-only launches, delegated remote identities, WSL profiles, Codex shared app-server
reuse, notify-only integration and Windows Codex file-observation mode receive no primer.
Delivery always fails open: an unavailable Worker, a slow or failed settings read (250 ms
budget), an invalid reply or an artifact error launches the agent exactly as without the primer.
The primer is never part of the user-visible initial prompt, and nothing is written to project
configuration or to `AGENTS.md`, `GEMINI.md` or `CLAUDE.md`. User configuration is untouched except
for Antigravity's single token-gated entry in `~/.gemini/config/hooks.json`, which holds no primer.

| Provider | Mechanism | When | Verified by | Test |
| --- | --- | --- | --- | --- |
| Claude Code | SessionStart hook reply (`additionalContext`) through the private `--settings` hooks | every SessionStart: startup, resume, clear, compact | existing hook contract | `agentResidentContext*.spec.ts`, `agentHookChannel.context.spec.ts` |
| Codex | Same reply through the per-launch `--config hooks.*` (trusted hooks only) | every SessionStart | existing hook contract | same, `codexAppServerReuse.spec.ts` |
| Pi | The private `-e` status extension embeds the primer and returns `{ systemPrompt: event.systemPrompt + primer }` from `before_agent_start` | every turn (Pi applies a returned system prompt to that turn only, chained across extensions) | [Pi extension docs](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/extensions.md) | `piAgentStatusExtension.spec.ts`, `piAgentHookInjection.spec.ts` |
| OpenCode | `OPENCODE_CONFIG_CONTENT={"instructions":["<private file>"]}`; skipped when the launch already sets that variable | launch | [config precedence](https://opencode.ai/docs/config/), [instructions are combined across config documents](https://opencode.ai/docs/rules/) | `residentPrimerDelivery.spec.ts` |
| Antigravity CLI (`agy`) | One token-gated SessionStart entry in `~/.gemini/config/hooks.json`; its script asks `POST /hooks/antigravity` for the primer and prints `injectSteps[].systemMessage`; POSIX only; none when the user disabled the entry or the file cannot be read | each SessionStart (documented as once per new conversation; repeats on `/new`, `/clear` and resume not verified) | [hooks](https://antigravity.google/docs/hooks/); not run against a signed-in agy | `antigravitySessionStartHook.posix.spec.ts`, `antigravityGlobalHookInstaller.spec.ts`, `antigravityAgentProviderContribution.spec.ts` |
| Kimi Code | none | — | no per-launch mechanism: hooks only in `~/.kimi-code/config.toml` or plugins, `--agent-file` replaces the main agent and excludes resume, `KIMI_CODE_HOME` replaces the whole home ([hooks](https://moonshotai.github.io/kimi-code/en/customization/hooks.html), [CLI](https://moonshotai.github.io/kimi-code/en/reference/kimi-command.html)) | `residentPrimerDelivery.spec.ts` (unchanged launch) |

`claude`, `codex`, `pi`, `agy`, `opencode` and `kimi` typed into a canvas terminal are adopted by
the PATH shim; the first three receive the primer for that terminal's canvas identity through the
same planners, and `agy` gets the same launch material as an Agent window (run state, conversation
binding and the token that enables the global SessionStart entry). Typed `opencode` and `kimi` are
adopted only for their activity, so the terminal counts as hosting an agent (its agent control
level) while they run: the line runs exactly as typed, with no primer, hooks or conversation
binding, and its run state stays unknown. Claude and Codex receive the primer
again when the provider resets context on clear, resume or compaction; Pi re-applies it every
turn; OpenCode reads it at startup; agy receives it on each SessionStart.

Still uncovered: Kimi Code; Antigravity CLI on native Windows; typed `opencode` and `kimi`; and
agents whose identity is delegated from a remote Worker. The bundled guide is not installed as a native
Claude Code skill.

## Claude recovery defaults

OpenCove protects eligible local Claude agent windows’ saved resume targets by default. Existing
windows join managed recovery when the Worker next starts their Claude process, including normal
cold recovery. Live attachment alone does not adopt a window. Upgrade and restart the actual Worker;
a newer Desktop can reuse an older Worker and does not change its configuration.
After `/clear` and a confirmed completed reply, restarting resumes the new conversation. Clearing
without completing a reply keeps the previous saved target. See [Claude clear recovery](CLAUDE_CLEAR_RECOVERY.md).

Up to 0.7.0, a Worker started with `OPENCOVE_MANAGED_CLAUDE_BINDINGS=0` pauses these restarts and new
resume targets, and a window connected to it says so. Since 0.8.0 the variable does nothing; remove
it from the service of the Worker.
A window or script that does not say that it knows about saved resume targets cannot start, recover or
stop a Claude agent window; it is asked to update OpenCove instead.

符合条件的本地 Claude 智能体窗口默认保护已保存的恢复目标。现有窗口会在下次实际启动 Claude
进程时加入，包括正常冷恢复；仅重新附着存活进程不会接管。升级时请升级并重启实际 Worker，
仅更新 Desktop 不会改变已运行 Worker 的行为。清空后完成并确认新响应，才保存新恢复目标。
0.7.0 及更早版本的 Worker 若以 `OPENCOVE_MANAGED_CLAUDE_BINDINGS=0` 启动，会暂停这些重启和新目标的保存，
连接它的窗口会给出说明。自 0.8.0 起该变量没有作用，请从 Worker 的服务配置中移除。
没有声明支持恢复目标的窗口或脚本不能启动、恢复或停止 Claude 智能体窗口，会收到更新 OpenCove 的提示。
