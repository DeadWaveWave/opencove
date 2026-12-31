# Control Surface

Control Surface 是 OpenCove 对外能力入口。Desktop、CLI、Web UI 和 remote worker 都通过同一套 command / query / event contracts 调用业务能力。

## Contract Shape

- `Query`：只读查询，不写 durable truth，不启动长期运行的 runtime。
- `Command`：表达会产生副作用的用户或 client 意图。
- `Event`：推送状态变化、sync、PTY output 或控制事件。

所有请求和响应必须是可序列化 JSON。边界输入必须 runtime validate，错误必须返回稳定的 `AppErrorDescriptor`。

## Transport

当前实现包含：

- Desktop IPC：Renderer 通过 preload 白名单调用 Main。
- HTTP `/invoke`：Worker Control Surface 的 command / query 调用。
- HTTP `/events`：server-sent event stream；`format=cli-v1&stream=agent` 的可恢复只读表示见 [CLI event stream v1](../cli/EVENT_STREAM_PROTOCOL.md)。
- WebSocket `/pty`：PTY attach、input、resize、controller-bound Agent re-exec、role/control event。
- Worker Web access listener：同源 Full Web Canvas、debug shell、cookie auth 与上述 HTTP/WS routes。

Transport 只做鉴权、校验、mapping 和连接生命周期；业务 owner 仍在 context application/usecase、runtime manager 或 topology store。

### Protocol Header And Operation Introspection

Authenticated HTTP `/invoke` callers may send `x-opencove-protocol` equal to the decimal
`CONTROL_SURFACE_PROTOCOL_VERSION`. A present, unequal value returns the normal HTTP 200
error envelope with `common.protocol_incompatible` and params `{ client, server }` (the
received header string and server version number), before operation dispatch or persistence
access. Missing headers retain existing behavior. Desktop IPC is unaffected.

#### Versions of the two sides

