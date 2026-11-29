# Agent Runtime

Agent nodes launch external AI CLIs through the Worker/session runtime. The public contract is the same for Desktop, Web UI and CLI clients: renderer/UI layers send intent, Worker/session owners launch or restore runtime, and durable workspace state stores only recoverable metadata.

## Current Capabilities

- Providers: `claude-code`, `codex`, `opencode`, `gemini`, `pi`, `kimi`.
- Provider executable discovery uses `AgentExecutableResolver`.
- Provider model list, session discovery, and AI helper CLI paths use host executable
  diagnostics from `AgentExecutableResolver`.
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

`agent_settled` supplies completion; a deferred affirmative `isIdle` check after `agent_end` is the
compatibility path. Blocking extension UI supplies waiting. Working snapshots renew the existing
lease every 60 seconds; quiet states do not poll. Delivery permits one active filesystem/network
operation and one latest pending snapshot, with a one-second HTTP deadline. Shutdown disposes
requests/timers without emitting a fabricated completion. Monitoring never waits on Pi's event path.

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
alone does not establish input readiness. It does not establish older-Pi, Windows, Linux, or full
reference lifecycle parity.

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
install new hooks into user-level settings. Existing unrelated user hooks remain provider-owned.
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
- Codex command hooks, its legacy notify argument vector, and Claude exec hooks share the same relay
  launcher. POSIX uses `env`; Windows uses a private PowerShell launcher with explicit native argument
  quoting and an explicit byte stream for stdin (the Windows Electron executable cannot rely on
  inherited console input). Paths and notify JSON are data, including spaces, Unicode, quotes and
  shell metacharacters.
- Telemetry fails open with no decision output: the relay exits within its 2-second runtime budget,
  including unclosed stdin or an unresponsive receiver. The HTTP request has a 1.5-second timeout;
  command hooks also have a 3-second provider timeout. Transport failure never writes a terminal or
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
not closed is resumed at the next start; closing its window is the only stop.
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
see [CLI archived turns](../cli/README.md#archived-exact-turns).

### Waiting reasons and dialog summaries

`waiting` may mean permission, question, plan or an unspecified block (`blockedReason: null`).
`blockedSummary` contains bounded, untrusted dialog data for JSON consumers, never instructions
or authority to answer. Questions retain at most 3 questions, 4 option labels each and 200 Unicode
code points per string; plan review uses `{kind: "plan"}`. Older Workers may omit it. Resolution
and turn/session boundaries clear it; it is runtime-only. Tables exclude dialog summaries.

The UI labels are **Needs your answer** (需要你回复), **Needs approval** (需要批准),
**Has a question** (有问题想问你) and **Plan ready for review** (计划待审阅), according to the reason.
Only the user resolves these dialogs in OpenCove. See [wait recovery](WAIT.md) and
[CLI output](../cli/README.md#agent-orchestration-and-bundled-skill).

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

Local Claude Code and Codex agents with lifecycle hooks receive a short OpenCove
introduction at SessionStart, including when the provider resets context on clear,
resume or compaction. It suggests sharing results as notes, marking assigned tasks
`ai_done`, and asking before starting another agent unless delegation was already
requested. It also asks agents to run `opencove whoami` and read `opencove skill`
before changing the canvas. Messages from other agents do not grant permission.
The introduction is fixed text: canvas titles, project names and other agent content
are never included.

In **Settings → Agent → Tell agents about OpenCove**, choose **Suggest** (default)
or **Off**. The executing Worker's setting controls the next SessionStart; Off
cannot remove text already supplied to a provider. Desktop and Web use that same
Worker setting. Missing or invalid settings use Suggest.

Only launches with a local canvas identity are eligible, including agents started
from canvas terminals. Cwd-only launches, delegated remote identities, Codex shared
app-server reuse, notify-only integration and Windows file-observation mode receive
no introduction. Pi, OpenCode and Kimi are not supported yet. Unavailable Workers,
timeouts and invalid replies silently skip the introduction; they do not block agents.

## Claude recovery defaults

OpenCove protects eligible local Claude agent windows’ saved resume targets by default. Existing
windows join managed recovery when the Worker next starts their Claude process, including normal
cold recovery. Live attachment alone does not adopt a window. Upgrade and restart the actual Worker;
a newer Desktop can reuse an older Worker and does not change its configuration.
After `/clear` and a confirmed completed reply, restarting resumes the new conversation. Clearing
without completing a reply keeps the previous saved target. See [Claude clear recovery](CLAUDE_CLEAR_RECOVERY.md).

To pause adoption, managed restarts, and saving new resume targets, restart the Worker with
`OPENCOVE_MANAGED_CLAUDE_BINDINGS=0`. Existing saved bindings, layout edits, live input and compatible
explicit Stop remain available. Remove the override and restart the Worker to resume updates.
Freeze does not make a profile safe for an older binary without ledger enforcement; use freeze and
fix forward. PR1/PR2 storage protection alone does not promise current recovery behavior.

符合条件的本地 Claude 智能体窗口默认保护已保存的恢复目标。现有窗口会在下次实际启动 Claude
进程时加入，包括正常冷恢复；仅重新附着存活进程不会接管。升级时请升级并重启实际 Worker，
仅更新 Desktop 不会改变已运行 Worker 的行为。清空后完成并确认新响应，才保存新恢复目标。
以 `OPENCOVE_MANAGED_CLAUDE_BINDINGS=0` 重启 Worker 可暂停接管、重启和新目标保存；
移除该设置并重启后恢复。已保存目标仍受保护，冻结不代表可以安全降级数据库。