A release works with peers of its own minor version and the two before it; the policy, its one
number and its check are in [Compatibility expiry](../development/COMPATIBILITY_EXPIRY.md#0-支持政策).

A Worker that is too old is refused before any work, by the version that it reports. The refusal is
`common.protocol_incompatible` with `details` `{ reason: "worker_too_old", worker, workerVersion,
ownVersion, oldestVersion }`; `worker` is null for the Worker on this computer, and `workerVersion` is
null when it names no version. One function makes it (`src/shared/compat/peerVersion.ts`), and one
writes its text (`src/shared/errors/workerTooOldError.ts`); a window gets these details through
`toRendererAppErrorDescriptor` and shows the translated text, as the startup dialog does. It is asked where a Worker is first met:

| Who | Where | Source of the version |
| --- | --- | --- |
| Desktop, local Worker | `localWorkerManager.ts` when it reuses a running Worker or loses a start race, and `homeWorkerEndpointResolver.ts` | the connection file of a Worker that is alive |
| Desktop, remote Home | `homeWorkerEndpointResolver.ts` | `system.capabilities` |
| Home, remote endpoint | `resolveRemoteEndpointConnection` in `controlSurfaceHttpRuntime.ts`, the only way from Home to another Worker | `system.capabilities` |
| CLI | `requireSupportedWorker` in `src/app/cli/core/supportedWorker.ts`, before the command starts | the connection file, else `system.capabilities` |

The two rows with `system.capabilities` share `createSupportedWorkerGate`: a good answer holds for a
minute, a refusal is never remembered, so an updated Worker is usable at once. A Worker that cannot be
asked is not usable either and gives `worker.unavailable`; a new terminal stream gives this question the
time that its socket has. The endpoint overview shows the refusal as `version_mismatch` with the
descriptor in `error`. `session.prepareOrRevive` gives it for every window of such a Worker: the
descriptor in `refusal`, its English text in `lastError` and no `recoveryIssue`. A start without an answer
is told the same way, with `recoveryIssue: "session_unconfirmed"`. `opencove worker status`
and `worker stop` are not checked, so that an old Worker can be stopped.

Every client sends its own version, which no Worker acts on yet; a Worker may refuse clients that are too
old from 0.10.0 on. Requests and event streams carry the header `x-opencove-client-version`, a browser
`EventSource` the query field `clientVersion`, and a PTY stream `hello.client.version`. Older Workers
ignore all three. `src/shared/contracts/controlSurface/clientVersion.ts` owns the names; a new client
takes them from there.

`system.capabilities.features.operationRegistry` is `true`. The read-scope schema query
`system.operations` accepts `{}` and returns `{ protocolVersion, operations }`, sorted by id.
Each entry contains `id`, `kind`, `scope`, `availability`, `contract` and `summary`. Only
operations actually registered in this runtime are listed, including conditional
Desktop-managed Worker, managed-runtime and debug registrations when present. Metadata is
not authorization; existing transport and handler authority checks remain in force.

The read-scope schema query `system.operation.describe` accepts `{ id: string }` and returns
that metadata plus `inputSchema` and `errors`. Schema inputs use
`z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' })`, computed lazily and
cached by id within the runtime. Every operation has a schema; the schema of one that takes no
input accepts any payload and says so in its `description`. `errors` are the registry's declared
non-common codes, not an exhaustive transport-error catalog. Unknown or unregistered ids return
`common.invalid_input` with a diagnostic message.
The actual handler map owns availability; the schema cache is derived, non-durable state.

A request that the schema refuses is answered with one issue per wrong field:
`error.details.issues[]` holds `path`, `code`, `message` and what the field takes (`expected`,
`values`, `allowedKeys`), and `error.debugMessage` lists the first three. Issues never hold the
refused value. An unknown key comes alone, with the closest allowed key, because a misspelled key also
leaves the right one missing. The CLI checks payloads with the same function
(`operations/inputIssues.ts`). The code is `common.invalid_input` unless the operation declares
`invalidInputCode`: older callers branch on `plugin.operation_failed`, `common.unavailable` or
`worker.unavailable` for some operations, so a new operation should not declare one.

`normalize` runs after the schema and before the handler, so what it refuses is refused input too.
`registerOperation` answers a plain `Error` of it with the same code and one issue at the root
(`path: []`, `code: "custom"`, the sentence as `message`). It adds that issue as well to a refusal
that has a code other than `common.invalid_input` and no details (`plugin.operation_failed`), and
leaves one with details of its own as it is. The CLI exits with 2 for the code `common.invalid_input`
and for any error with `details.issues`. An error of another class (`TypeError`) is a fault of the
check, not a refusal: it is answered as any other exception, as described below.

A new handler does not answer `common.invalid_input` for what it finds (not found, wrong state,
conflict), so that the CLI exits with 1. Older handlers that do so keep the code, because callers read
it, and may use it only before they change anything. The default code of a handler cannot be
`common.invalid_input`: a failure that nobody foresaw is not the fault of the input, and the type of
`registerOperation` refuses it.

A handler answers a known failure with an application error. For any other exception the caller gets
the handler's default code, and `invoke` writes one `[opencove] unexpected operation error` line to
stderr with the operation id, that code and the error's name, `code`, `errno` and `syscall`. The line
never holds the message or the payload: either can carry paths, prompts or credentials. The abort of a
request whose caller left is no failure and writes none. A managed SSH Worker keeps the line in
`managed-worker.log`.

A terminal that could not be started is an answer (`terminal.spawn_failed`), so its reason has a line
of its own, `[opencove] terminal.spawn_failed` (`terminalSpawnFailureLog.ts`): the stage, the same
fields of the error and the fixed reason of the PTY host. An error on its way there may hold the
command and its environment: where it must not travel on, `PrivateSpawnError` keeps these fields only.

The same fields also go to `logs/runtime-diagnostics.log` in the data folder of the Worker
(`createRuntimeFailureLog`, events `unexpected-operation-error` and `terminal-spawn-failed`), which is
limited in size. The same failure is written there at most once in 60 seconds, and the next line says
in `suppressedCount` how many were left out. An issue report carries the file of the local Worker; the file
of another Worker stays on its machine.

Desktop main, the Worker and the PTY host outlive the reader of their output, so each calls
`surviveLostOutputReader()` at its start. Node reports a failed write to stdout or stderr as an
`error` event, which no `try/catch` sees and which ends a process that does not listen to it.

### File Content In Answers

`filesystem.readFileBytes` and `filesystem.readFileBytesInMount` are the only operations whose result
holds raw bytes (`FILE_BYTES_OPERATIONS` in `shared/contracts/controlSurface/fileContent.ts`). JSON has
no bytes, so a transport encodes them (#999):

- A caller that sends `clientFeatures: { fileContentV1: true }` gets `{ "bytes": { "base64": "…" } }`. The
  Worker writes it in slices, so it neither holds the text of the whole file nor stops its terminals
  meanwhile. Home, Desktop, the Web client and the CLI ask for it and hand on a `Uint8Array`.
- Any other caller gets the earlier form, one key per byte (`{ "bytes": { "0": 137, "1": 80 } }`): about
  13 times the file, and above about 36 MB more text than the runtime can build (compatibility path
  `file-content-without-feature`).
- A file above 256 MiB is refused before it is read: `filesystem.read_file_bytes_failed` with
  `params.reason: "too_large"`.

What `opencove api call` prints does not depend on the form that crossed the line: base64 with `--bytes
base64`, else one key per byte and a line on stderr that this will change (compatibility path
`api-call-bytes-by-key`). See [CLI output](../cli/OUTPUT.md#bytes-of-a-file).

A handler returns a `Uint8Array` and never encodes it. `registerOperation` refuses, by type, a result that
holds bytes when its operation is not listed; a result typed `unknown` is not seen by that check. An input
cannot hold bytes, because they have no JSON Schema.

**Time limit.** One Worker waits 15 s for another, and so does Desktop Main for its Worker. The limit covers
the whole request, except for the reads of file content (the two above, `filesystem.readFileText` and
`filesystem.readFileTextInMount`): there it counts from the last data that arrived, because the size of the
file decides how long the answer takes. A Worker that sends nothing is reported after the same 15 s. Between
the first caller and the Worker that has the file stands Home: while the file arrives there, it writes a
blank before its own answer about once a second, for callers that send `fileContentV1: true`. JSON
ignores the blanks. A read in a mount ends when its caller leaves, and so does its request to the other
Worker.

**A lost answer.** Every change to a terminal, a session, files or Git that Home asks another Worker for
goes through `invokeRemoteWorker`, so one place decides what a missing answer means. When time runs out,
the connection breaks or the answer cannot be read, the change may have been made, and the error carries
`details: { outcome: "unknown", lostAnswer: "home_to_worker" }` (`shared/errors/unknownOutcome.ts`), for
terminals, sessions, files and Git alike. It carries no mark only when the change certainly was not sent:
the endpoint has no address, or the connection was refused. A command that is the same done twice
(`workspace.approveRoot`) needs no mark, and what goes over the terminal stream (input, size) is no
request and has no answer to lose. The restart of an agent inside a terminal does have one: a client that
sent it and gets no result treats it as a command without a clear answer
(`TerminalAgentReexecResultCoordinator.request`). Home asks another Worker with the same function and passes
a lost answer on as the status `unanswered`; a client that does not know this status waits until its own time
runs out.

- The code is `worker.unavailable`, because the callers of terminals and sessions decide on it. A file,
  Git or GitHub operation in a mount that ran out of time has its own code, `worker.request_timeout`, with
  `details.reason: "read_timeout"` for a query.
- `lostAnswer` tells a caller whether it may ask again. The CLI sets `cli_to_home` for an answer lost
  between it and Home. Home recognises a restart by its `attemptId`, so that one can be repeated; Home does
  not send the identity on, so a repeat after `home_to_worker` could start a command twice. Home keeps the
  error of such an attempt and answers a repeat with it (`TerminalReplacements`).
- A function that shortens an error keeps the mark (`publicTerminalSpawnError`,
  `toRendererAppErrorDescriptor`, which passes `outcome` alone).

Desktop Main starts its own 15 s before Home starts its, so in the Desktop window Main speaks first. A
command without a clear answer is a `RendererTransportError`, which has no code because nothing proves what
became of it. Its text is English, for logs: a window shows the translated sentence for a change without a
clear answer (`unansweredRequestMessageKey`), as it does for `worker.unavailable` with the mark. A query
never gets that sentence, because it changed nothing: it ends with `worker.request_timeout` when time ran
out, else with `worker.unavailable`. The Web client follows the same rule for an answer that cannot be read
and for a connection that breaks; a browser does not say whether the connection was refused, so a command
that could not be sent counts as one without a clear answer there.

### Runtime And Listener Lifecycle

Desktop 管理的本机 Worker 把长期运行的 `ControlSurfaceRuntime` 与 HTTP listen socket 分开：

- private listener 在 Worker 生命周期内保持稳定，只绑定 loopback，并写入连接文件；
- Web listener 由独立的 Web access runtime 管理，可按 Settings 配置 prepare、activate、drain 或 rollback；
- private/Web listener 始终委派给同一套 handlers、`PtyStreamService`、Hub、presentation 与 recovery owners；
- listener stop/drain 只释放该 listener generation 的 transport 资源，不能 dispose Control Surface runtime 或 PTY。

Web enable、port、LAN 和 password 变化不构成 Worker restart boundary。候选 listener 先完成绑定与验证，再原子持久化并激活；失败保留旧 listener 和旧 durable config。完整契约见
`docs/runtime/WORKER_WEB_ACCESS_LIFECYCLE.md`。

本地 Worker 连接文件是 private listener 的运行时发现文件，不是 durable truth。连接文件必须写入
`appVersion`、`startedBy`（`cli`、`desktop` 或 `managed`）、pid、host、port 和 token。Desktop 只允许复用
`startedBy: "desktop"` 且 `appVersion` 等于当前 Desktop 的 Worker；缺失或不一致表示
升级后旧 Worker 仍存活，必须重启并重写连接文件。CLI-started/remote Worker 的版本
不必相同：太旧的按“Versions of the two sides”拒绝，其余再看 `system.capabilities.protocolVersion`
和能力标记，Desktop 不自动接管用户显式管理的 Worker。`managed` 是托管部署（managed runtime）启动的 Worker：Desktop 不复用它，
`opencove worker stop` 不带 `--force` 时拒绝停止它。

## Authentication

当前鉴权路径：

- private/programmatic 调用：`Authorization: Bearer <token>`。
- Browser loopback/tunnel：private listener 签发一次性 ticket，Web listener 的 `/auth/claim` 换 cookie session。
- LAN Web UI：Web listener 的 `/auth/login` 使用 Web UI password 换 cookie session。

Worker private listener 始终绑定 loopback；只有 Web listener 可以显式暴露到 LAN，并且必须启用密码或等价安全门禁。Web access 配置 command 只接受 private bearer authority。Disable、password change 或 LAN tightening 会撤销对应 Web listener/session/socket；不得撤销 private listener 上的 Desktop/CLI bearer client 或终端 session。

## Current Operation Groups

Core system:

- `system.capabilities`
- `system.operations`
- `system.operation.describe`
- `system.ping`
- `system.homeDirectory`

Desktop-managed local Worker administration（private bearer only）：

- `worker.config.get`
- `worker.config.set`
- `worker.webAccess.setSettings`
- `worker.webAccess.setSecurity`

Worker process stop（owner bearer only，仅 Worker 进程注册）：

- `worker.shutdown`

`worker.shutdown`（`availability: worker-process`）让 Worker 走自己的 disposal 路径（drain、checkpoint
flush、连接文件与 lock metadata 清理、owner lock 释放），与 `SIGINT` 退出留下的状态一致。它存在的原因是
Windows 没有协作信号：`SIGTERM` 即 `TerminateProcess`，disposal 不会运行。只有 profile 连接文件里的
owner bearer 可以调用，另外只有一种调用者：Operator 级别、且用户的 `agentWorkerAccess` 设置开启（默认开启）时的
agent session grant。HTTP admission 对所有 `worker.*` 只放行 private bearer 和 grant policy 已放行的 session
grant（拒绝 Web cookie session、query token 与 Web listener），handler 再拒绝任何不是这两者到达的进程内调用，
插件 host 请求面不含它。Desktop main 进程内的 control surface 不注册它；`--managed-runtime` 的 Worker 也不注册它，托管运行时只通过需要 lease 且拒绝活动工作的 `worker.maintenance.stop` 停止。
Handler 先返回确认，再用 `setImmediate` 请求 disposal，让确认先 flush。`opencove worker stop` 先发送它并
等待 pid 退出（等待上限由 Worker 自己的 drain/watchdog 常量推导，即 `LOCAL_WORKER_STOP_TIMEOUT_MS`）；只有请求无法送达、被拒绝或超时未退出才回退到信号。`--force` 仍保持原有时限：请求后只等原信号路径的 5 秒，再 `SIGTERM`，再 `SIGKILL`。它不改变 `worker stop` 对启动者归属的检查。

Topology:

- `endpoint.list`
- `endpoint.sshConfigHosts`
- `endpoint.register`
- `endpoint.registerManagedSsh`
- `endpoint.updateManagedSsh`
- `endpoint.remove`
- `endpoint.overview.list`
- `endpoint.prepare`
- `endpoint.repair`
- `endpoint.ping`
- `endpoint.homeDirectory`
- `endpoint.readDirectory`
- `mount.list`
- `mount.create`
- `mount.remove`
- `mount.promote`
- `mountTarget.resolve`

Filesystem:

- `filesystem.*`
- `filesystem.*InMount`

Sessions and PTY:

- `session.list`
- `session.snapshot`
- `session.presentationSnapshot`
- `session.terminalAgentActivity.list`
- `session.prepareOrRevive`
- `session.spawnTerminal`
- `session.launchAgent`
- `session.launchAgentInMount`
- `session.kill`
- `pty.spawn`
- `pty.spawnInMount`
- `pty.listProfiles`

`session.prepareOrRevive` is also the sole owner of the internal terminal recovery admission scope.
Normal spawn operations require a successful Worker startup scan; they can create independent
sessions while persisted runtime nodes are still reconciling or have failed recovery. Incomplete or
failed startup and shutdown retain the stable `terminal.runtime_not_ready` error. After scan failure,
explicit reconciliation may reopen only its own workspace. The recovery scope is runtime-only and
is never accepted as client payload.

PTY resize results distinguish verified `accepted`, non-failing `accepted_unverified`, and
`runtime_failed`. Only verified applied geometry may advance canonical presentation state; an
unverified ConPTY resize never promotes requested rows/columns into an acknowledgement.

其中 `session.launchAgent` 和 `session.spawnTerminal` 是通用 intent：当 payload 通过 `spaceId` 命中一个 mount-aware Space 时，handler 会先解析该 Space 的 mount 上下文，再内部委派到 `session.launchAgentInMount` 或 `pty.spawnInMount`。

Canvas node control:

- `node.list`
- `node.get`
- `node.create`
- `node.update`
- `node.delete`
- `canvas.focus`

`node.delete`, `node.move` and `node.update` name their targets by ID only. Rule: when the write
commits, every target must still match what the caller selected it by; a target that no longer
matches is not written and is reported. The caller states it with optional fields, all checked by
the Worker on the same snapshot the write commits on (re-checked on every compare-and-set replay):
`expectedKinds` (the kinds), `expectedState` (the state in the `--state` words of the node's kind,
read as `node.list` reports it, terminal runs included), `expectedTitles` (exact title, any case)
and `expectedSpaceIds` (the Spaces; `null` is the root canvas). The CLI's filters and the Worker's
check share one reader and one title comparison (`src/shared/contracts/dto/nodeTargetMatch.ts`). A
target that no longer matches is refused with `node.unsupported_operation` and
`details.reason` `unexpected_kind`, `unexpected_space`, `unexpected_state` or `unexpected_title`
(checked in that order; `details` carry `nodeId`, `kind`, and the current and expected values): a
move or an update then changes nothing, a one-node delete changes nothing, and a delete of several
nodes reports that target as a failed row (`It was not deleted.`) and removes the others.

Project, workspace, sync, worktree and integrations are also exposed through dedicated handlers where implemented.

## Topology And Mounts

Worker endpoints and mounts are managed by the topology store:

- `worker-topology.json` stores remote endpoints and mounts.
- `worker-endpoint-secrets.json` stores endpoint tokens separately.
- The local endpoint is implicit and always identified as `local`.

Managed SSH remains a topology-level endpoint record. `endpoint.prepare` / `endpoint.repair`
quickly return an accepted overview in the existing HTTP 200 `/invoke` envelope, rather than
holding the request open through installation. `ManagedSshEndpointOperationOwner` owns one active
operation per endpoint: exact intent duplicates join; incompatible intents fail closed with
`endpoint.operation_in_progress`. The preparation port owns SSH I/O and tunnel resources, not
admission. Cold preparation runs direct SSH probe-first bootstrap before opening the local tunnel;
a matching healthy warm tunnel is reused. Connection resolution is read-only: it returns only a
matching prepared route and never starts or retries SSH resources. Cold, failed, or replaced routes
require explicit `endpoint.prepare` / `endpoint.repair`, including after Home Worker restart.
Browse flows resolve through `endpoint.homeDirectory` and `endpoint.readDirectory` on the target Worker.

An overview's optional `operation` is runtime-only: `operationId`, positive `revision`, `kind`,
`phase`, `startedAt`, and `updatedAt`. Missing operation is equivalent to null for older clients.
Only forward phases increase revision; timestamps are diagnostic, not ordering authority. Active
operations project `connecting`, `canBrowse=false`, empty technical details and `show_details`,
without capability probes. Settlement removes the operation and restores terminal health.
This monitor does not write topology/SQLite, increment durable sync revisions, or publish `/events`.

Each renderer has one `EndpointOverviewProjectionOwner` in topology renderer presentation, composed
by AppShell's `EndpointOverviewProvider`. It owns only renderer-local projection, not Worker operation
authority; the Control Surface port remains injected at the app boundary. Settings, Wizard, Mount Manager and Picker bind active consumers of
that shared projection. It serializes `endpoint.overview.list` queries, fences pre-acceptance and
pre-mutation responses, and polls 500ms after query settlement only while consumers and an active
operation exist. Observation failure preserves the previous operation and retries observation,
never installation. Closing a window releases its consumer, not the Worker operation; reopening
queries current truth. Picker loads the intended/home directory once per open generation when
browsing becomes possible. Progress is localized and indeterminate; reduced-motion disables the
spinner without hiding the named progressbar or polite status.

Bootstrap progress markers have an exact versioned allowlist and are display signals only.
Managed SSH opts into 256 KiB per-stream diagnostic capture while command observers receive all
chunks; other process callers keep the unlimited default. Active UI suppresses transient tunnel
noise. Terminal details strip control/progress markers, redact credentials, deduplicate channel
refusals, and cap output at three bounded lines. Lifecycle diagnostics allowlist operation
correlation/phase/elapsed/failure fields and never write credentials, arguments or scripts.
`endpoint.sshConfigHosts` is a read-only projection of the current user's SSH configuration. Its
domain parser has no filesystem/runtime dependencies, while the Main boundary exclusively owns
bounded file and `Include` reads. It returns concrete `Host` aliases for preview only; importing
still uses `endpoint.registerManagedSsh`, and the stored host remains the alias so OpenSSH owns
effective `HostName`, `User`, `Port`, identity, and proxy resolution.
`endpoint.updateManagedSsh` validates the complete replacement configuration before side effects,
fences operation admission, cancels/drains local SSH execution, stops the previous tunnel, revalidates the endpoint against the topology store's current state,
then commits the replacement through the store's serialized write queue before preparing the new
tunnel. Admission stays fenced through the durable mutation; an access read started before the
mutation cannot start stale work afterward. If stopping the previous tunnel succeeds but the durable write fails, the old durable
configuration remains authoritative even though its tunnel has already stopped; callers can
reconnect or repair it. Endpoint and credential identity plus concurrent mount bindings are
preserved. Callers must re-resolve endpoint connections after an update and must not cache the
runtime-only loopback port.

Interactive `endpoint.remove` callers must send the `expectedMountCount` from the overview they
presented so a concurrent binding change fails closed. The field remains optional for compatible
non-interactive callers; omitting it deliberately accepts and removes the current mount impact.

Mount-aware operations resolve `mountId` through `mountTarget.resolve`, enforce mount root scope, then route to the correct endpoint.

对仅持有 `spaceId` 的 session/node-control 调用，当前也复用同一套 Space mount 解析规则：优先以 `targetMountId` 为 authority，必要时从兼容性的 `directoryPath` 推断并修复旧 Space 绑定，然后再决定是否进入 mount-aware 路由。

## Architectural Boundary

Control Surface is a facade, not the durable owner:

- Workspace state belongs to workspace persistence/usecases.
- Files belong to filesystem providers guarded by approved roots and mount root.
- PTY/session runtime belongs to Worker runtime and stream hub.
- Endpoint/mount registry belongs to topology store.

Current code has some handlers that directly orchestrate persistence/topology because those stores are boundary owners. New feature logic should still be placed in context application/usecase first, then exposed through Control Surface.

## Adding A Capability

1. Identify the state owner and durable truth; implement side effects in the existing usecase/owner.
2. Add one definition in `shared/contracts/controlSurface/operations/domains/<prefix>.ts` and include
   it in `registry.ts`. Declare `id`, `kind`, `scope`, `availability`, a short summary and non-common
   error codes. An operation without input uses `noInput`.
3. Use two stages: `input` describes only wire shape and must pass
   `z.toJSONSchema(input, { io: 'input', unrepresentable: 'throw' })`. Do not use refine, transform,
   superRefine, preprocess or custom types. Pure `normalize` owns trimming, defaults, truncation,
   cross-field rules, enum fallbacks and URI checks; reject with `common.invalid_input`.
   What an operation accepts, including its permissive fields, only changes in a versioned change.
4. Register schema operations through Main's `registerOperation` with a result of plain JSON values
   (for bytes see [File Content In Answers](#file-content-in-answers)); retain handler authorization,
   lifecycle fences and default error codes. Registry metadata does not grant authorization.
5. Add strict export and real composition registration tests before adding CLI/IPC/Web mappings, and
   valid payloads for the operation to `operationInputContract.cases.ts`. The contract test changes one
   field at a time and records what the operation accepts, the normalized value and the refusal code in
   `__snapshots__/operationInputs/<domain>.txt`; a changed line there is a changed contract. It also
   requires every schema refusal to name the changed field, and fails for a new operation without a
   case. Output schemas are outside the registry.

Renderer / Preload layers may only `import type` from operations and must not import `zod` at
runtime. `architecture.rendererNoOperationRuntime` enforces this boundary, including subpaths.

## Verification Anchors

- `tests/contract/controlSurface/operationInputContract.spec.ts`
- `tests/contract/controlSurface/controlSurfaceHttpServer.managedSshOperations.spec.ts`
- `tests/unit/contexts/managedSshEndpointOperationOwner.spec.ts`
- `tests/unit/contexts/endpointOverviewProjectionOwner.spec.ts`
- `tests/e2e/settings.managed-ssh-cold-bootstrap-progress.spec.ts`
- `tests/e2e/remote-directory-picker.managed-ssh-progress.spec.ts`
- `tests/contract/controlSurface/controlSurfaceHttpServer.multiEndpoint.controlPlane.spec.ts`
- `tests/contract/controlSurface/controlSurfaceHttpServer.multiEndpoint.ptyProxy.spec.ts`
- `tests/contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.integration.spec.ts`
- `tests/contract/controlSurface/controlSurfaceHttpServer.sessionPrepareOrRevive.spec.ts`

## Agent runtime queries and events

`agent.get` and `agent.list` expose the executing Worker’s decided run state with read scope.
`agent.list` returns an epoch/sequence watermark for the separate agent runtime stream on `/events`.
See [Agent run state](../agent/RUN_STATE.md) for input fields, filters, retention, resynchronization
and mounted-session compatibility. Runtime sequences are independent of durable app-state revisions.

### Session grant authentication

`SessionGrantRegistry` defines Worker-local, 256-bit random credentials with SHA-256-only
storage and constant-time digest comparison. Its owner must supply authoritative session
liveness. `requestAuth` accepts an injected registry and represents successful verification as
`{ kind: 'session-grant', grant }`. An invalid explicit bearer does not fall back to a cookie.

A session grant is a guardrail for agents running as the same OS user, not an OS sandbox:
grants prevent mistakes by cooperating agents, and a process running as the same OS user can
reach around them. It prevents prompt-injected or confused agents from using the documented API
to make decisions that belong to a human. At the Collaborator level a grant writes only in its
own project and ends or restarts only sessions its creation tree started
(`grantTargetGuard.ts`).

#### Operation classes and agent control levels

The canvas owner's guide to these rules is [Agent access](../cli/AGENT_ACCESS.md).

Every registered operation has exactly one class in `http/operationClasses.ts`
(`OPERATION_CLASSES`, a `Record` over the operation ID union: a new operation without a class fails
`pnpm check`; an unregistered ID is `internal`). When unsure, the stricter class is chosen.

| Class | Meaning | Examples |
| --- | --- | --- |
| `read` | Queries that change nothing | `node.list`, `agent.get`, `filesystem.readFileText`, `activity.list` |
| `canvas` | Create, change or remove canvas content | `node.create/update/delete`, `note.*`, `space.*`, `canvas.focus` |
| `runtime` | Processes, files and Git | `session.launchAgent`, `session.kill`, `filesystem.writeFileText`, `gitWorktree.*`, `worktree.*` |
| `coordinate` | Work between agents | `agent.prompt`, `task.claim`, `task.release` |
| `configure` | What a person configures in the GUI | `plugin.install/uninstall`, `plugin.git.install/check`, `plugin.discover`, `plugin.repository.details`, `plugin.preferences.set`, `plugin.storage.set`, `plugin.command.run`, `plugin.window.open`; constrained (see below): `plugin.setEnabled`, `plugin.install`, `plugin.git.install/update/apply`, `plugin.reload`, `plugin.rollback` |
| `human` | Decisions about the installation | `project.add`, `workspace.approveRoot`, `workspace.allocateProjectPlaceholder`, `mount.*` writes, `endpoint.*` writes and `endpoint.readDirectory`, `worker.*` except maintenance, `auth.*`, `session.writeNode` |
| `internal` | OpenCove's own plumbing | `sync.*` writes, `sync.state`, `sync.readWorkspaceStateRaw`, `worker.maintenance.*`, `pty.debugCrashHost`, `session.cleanupUnreferenced`, agent state watchers, `session.prepareOrRevive`, `workspace.ensureDirectory`, `plugin.invoke`, `plugin.host.request`, `plugin.sidebar.items`, `plugin.view.open` |

The person chooses the **agent control level** in Settings → Agent → Permissions → Agent control
(setting `agentControlLevel`):

- `collaborator`: `read`, `canvas`, `runtime` and `coordinate`. This is exactly the policy before
  levels existed (`s1d-v5`); every decision is pinned per operation in
  `tests/contract/controlSurface/__snapshots__/sessionGrantDecisions.collaborator.json`.
- `operator`: also `configure` and `human`: every operation a person can call.
- `internal` is never available to a session grant, at any level.

The operations whose decision depends on the level are the `configure` and `human` operations and
the constrained ones below; an Operator-level grant may also write every setting, including
`agentControlLevel`. What an agent must not decide for the person is therefore no setting: whether the
person answered the one-time notice about the level is kept in the storage of the desktop window
(`agentAccessNoticeStore.ts`), which no operation reaches.

**Plugin code starts only by a person or an Operator-level grant.** A plugin backend runs
unsandboxed and starts with the Worker, so making new plugin code run needs `mayStartCode`. Whether
a call does that depends on its input and the plugin's state, so it is a constraint
(`SESSION_GRANT_CONSTRAINTS`, `http/sessionGrantPluginPolicy.ts`), not a class. The handlers pass
`PluginCodeAuthority` into the installation transaction, which judges the plugin's state there
(`PluginCodeStartRefusedError`), so the state cannot change between check and publish. Bearer,
Desktop, Web and Operator-level callers have `mayStartCode: true`; any other grant has it false, and
its refusal is `operationClass: configure`, `requires: operator_level`. Plugin host calls made by
an enabled plugin are not re-checked against the grant that ran its command.

A preview is the one way a disabled plugin's backend starts, so a preview view is refused in the
same transaction for a caller without `mayStartCode`, and `plugin.view.open` is `internal`: only
an OpenCove window mounts a plugin view. An agent opens a plugin window with `plugin.window.open`,
which needs the plugin enabled.

Installing or updating from Git with a build step runs the repository's build script once in the
Worker, as a command in a terminal would run; it needs `mayStartCode`, and a refusal comes before
anything is cloned.

Every install defaults to `operator` until a level is chosen in Settings, whether or not its saved
settings predate the key; an invalid value never widens authority and resolves to `collaborator`.

**Scoping.** The level reaches a grant only when its session hosts an agent at request time on the
Worker that owns the canvas: the grant's node is an agent node, or a terminal node with a live
observed agent (`working`, `waiting` or `idle` in the Worker's agent run registry). A plain shell
terminal, a standalone session (`nodeId: null`) and a delegated grant are always `collaborator`, so a
script a person runs in a canvas terminal does not inherit Operator. `http/sessionGrantControlLevel.ts`
owns the one resolution function, `(grant, settings, runtime facts) → level`. HTTP admission
reads the saved setting and the runtime facts on every request whose decision can depend on the
level (`configure` operations, `system.whoami`, `system.operations`, `system.operation.describe`), so
turning the level down applies to the next call; any read failure resolves to `collaborator`.
Internal `controlSurface.invoke` without a resolved level uses `collaborator`.

`http/sessionGrantPolicy.ts` derives each rule from class + level + the per-operation constraints
(launch fields, prompt rules, task identity, `node.create` admission, runtime creation); no row is
decided by hand. Unknown IDs are denied. The Worker's own runtime (`worker.config.*`,
`worker.shutdown`, `worker.webAccess.*`, `auth.issueWebSessionTicket`) needs the Operator level and
the person's `agentWorkerAccess` setting (on by default; a grant may turn it off, never on); the
HTTP transport admits a grant there only after the policy did, never a Web session or a web-role
listener, and issues no ticket while Browser Access has a password. An `admin`-scoped operation is
reachable only as an Operator-level `configure` or `human` operation. Both HTTP admission and internal `controlSurface.invoke` apply the policy;
constrained checks run after validation and before execution. The read/interact tier remains a
ceiling, not an authorization heuristic. Use `api ops` and `api schema` inside OpenCove to inspect
current access; schema fields do not grant permission. `SESSION_GRANT_POLICY_VERSION` is `s2-v1`.

Adding an operation therefore takes one class entry (`OPERATION_CLASSES`) next to its registry
entry, plus a constraint entry only when the class decision alone is too wide.

Grant launches (`session.launchAgent`, `session.launchAgentInMount`) accept only target fields
(`spaceId` / `cwd` or `mountId` / `cwdUri`), `prompt`, `provider`, `model`, `agentFullAccess`, `cols`, `rows`.
Explicit `agentFullAccess` overrides saved permissions in either direction for one agent; omission
inherits Settings. `node.create` stores the optional boolean on the agent node, and relaunch,
resume and recovery resolve `node.agent.agentFullAccess ?? settings.agentFullAccess` without
changing Settings. `node.update` cannot change it. Existing nodes require no migration.
Explicit `env`, `executablePathOverride`, `resumeSessionId`,
`codexReuseRunningAppServer`, `mode` and unknown fields are refused, including null/false values.
Grant launches also refuse nonempty prompts whose trimmed text is a single whitespace-free token,
including ordinary words, because providers may dispatch them as commands. Describe the task in a sentence.
This check also applies to nested agent creation and runs before remote bearer forwarding.
The launch owner reads the user’s configured environment and resolves explicit Full Access over
the saved default. Home’s remote launch preparation preserves that resolved value and its saved
`codexReuseRunningAppServer` so the destination Worker cannot replace them with its own defaults.
Grant runtime admission remains local-only as described below. Trusted callers retain their
existing override behavior. This changes runtime policy only: no executable-rule impact on the
architecture harness dependency and API rules.

Launch responses and session listings describe the public command. Private process arguments
and environment transport, including WSL environment assignments, stay out of session metadata.
Home omits arguments from older Workers' WSL wrapper metadata when no public command is available.
Process failures retain their error code without returning private launch details.
Known application refusals retain their typed reason and fixed recovery guidance; arbitrary
process error payloads remain private for every caller.

Provider planners own argv safety for every caller: Codex uses `--`; Claude Code uses `--`
plus exact root-command/alias refusal and refuses dash-prefixed prompts (raw flag readers bypass parsing).
Pi refuses its package/config command names and leading `-`/`@`; it creates no prompt files.
OpenCode uses typed string options (attached for leading dashes); Kimi retains its required string value and full-access gate.
Accepted text is trimmed only at the edges; resume never replays it. UI preflight precedes task status changes and session replacement; Main enforces the same pure policy.
Grant launches and deliveries reject provider command prefixes, exit aliases, all `@` references and Codex `$name` skill mentions, including inline, quoted, escaped and linked candidates.
Claude Code prefixes are ! / # &, Codex/OpenCode/Pi ! /, and Kimi /; surrounding provider whitespace is inspected without rewriting the message.
Refusals occur before spawn/input/delivery records and retain editable text. UI callers keep composer semantics after argv admission.
These checks are not a live-composer literal guarantee: existing drafts, Claude bash mode and user-installed Pi input handlers are separate delivery-safety work (S1e).
See [initial prompt behavior](../agent/INITIAL_PROMPTS.md) for compatibility limits and recovery guidance.


#### Refusals

Policy refusals return `common.forbidden` (HTTP admission uses 403); the CLI exits 4 and never
suggests a broader credential. Invalid or revoked credentials return 401. `details` carries:

| Field | Values |
| --- | --- |
| `reason` | `operation_denied` (the operation is not available to this grant), `field_denied` (a constrained launch or prompt field), `canvas_unreachable` (delegated session, see D7), `agent_identity_mismatch` (task mutation without a caller node); target refusals (whose target it is, `GRANT_TARGET_REFUSAL_REASONS` in `src/shared/errors/grantTargetRefusal.ts`): `not_created_by_caller`, `project_mismatch`, `agent_identity_mismatch`, `not_current_holder` |
| `operationId` | The refused operation |
| `operationClass` | Its class (on `operation_denied`) |
| `requires` | Who can do it instead (on `operation_denied`): `operator_level` (a `configure` or `human` operation at `collaborator`), `person` (an `admin` operation of neither class, or an unregistered one), `opencove` (`internal` or unknown) |
| `field` | The refused field (on `field_denied`) |
| `message` | `<id> is not available to agent terminals: <reason>. Nothing was changed.` (`OpenCove terminals` when the caller is not positively running an agent, such as a person's plain shell) |

A `configure` or `human` refusal says the operation needs the Operator agent control level and that
a person can turn it on in Settings → Agent → Permissions → Agent control. When the person already chose
Operator but the caller is out of scope (plain terminal, delegated or standalone session), it says
the level applies only to an agent running on a canvas this Worker owns; a plain terminal is told
that it stays at Collaborator and that a person can do it in OpenCove or with their own CLI outside
OpenCove terminals.

`system.whoami` returns the actual tier and identity, never credentials. For grant callers it adds
`controlLevel` (the effective level for this caller and request) and `controlLevelSetting` (the
saved setting, `null` when unreadable). `system.operations` adds `policyVersion` and, per operation,
`class` and `access` (`allowed`, `denied`, `constrained`) at the caller's effective level, with
denial reasons and `rejectedFields` reasons for constrained launches. Grant calls to
`system.operation.describe` include the same access information and `policyVersion` beside the
full input schema. Inside OpenCove, CLI schema output keeps the schema and adds these access
annotations; schema fields alone do not authorize their use. Older Workers show unknown access.
Outside OpenCove, schema export stays offline without asserting caller permissions. The CLI
operation catalog reports `access: unknown` offline or with older Workers and omits `allowed`;
constrained operations also omit `allowed`.

#### Activity record

HTTP admission appends one JSON line per grant call that was refused (any class) or admitted as a
mutation (`canvas`, `runtime`, `coordinate`, `configure`) to `<userData>/grant-activity.jsonl`
(`http/grantActivityLog.ts`, owned by the Worker; no SQLite change). Each entry holds `at`,
`operationId`, `class`, `decision` (`allowed` or `denied`), `outcome` (allowed only: `ok`, `failed`,
`not_delivered`, or `unknown` for a failed call whose change may have been made; readers show a value
they do not know as it is),
`reason` (denied only), `level` (when the request resolved it), `dryRun: true` (when the request input carried `dryRun: true`, so the call only previewed and wrote nothing; read generically from the input, absent otherwise), the caller's `nodeId`, `sessionId`,
`projectId`, and `target`: only known id fields of the request (`nodeId`, `spaceId`, `pluginId`, …),
never prompt text, file contents or setting values. The file is capped at 1 MiB and rotates once
(`.1`). Writes are serialized and never fail a request. `activity.list` (`read`, `host` reach)
returns entries newest first with `limit` (default 50, max 500) and `nodeId` / `operationId` /
`decision` filters; the CLI is `opencove activity list`. It is a visibility aid, not a tamper-proof
audit log: any process running as the same OS user can edit or delete the file.

CLI environment credentials are paired with `OPENCOVE_CONTROL_URL`. An explicit `--endpoint`
requires `--token`; profile discovery never borrows an environment token. `pty attach` sends
Authorization in a header and requests viewer access, keeping tokens out of URLs.
These changes stay within the existing process and dependency boundaries: no executable-rule impact.

Invariants:

- **I1** A session grant never authorizes an unregistered or `internal` operation, and an
  `admin` operation only as an Operator-level `configure` or `human` operation for an agent on this Worker's
  canvas.
- **I2** A grant is valid only while its hosting session exists; kill/exit revokes it, including
  across hosting Worker restarts.
- **I3** Grant tokens are never logged or returned by operations, are stored only as hashes,
  and the full Worker bearer never reaches spawned processes.

Each hosting Worker creates one registry and supplies it to HTTP and PTY transports. Its local
PTY wrapper reserves a hashed credential before spawn and activates it only after successful session
registration. Pending/failed reservations cannot authenticate. Exit, kill and shutdown revoke grants
and close associated streams. `SessionRegistrationOwner` fences exit-before-registration and late
spawn completion after shutdown. The token exists in plaintext only in the temporary spawn environment.

A process can end before its spawn is registered: a busy Worker handles the PTY host's answer, output
and exit in one turn. Registration then rejects the session and installs no state for it, and the
caller gets `terminal.spawn_failed`. A caller that reads a session's result declares
`clientFeatures: { completedSpawnV1: true }`: the spawn operation answers with the ended session, whose
output and exit code the hub already holds, and passes the declaration on to a remote Worker. A Worker
that does not know the feature answers `terminal.spawn_failed`. Plugin operations declare it, so a
command that ends at once is a completed job (#947); `node.create` declares it for
terminals, so such a command leaves an exited terminal node instead of "nothing was created".

Canvas spawn identity comes from Worker workspace records or an authenticated new-node reservation.
`node.create` allocates its ID before launching and uses the same ID when committing the node. Trusted
UI launchers likewise supply their reserved node ID; existing node membership is resolved from Worker
records. Session grants cannot supply arbitrary canvas node IDs. Recovery carries the persisted node
identity in an in-process context. This context propagates across nested spawn operations, isolated
per asynchronous invocation. Caller environment variables never determine identity.

`node.create` accepts request-only `near: {nodeId, target}` (`reference-container` or `root-canvas`).
The workspace owner revalidates reference geometry and target identity before launch and on every CAS attempt;
frame, membership and ancestor growth share one creation write. Runtime launch is never replayed.
The terminal variant also accepts `replaces: <terminal node id>`, the terminal the new one takes the place of (a restart). While that replacement exists, no other terminal may replace the same one (`node.unsupported_operation`, `details.reason: "already_replaced"`, `details.replacedBy`), and nothing is started.
With `replaces` (and only with it) a caller may send `attemptId`, an opaque string of 1–128 characters it picks once per restart. The Worker keeps it with the replacement: a creation that names the same terminal and the same `attemptId` while both terminals exist starts nothing and answers with the earlier terminal as a normal `node.create` result (`pushed: []`, no `placement` or `warnings`) plus `repeated: true`; another or no `attemptId` is refused as above. A client whose answer was lost asks again with the same input and learns what its own request did.
CLI dispatch requires `nodeNearPlacementV1`, including raw API calls. Near does not change authenticated
creator identity, grants or remote routing; details: [near placement](../cli/CANVAS_NODE_CONTROL.md#near-placement-v1).

For remote mounts, the Home Worker forwards its resolved identity with the existing private Worker
bearer. The hosting Worker accepts this delegation only from bearer-authenticated callers, creates
its local session/grant binding, and injects its own private Control Surface URL. The Home Worker does
not mint or forward a grant token. This is a trust relationship between Workers possessing each other's
administrative bearer, not a new permission available to grant or cookie callers.

`/events` provides the Worker-wide revision stream. `/pty` grants permit viewer attach/detach only;
control, write, resize and agent reexec messages are refused. SSE and WebSocket connections subscribe
to revocation; SSE membership is removed synchronously and sockets are terminated. Pending HTTP
bodies and persistence preparation are followed by authoritative liveness checks before dispatch.
Project scoping remains a follow-up; a scope tier is not a project isolation boundary.

### Delegated sessions (D7)

A session whose grant is `delegated` runs on a Worker that does not own its canvas: Home forwarded
its project, Space and node IDs when it spawned the PTY on a remote Worker. The hosting Worker has
no reverse path to Home (managed SSH is `-L` only), so it can answer nothing true about those IDs.
D7 is the rule that such a session gets **explicit answers, never a misleading one**:

- Every operation declares a reach in `OPERATION_REACH`
  (`src/shared/contracts/controlSurface/operationReach.ts`): `canvas` (state owned by the canvas
  owner: projects, Spaces, nodes, notes, tasks, agents by node, sessions, mounts, plugin windows) or
  `host` (the Worker that serves the call). The table is a `Record` over the operation ID union, so
  a new operation without a declared reach fails `pnpm check`; an ID with no entry is `canvas`.
- A delegated grant is refused every `canvas` operation at each grant admission point (HTTP
  `/invoke`, internal invoke, operation introspection) and refused outright on both long-lived
  streams that take a grant: `/events` (all three forms) and the `/pty` WebSocket upgrade (403 with
  the same envelope, `operationId` `events` or `pty`). `hello` and `attach` there expose every agent's
  run state and any session's output on the Worker. The plugin lifecycle socket takes a view
  resource token, never a grant, and a delegated grant cannot open a plugin view. The refusal
  is a normal grant-policy refusal: `common.forbidden` with `details.reason: canvas_unreachable`,
  `details.operationId`, `details.message` and `details.hint`; the CLI exits 4. It is never
  `not_found`, and it is also what `system.operations` reports (`access: denied`). A denial the
  policy already gave (`operation_denied`) keeps its own reason.
- That Worker's own canvases are never reachable from such a session, even with explicit IDs.
- `host` operations stay: `system.*`, `filesystem.*` and `gitWorktree.*` without `InMount`,
  `integration.github.resolvePullRequests`, `pty.listProfiles`, `agent.listSessions`, the read-only
  `endpoint.*` and `plugin.*` queries. Every `session.*` operation is `canvas`, because it accepts
  node addresses and acts on canvas runtime.
- `system.whoami` reports `canvasReachable` for grant callers (`false` when delegated) and skips the
  lineage census for them. A delegated grant is always at the `collaborator` level.

Making canvas calls work from a remote session is a later design: they would go to the hosting
Worker, which forwards them to Home over a Home-initiated connection, with Home re-authorizing them
under its own grant policy. Turn history of remote agents (#784) stays deferred under D7: the
executing Worker would own it and Home would proxy reads; mirroring reply content to Home is
rejected. Until then OpenCove keeps no turn history for agents that run on another Worker.
This adds a table and an admission check within existing boundaries; no executable-rule impact.

### Prompt delivery

`agent.prompt` is a schema-backed **interact** command composed once per executing Worker.
Its application service depends on SessionInputPort, RunStateFencePort and provider prompting
capabilities. Local Claude Code and lifecycle-hook Codex agent windows OpenCove launched
contribute supported prompting with a 300 ms submit delay. Explicit managed PTY provenance
is required; terminal shim invocations and other providers refuse. Read-tier credentials cannot invoke it. The Hub reserves its existing session
operation queue once and exposes a scoped raw writer, live input generation, ingress mode and
watermark; the callback never invokes enqueuing Hub APIs. Response disconnect and grant revocation
propagate cancellation to the service. Internal receipt fields stay out of public snapshots.
See [Prompt delivery](../agent/PROMPT_DELIVERY.md) for the precise promise and limitations.
This adds an operation and internal ports within existing dependency boundaries; no executable-rule impact.

## 节点血缘查询

`features.nodeLineageV1` 表示 Worker 安装了 lineage repository 与 `node.resolveCallerSelector`。
该 strict-schema read query 接受 `{selector:"@parent", expectedCallerNodeId?:string}`；
expected ID 仅为身份 mismatch fence，parent 始终由 verified grant 推导。无身份、root、已删除父节点
分别返回 `node.parent_unavailable` 的 caller_identity_required、no_parent、parent_deleted，均不可自动重试。
节点不存在返回 node.not_found，身份不符返回 common.forbidden。父节点不限 kind，具体操作继续检查权限与运行状态。
`node.list`、`agent.list` 的 spawnedByNodeId 仅筛选直接子节点，在客户端 limit 之前执行。
公开 node query 返回 spawnedBy、lineageDepth、lineageStatus；agent CLI/context 从 node metadata 投影。
现有 @self fallback 与 Space 语义不变。此功能不声明 spawn cap 或 PR2 admission 支持。
无新增跨层依赖规则：no executable-rule impact。


### Bounded grant runtime creation

Policy `s1d-v5` permits grant runtime creation only through `node.create` with a current,
locally owned agent/terminal caller bound to the authenticated session. The existing node mutation
queue owns admission through launch and commit settlement. Depth is at most 3 (user root = 1),
with at most six distinct live or pending grant-created runtime descendants per immutable root.
Agent and terminal descendants share the budget across Spaces/projects. Human, task Run and recovery
launches remain exempt; their recovered descendant bindings contribute to subsequent admission.

`AgentSpawnAdmissionOwner` retains pending identities and immutable lineage until all related runtime
incarnations exit. Engine-returned session IDs are captured before callbacks. Kill, revocation, node
deletion and failed requests are not completion evidence. An unknown dispatch fences its tree until
that exact PTY host confirms completion. Every physical attempt, including a retry after a confirmed
host exit, classifies its own outcome. Shutdown still records exact-child completion; a shutdown
request alone cannot release unknown occupancy. An uncertain node commit with a known live session retains
one occupied slot. Admission permits are private, single-use, Worker-local objects; raw session/PTY
routes reject grants without a matching internal permit. Permits never enter wire identities,
remote forwarding, environment or SQLite.

Grant runtime targets must remain local, including after mount re-resolution. Admission and execution
fences compare directories with the same path identity rules. Windows comparison
normalizes slashes, UNC hostname case, drive-letter case and trailing separators while preserving
roots and directory-component case. It does not resolve symlinks or aliases. Delegated grants
cannot create roots on the executing Worker. Historical remote bindings cannot prove completion
through disconnection or saved status. At admission after startup or a persistence revision change, a read-only lineage audit
finds unaccounted orphan rows whose node/session/endpoint association was lost; affected roots fail closed.
Creation branches that never launch runtimes record that fact in the admission owner for the Worker
lifetime. Deleting their notes, tasks or websites does not make the census incomplete. Actual local,
remote or unknown runtime observations still take precedence over that creation fact. After a restart,
unclassified local or non-runtime orphans remain conservative fences because existing lineage rows do
not retain kind or endpoint. No reservation or endpoint history is persisted. The user can
inspect/stop historical runtimes and start a new canvas root for further delegation. Local surviving
nodes count only from actual runtime bindings, never their persisted status/session ID alone.
Observed remote roots retain their fence independently of node membership. Worker-local forwarding
observations also fence ambiguous remote incarnations even when a node was previously local and
is deleted before the next admission; no observation callback crosses the wire. Local runtime provenance
survives completion for the Worker lifetime, so a deleted, authoritatively exited local session is
not mistaken for an unknown remote orphan. Warm-start bindings seeded from an active hub observation
are retained until exact runtime completion; public registry disappearance cannot release them.
Internal post-spawn, failed-commit and deletion cleanup uses a trusted exact-session runtime port,
without the public session lookup gate. Public `session.kill` authorization remains unchanged.

The additive `boundedAgentSpawningV1` capability requires the installed admission/runtime owner and
lineage transaction support. CLI negotiation uses its existing per-run authenticated identity cache
and shared dispatcher, covering `api call`; bearer launches and non-runtime work are exempt. Raw grant
launches receive migration guidance before CLI selector resolution, including terminals outside a Space.

### Managed Claude delivery 协议

invoke envelope 可包含 `clientFeatures: { managedClaudeResumeBindingV1: true }`。
该声明由实际支持协议的客户端发出，经 HTTP、IPC 和专用 launch adapter 校验/传递；
nested in-process invocation 继承声明。它不是认证，也不授予 ownership。
owned runtime 的 public kill/stop，以及带 node ID 的 Claude launch 和 cold prepare（无论是否已 owned），
均在副作用及 reserve 前检查声明；缺少时以 typed `agent.managed_launch_rejected`、reason
`clientUpgradeRequired` 拒绝。原节点与会话数据保留，更新客户端后可重试。
支持的 Worker 都实现 managed Claude，客户端不协商，每次都发送声明与 intent；
0.6.0 或 0.7.0 的 Worker 在被暂停时以 `writesDisabled` 拒绝，见 [Recovery](RECOVERY_MODEL.md)。
本段沿用现有边界与 allowlist：no executable-rule impact。

每次 SSE 连接先注册 subscription 和关闭清理，再严格读取 atomic snapshot 的 durable tip，
无条件发送 `resync_required`，包括 cursor 相等、超前、缺失与 Worker 重启后的空 buffer。
读取失败关闭连接；撤销/断开后的完成结果作废。Web 的 `open` 也向现有 canonical refresh coordinator 发出请求。低 revision 只触发丢弃与重读，
不能据此推断 store replacement 或自动重建 baseline。

synthetic rebind 仅用于 continuity 验收：需要 test mode、显式测试开关及 private bearer；
不注册 production operation，不提供 `/clear` qualification。release capability/default 由后续启用变更决定。
