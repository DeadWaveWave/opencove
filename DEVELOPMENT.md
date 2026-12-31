# DEVELOPMENT - 开发导航（Index）

本文档是本仓库的“开发入口/索引”。为避免一次性信息过载，详细规范已拆分到各模块目录下，请按需打开对应文档。

## 如何使用（给 Agent / 开发者）

1.  **每次任务先读本文件**：获取全局硬规则、文档地图、执行方法与常用入口。
2.  **职责分层**：`AGENTS.md` 只保留关键指令、决策门槛与非协商项；具体方法、步骤和例子优先写在本文件或 `docs/` 专项文档。
3.  **需要专题细节时**：按文档地图继续打开对应 `docs/` 文档。

## 开发与测试指南

### 核心编码原则 (Core Coding Principles)

只保留最容易在日常开发中被忽略、但一旦忽略就容易形成系统性问题的原则：

1.  **优先复用 (Prioritize Reuse)**: 在创建任何新代码、组件或工具函数之前，**必须**彻底搜索现有代码库以查找可复用组件。如无必要勿增实体，避免重复造轮子。
2.  **明确状态所有权 (State Ownership)**: 对会被持久化、恢复、同步或跨层传播的状态，必须明确唯一 owner 与 single source of truth。多个写入口默认视为设计风险。
3.  **边界内聚，副作用靠边 (Keep Boundaries Clean)**: `Main / Preload / Renderer / external CLI` 各司其职。状态决策不要跨层泄漏，IO / IPC / 文件系统等副作用尽量收敛在边界层。
4.  **封装横切关注点 (Encapsulate Cross-Cutting Concerns)**: IPC、日志、错误处理、watcher、persistence coordination 等横切逻辑要统一收口，避免调用方各自实现一份。
5.  **重复行为优先下沉到拥有者 (Logic Internalization)**: 若同一行为在多个调用方重复出现，优先下沉到真正拥有该行为的组件/模块，而不是在使用方复制。
6.  **把 SOLID 当作校准器，不当作教条 (Use SOLID as a Design Check)**:
    - `S`：模块如果同时承担状态决策、IO、UI、恢复策略，通常已经拆分过晚。
    - `O`：新增 `provider / adapter / watcher` 时，优先新增实现，而不是到处改稳定分发逻辑；provider / node kind 的静态差异写进 registry 表项，不要比较 id，见 `docs/architecture/ARCHITECTURE.md#variants-and-registries`。
    - `L`：只有存在真实子类型替换时才考虑；不要为了“像 OO”强造继承层级。
    - `I`：`preload / service / bridge` 接口要小而专用，不暴露大而全 API。
    - `D`：高层依赖抽象端口和类型，不直接依赖 `Electron / PTY / CLI` 细节。
7.  **结构优先于补丁 (Prefer Structural Clarity over Patch Accumulation)**: 不要等问题复发后才升级。只要任务本身已经暴露出 `多个 mutable state owner`、`边界/权限含混`、`同一入口承载多套竞争语义或解释路径`、或 `局部修补会制造隐藏/矛盾状态`，就应先收敛结构而不是继续叠 patch。
8.  **Renderer 反馈统一用应用内消息，不用系统弹窗 (Use In-App Feedback, Not System Dialogs)**: Renderer 层禁止新增 `window.alert / confirm / prompt` 这类系统弹窗；统一复用应用内反馈组件，并按语义区分 `info / warning / error` 三个视觉层级，避免阻塞交互与平台观感割裂。

#### 死代码门禁 (Dead Code Gate)

`pnpm deadcode:check`（属于 `pnpm verify:repo`，因此在 `verify:checks` 与 CI 的 `Repository checks` 步骤中运行）以 knip production 模式从生产入口出发做整图可达性检查：测试文件不算使用者，所以“被替换但仍被自己的 spec 引用”的旧模块会直接失败。修复方式是删除旧代码，不是加豁免。

- **只放生产代码**：`src/` 只放会随产品发布的代码；仅测试使用的模块放在 `tests/`（例如 `tests/support/`）。
- **测试专用导出**：生产代码和同文件都没用到、只有测试使用的导出，必须命名为 `...ForTests` 并标注 `/** @internal */`；`@internal` 只允许用于 `...ForTests`，且必须写成紧贴声明上方的 JSDoc 块；`src/` 下禁止以任何注释形式（行注释、块注释、export 列表）使用 `@public` / `@beta` / `@alias`（knip 不报告带这些标签的导出，会掩盖死代码）。
- **按路径字符串加载的代码**（子进程、worker）必须是构建入口：加入 `scripts/lib/build-entries.mjs`，并注释它在哪里被 spawn。该文件是生产入口的唯一来源，electron-vite、CLI 构建和 `knip.config.ts` 都读取它。
- **未使用的 export / type** 记录在 `scripts/dead-code-ratchet.json`（按文件计数，只减不增）。清理后运行 `pnpm deadcode:ratchet` 锁定；该命令按规则总数与合并基线（merge base）上的基线比较，只有某条规则的总数高于合并基线、或合并基线上总数大于 0 的规则消失时才拒绝（见下文“棘轮基线守卫”）；比较对象始终是合并基线上的文件，不是磁盘上的文件，所以删除或手改基线文件不会改变拒绝与否，总数不超过合并基线（包括文件间移动、重命名）则允许。不要手改该文件，也不要在 `knip.config.ts` 里 `ignore` 文件或目录。
- 文件、依赖、unresolved、binaries 等必须为 0。生产不 import 的依赖用 `pnpm remove` 移除，仅工具链使用的移到 `devDependencies`。

### 命名与前缀 (Naming)

- 对外/协议/持久化统一使用 `OpenCove` / `opencove`（例如 `window.opencoveApi`、`OPENCOVE_*`、`.opencove/`、`opencove.db`）。
- UI 设计系统与样式命名空间保留 `cove` 前缀（例如 `--cove-*`、`data-cove-*`、`.cove-window`），作为稳定的内部约定。
- 历史版本的 localStorage key 可能仍使用 `cove:m0:*` 前缀；命名检查不处理它，兼容读取与迁移代码必须登记到期条件，见 `docs/development/COMPATIBILITY_EXPIRY.md`。

### 架构执行触发器 (Architecture Execution Triggers)

只保留最容易在代码演化中失控、且最值得前置约束的触发器：

1.  **先分离决策与编排**：状态迁移/业务判定属于 owner；`IO / IPC / CLI / watcher` 调用属于 orchestration。一个函数若同时承担两者，默认应先拆分。
2.  **出现以下组合时，先拆再改**：
    - 同一文件出现两个以上独立变更原因。
    - 同一函数同时包含 `状态判定 + 外部调用 + fallback/retry + 写回`。
    - 同一次改动同时触及 `lifecycle / persistence / hydration / resume / watcher` 中两项及以上。
3.  **高风险路径先写不变量**：启动、恢复、关闭、重试、fallback、异步乱序相关改动，先写 `1-3` 条 invariant，再决定实现位置与测试层级。
4.  **结构性风险先升级判断**：以下信号任中其一，就必须按 Large Change 处理，而不是直接以最小改动修补：`多个 mutable state owner`、`边界或 authority 难以解释`、`同一入口/输入/观测承载多套竞争语义或状态迁移`、`局部 patch 可能制造新的矛盾状态或隐藏状态`、`同一真相被 runtime observation 与 durable state 同时改写`。是否“已经复发”只作为额外证据，不作为触发前提。
5.  **当“补丁在增加复杂度”而不是“降低复杂度”时，必须优先重构**：下面任一命中，默认暂停继续堆条件/缓存/协调代码，先做结构收敛（拆 owner、收口写入口、隔离副作用）：
    - **改动开始非局部扩散**：一个小需求/修复需要同时修改多个模块、边界或层才能生效。
    - **真相分裂或覆盖规则不清**：同一事实出现多份镜像状态/缓存/派生值，且无法明确“谁能覆盖谁”。
    - **特殊情况快速增长**：修复主要靠追加分支、开关、临时状态、时序约束，而不是删除分支或合并抽象。
    - **可测试性下降**：无法写出稳定回归测试或不变量，必须依赖真实时序/IO/全局环境才能复现。
    - **同类问题短期内反复出现**：同一类故障在一个迭代内出现多次，说明边界/owner/不变量未收敛。
    - 需要具体案例时，参考：`docs/cases/CASE_STUDY_CANVAS_JITTER_AND_TERMINAL_DURABILITY.md`。

### 架构契约变更 Gate (Architecture Contract Change Gate)

本节只记录必须遵守的入口规则。命令、ratchet 语义与例外写法见
`harness/architecture/README.md`。

- 契约文档包括：`docs/architecture/ARCHITECTURE.md`、`docs/architecture/CONTROL_SURFACE.md`、`docs/architecture/RECOVERY_MODEL.md`。
- 如果改动影响依赖方向、层职责、进程边界、allowlist、禁止 import/API 或 severity，必须同步 `harness/architecture/` 的规则、分析器和测试（计数下降时再运行 `pnpm arch:ratchet`）。
- 如果只是措辞、错别字或说明性例子，必须在 review/提交说明中声明 `no executable-rule impact`。
- `pnpm arch:check` 是 `verify:quick` 与 CI 的阻塞门禁：error 级发现必须为 0，warn 级发现按 (规则, 文件) 计数不得偏离 `harness/architecture/ratchet.json`。新增违规需要修改 `harness/architecture/rules.json`：`allowedEdges` 条目必须带 `reason`，修改规则的 severity、`exclude` 或 `allowedPatterns` 同样属于例外，必须在 review 中写明理由。

### 画布状态规则 (Canvas State Rules)

改动画布或应用壳的状态代码前，**必须**先完整阅读 [`docs/architecture/CANVAS_STATE_RULES.md`](docs/architecture/CANVAS_STATE_RULES.md)；其他任务不需要读。适用范围：`src/contexts/workspace/presentation/renderer/` 下的 `store/`、`components/WorkspaceCanvas*.tsx`、`components/workspaceCanvas/`、`utils/canvas*`，以及 `src/app/renderer/shell/` 下的 `AppShell.tsx`、`store/`、`components/WorkspaceMain.tsx`、`components/ConnectedAppHeader.tsx`、`hooks/useSidebarModel.ts`。`pnpm impact <文件>` 命中这些路径时会打印 `Read first`。

规则大多由架构检查和守卫 spec 执行，只有一条靠 review：**不新增镜像 store、props 或设置的 ref（latest-ref）**，需要当前值的 hook 在运行时读它的 owner。

### 测试闸门 (Test Gates)

`pnpm test-gates:check`（属于 `pnpm verify:repo`，因此在 `verify:checks` 与 CI 的 `Repository checks` 步骤中运行）扫描已跟踪的 `tests/**/*.ts(x)` 与 `src/**/*.{spec,test}.ts(x)`，用 TypeScript 解析器识别调用，字符串和注释里的 `test.only` 不算（issue #683）。五条规则：

| 规则 | 类型 | 内容 |
| --- | --- | --- |
| `platform-gate-suffix` | 硬零 | 只在一个非 Linux 平台运行的用例（`it.skipIf` / `it.runIf` / `test.skip(cond, …)` / `test.describe.skip(cond)` / `cond ? it : it.skip`，以及 `it` / `test`（含 `.each`）回调顶层的 `if (cond) return`——它在其他平台上不断言就通过；条件沿用同文件内的 `const` 间接引用）必须写在文件名带 `.windows.` 或 `.mac.` 的 spec 文件里；helper 文件（非 `*.spec.*`）不在范围内；无法求值的条件被忽略，`--verbose` 会列出所有这类闸门 |
| `focused-test` | 硬零 | 不允许 `test.only`、`it.only`、`describe.only`、`test.describe.only`；三个 Playwright 配置同时设置 `forbidOnly: !!process.env.CI` |
| `renderer-bound-text` | 硬零 | `tests/e2e/` 的文件读取 `.xterm-rows` 时，必须在同一文件里断言渲染器（`data-cove-terminal-renderer`）。这个节点只在 DOM 渲染时存在：Linux runner 用 DOM，macOS 与 Windows 用 WebGL，否则用例在 PR 上通过、合并后才在 `main` 失败。读终端文字用 `readTerminalText`（`tests/e2e/terminal-text.helpers.ts`） |
| `mock-target` | 硬零 | `vi.mock` / `vi.doMock` / `vi.unmock` / `vi.doUnmock`（及 `jest.*`）里的源码路径（相对路径或 `@app`、`@contexts`、`@platform`、`@shared` 别名）必须指向存在的文件，并写成一个字符串，不得拼接。Vitest 对不存在的路径不报错：文件移动或删除后，留下的 mock 什么也不替换，用例却看上去仍在替换它。包名不检查 |
| `unconditional-skip` | 棘轮 | 无条件跳过的声明（`test.skip('标题', fn)`、`test.describe.skip`、`it.skip`、`*.fixme`、`test.skip()`、`test.skip(true, …)`，含 `.skip.each` / `.fixme.each`；`.only.each` 同样算 `focused-test`）按文件计数，冻结在 `scripts/test-gates-ratchet.json`，只减不增 |

平台专属用例写在 `*.windows.spec.ts` / `*.mac.spec.ts` 里：CI 的 Windows 与 macOS job 用 Vitest 的文件名过滤（位置参数 `".windows.spec."` / `".mac.spec."` 是子串过滤，不是 glob，所以 `tests/e2e` 不会被选中）选择这些文件，新增文件无需改 CI 列表。Windows 步骤排除的文件都在同一个 job 里有自己的步骤（`windowsNativeArguments.windows.spec.ts` 需要 Electron + WSL，`cliPathInstaller.wsl.windows.spec.ts` 需要先准备好 WSL guest）；新的排除必须在步骤上方的注释里写出文件名和 issue 编号，由 `tests/unit/scripts/ci-platform-vitest.spec.ts` 检查，该测试还要求两个步骤没有 `if:` 与 `continue-on-error`、命令不被 `-t` 之类的参数收窄。移动一个用例时：保留原来的闸门，共享夹具移到 `*.helpers.ts`，E2E 用例还要执行 `pnpm e2e:budget:update --reason "…"`。完整的 CI 命令行见[CI 与 E2E 说明](docs/development/CI_AND_E2E_NOTES.md#平台专属-vitest-步骤)。

检查看不到的写法（有意如此）：别名（`const t = test.skip`）、从其他文件导入的闸门或平台值（`it.skipIf(!isWindows)`）、`os.platform()`、标题不是字面量的跳过（`it.skip(reason, fn)`）；`pnpm test-gates:check --verbose` 会列出所有无法求值的闸门，包括导入的标识符。

基线只用 `pnpm test-gates:ratchet` 重新生成，不要手改 JSON；该命令固定写入这一个文件，调用 `guardRatchetUpdate`（见下文“棘轮基线守卫”），总数相对合并基线上升时需要 `--accept-rise unconditional-skip`。降低计数：运行、修复或删除被跳过的用例，再运行 `pnpm test-gates:ratchet`，把基线与代码放进同一个提交。违反硬零规则时更新命令拒绝写入。

### 棘轮基线守卫 (Ratchet Baseline Guard)

任何以 `ratchet.json` 结尾的已跟踪文件都是棘轮基线（目前七个：架构、死代码、兼容、UI 样式、UI 标记、测试闸门、测试类型），形状为 `{ 规则: { 文件: 正整数 } }`。守卫保证基线本身不能在无人确认的情况下增长，计数器、检查模式和文件格式都不变。

- **比较点**：合并基线 M（`git merge-base HEAD origin/main`；没有 `origin/main` 或浅克隆缺少它时退回 `HEAD`；没有提交时每个总数为 0）与分支头 H。比较的是每条规则的**总数**，缺失的文件或规则按 0 计；文件间移动、文件重命名不需要任何标志。
- **更新命令**（`pnpm arch:ratchet`、`pnpm deadcode:ratchet`、`pnpm ui:style-ratchet`、`pnpm test-gates:ratchet`、`pnpm test-types:ratchet`、`node scripts/check-compat-expiry.mjs --update-ratchet`）都先调用 `guardRatchetUpdate`：总数相对 M 上升、或 M 上总数大于 0 的规则消失时拒绝写入（退出 1），并打印 M 的来源、先修代码的建议和需要粘贴到 PR 描述里的段落。确实要记录时，对每条受影响规则加 `--accept-rise <规则>`（可重复；点名一条没有上升也没有消失的规则同样被拒绝）。没有环境变量或配置项可以替代这个标志，`package.json` 脚本也不得带它。
- **PR 描述**：`scripts/check-pr-template.mjs`（`pr-template-check.yml`，`pull_request` 触发）用同一函数比较 M 和 H；有上升或规则消失时，描述必须有 `## 📈 Ratchet rises` 段，每条一行：``- `基线路径` `规则` M总数 -> H总数: 类别: 理由``（消失写 `-> removed`）。类别是 `merge-skew:`（并行 PR 的合并偏差，须引用 `#N`）、`detection:`（规则检测变宽）、`new-rule:`（新规则或新棘轮）、`rename:`（规则 id 被改名、拆分或移除）、`debt:`（须引用将清除这笔债务的 issue `#N`）。检查失败时会打印可直接粘贴的段落；`pnpm ratchet:rises` 对工作区打印同样的段落。
- **本地检查**：`node scripts/check-pr-template.mjs body.md --base origin/main --head HEAD`；既不带 `--base` 也没有 PR 事件时跳过棘轮部分。PR 描述里的 HTML 注释和围栏代码块会先被去掉，写在里面的段落不算数（GitHub 不把它们渲染成段落标题，合并的人看不到声明）。
- **不在范围内**：`LINE_LIMIT_EXEMPTIONS`、兼容注册表的 `until`、`rules.json` 的例外和 E2E 用例预算。
- 实现只有一处：`scripts/lib/ratchet.mjs`（总数、形状、比较、段落）与 `scripts/lib/ratchet-git.mjs`（修订、发现、`guardRatchetUpdate`）。

### 高风险问题预防策略（只列最容易漏的）

以下内容是前文原则的落地建模方式；正式检查项统一见后文“风险与合规检查”，这里不重复展开检查清单。

1.  **先写状态/所有权表，再写流程**：对跨 `Main / Preload / Renderer / PTY / persistence / external CLI` 的改动，先明确四列：`state`、`owner`、`write entry`、`restart source of truth`。若同一真相存在多个写入口，默认高风险。
2.  **严格区分四类状态**：建模时至少先区分 `用户意图 / 持久化事实 / 运行时观测 / UI 派生展示` 四类状态；owner、恢复语义与写回约束按后文“风险与合规检查”执行。
3.  **优先验证不变量，不堆场景**：每个高风险改动至少先写出 1-3 条不变量。测试优先证明“哪些错误不会发生”，而不是只证明 happy path 能跑通。
4.  **默认过一遍故障模型**：重点考虑 `await` 中途关闭窗口/退出 app、事件重复/乱序/延迟、fallback 或 cleanup 比 happy path 更早写状态、部分成功/部分失败、旧数据恢复，以及跨平台路径/shell/权限差异。
5.  **测试按风险层分配，不按文件平均分配**：
    - `Unit`：状态迁移、normalize、纯逻辑不变量。
    - `Contract`：IPC payload、跨层边界、输入校验。
    - `Integration`：hydration、persistence、restart、lifecycle、watcher 协作。
    - `E2E`：关键用户路径与真实交互链路。
    - UI 手段选择、Playwright、截图 / 录屏等细节，统一见后文“UI 自动化与验证”。
6.  **结构分析先于实现**：凡命中结构性风险信号，实现前至少产出一份最小分析：`mutable state owner 表`、`边界/路由图（按场景可对应事件、消息、watcher、lifecycle）`、`1-3` 条 invariants，以及 `局部 patch vs 抽象收敛` 的 trade-off 说明。缺少这些信息时，不进入编码。
7.  **边界驱动系统先识别 source / route / owner**：涉及事件、消息、watcher、回调、lifecycle 或其他边界驱动系统的冲突时，先明确 `谁发出`、`谁路由`、`谁拥有默认行为`、`谁拥有状态写权`。任何需要靠隐式副作用才能维持正确性的实现，都默认视为结构问题。
8.  **每个真实 bug 都要资产化，且留下适用的最强一档**：资产由强到弱依次是：(1) 类型或结构，让错误写法无法通过编译或无法表达；(2) 机械检查，例如 lint 规则、架构规则、棘轮；(3) 运行时断言；(4) 场景回归测试。修复必须留下其中适用的最强一档，并在 PR 中说明为什么更强的一档不适用；只写进文档的文字规则不算资产，只能作为上述资产的附带说明。若在分析阶段已经能看出同一结构弱点会导出多个相邻故障模式，就必须直接升级为系统性治理任务，目标是合并 owner、消除重复写入口或收敛交互抽象，而不是等待再次复发。

### 通用参考学习与方案生成法（Research -> Synthesize -> Adapt -> Verify）

凡是行业内大概率已有成熟做法、主流产品 / 框架 / 库已有先例、或问题明显不是 OpenCove 独有时，都应主动查找外部参考，再结合本仓约束提出方案，而不是等用户点名要求后才去看。完整方法见 `docs/development/REFERENCE_RESEARCH_METHOD.md`（原摘要全文见其[第 10 节](docs/development/REFERENCE_RESEARCH_METHOD.md#10-速查原-developmentmd-摘要)），要点：

1.  **先识别问题类，不先写实现**：写一句 `这是哪一类已有行业先例的问题`，再写一句 `OpenCove 当前真正不稳定 / 不清晰的承诺是什么`。
2.  **按四层查参考**：产品 / 帮助文档 / 规范；官方示例 / 源码 / 测试 / RFC；issue / discussion / changelog / maintainer comment；本仓现有实现（避免平行再造）。
3.  **每个参考只提炼五类信息**：`承诺`、`state / authority owner`、`1-3 invariants`、`fallback / override`、`trade-off / 不直接照搬的部分`。
4.  **提出方案时必须做转译**：`行业共识 -> 可迁移原则 -> OpenCove 约束 -> 本地设计`，不直接把外部实现贴进来。
5.  **自动化 / 启发式默认保守**：涉及 `auto-detect / auto-switch / auto-retry / auto-recover / heuristic` 时，高置信才切换，歧义保持稳定，并保留显式兜底。
6.  **验证按风险分层落到最低 meaningful layer**；UI 侧手段见后文“UI 自动化与验证”。
7.  **最后资产化**：把结论沉淀到 `专项文档 + 测试 + owner / invariant 说明 + review 要点`；否则视为未完成学习闭环。

### 风险与合规检查（Risk & Compliance System）

本节是前文状态、边界、owner 与恢复语义原则的正式检查清单。对 **Large Change** 或任何命中运行时高风险的改动，在进入实现前至少显式过一遍以下检查项：

#### 关键稳定性检查（Critical Stability Checklist）

- **Async Gap Safety**：所有 `await` 边界都要考虑组件卸载、窗口关闭、app 退出、对象失效后的行为。
- **Concurrency & Race**：防止快速连续输入、重复事件、异步乱序、重复回调带来的竞争与边界漂移。
- **State Ownership**：对持久化、恢复、同步或跨层传播的状态，必须明确唯一 authoritative owner，避免多层抢写同一真相。
- **Restart Semantics**：严格区分用户意图、durable fact、runtime observation、UI projection；关闭、watcher 噪声或 fallback 不得默默把可恢复状态降级成终态。
- **IPC Security**：Renderer 到 Main 的输入必须校验，禁止 blind trust。
- **Resource Lifecycle**：事件监听、订阅、child process、watcher、disposable 必须成对清理。
- **Performance**：避免阻塞 Main 线程；关注高频输入、重渲染、布局抖动、大文件和重 IO 路径。
- **Data Integrity**：任何持久化结构、schema 或恢复语义变动都必须考虑兼容、迁移与回滚。

#### 触发式合规门槛（Triggered Compliance Gates）

- **Architecture**：禁止 Main / Preload / Renderer 逻辑越界；边界暴露统一走 `preload` 或契约层。
- **Type Safety**：避免 `any`，IPC payload、跨层 DTO、边界返回值都要保持可校验、可推断。`src/shared/contracts/dto/index.ts` 只导出类型，运行时值从具体模块导入（如 `dto/agent`），否则改一个 DTO 会牵动上千个 spec。生产代码不得使用 `@ts-expect-error`、`@ts-ignore`、`@ts-nocheck`（`pnpm lint` 会报错）：遇到类型错误就修类型。类型测试写在 spec 里，`@ts-expect-error` 后必须写明预期的错误。
- **Lint**：`pnpm lint` 遇到任何 warning 都失败（`--max-warnings=0`），本地与 CI 相同。确需保留的个例用 `// oxlint-disable-next-line <rule> -- <原因>` 就地写明原因，不放宽规则级别。它带类型信息运行（`--type-aware`，由与 `oxlint` 一样精确固定的 `oxlint-tsgolint` 提供）：全仓禁止会丢数据的展开（`typescript/no-misused-spread`），测试以外的代码禁止无人等待的 promise（`typescript/no-floating-promises`，有意不等待时写 `void`）；其余类型规则在 `.oxlintrc.json` 中逐条列为 `off`，评估后逐条启用。`pnpm lint:fix` 不带类型信息；VS Code 需在本机设置 `"oxc.typeAware": true`。`src/app/renderer/shell/components/WorkspaceMain.tsx` 额外启用 `react-perf/jsx-no-new-function-as-prop`：画布 `WorkspaceCanvas` 是 memo 组件，在这里传入的内联函数会让 shell 的每次渲染都重渲染整个画布。渲染进程的性能样本（DOM、帧、内存趋势、状态、事件）不在 React state 里：它们在 `performanceDiagnostics/rendererDiagnosticsStore.ts` 的只读 store 中，只由 `rendererDiagnosticsEngine.ts`（refcount 的定时器与观察者，由 `useRendererDiagnosticsEngine` 在 `App` 启动）写入，显示样本的叶子组件用 `useRendererDiagnostics(selector)` 订阅；`App` 不订阅样本，空闲时不因采样渲染。
- **Security**：保持 Context Isolation；Renderer 禁止 Node Integration；能启用 Sandbox 的路径不要随意放弃。

### UI 自动化与验证（UI Automation & Verification）

对 UI 改动，尤其是 **Large Change**、高交互风险改动、或真实体验比纯逻辑更重要的改动，按以下方式选择验证手段：

- **Web/Renderer 优先用 Playwright**：主路径走 `pnpm test:e2e` 或最低 meaningful layer 的 Playwright 用例。
- **bug 回归放在能复现不变量破坏的最低层**：新增或加强 unit、component、contract、integration 或 E2E 回归测试；不默认新增 E2E。
- **用户可感知变化必须运行已有 E2E 旅程**：选择覆盖本次变化的路径。只有不变量依赖真实 Desktop、浏览器或 native 边界，且低层测试与已有旅程都不能覆盖时，才新增 E2E；PR 写明该边界与独有断言。
- **终端渲染和画布交互保持 E2E-first**：xterm 几何、renderer/WebGL/DOM、raster/calibration、滚动条、透明度、链接、live reattach、缩放下终端几何，以及拖拽、resize、push-away/squash、框选、snapping、arrange、zoom/pan 的回归依赖真实 renderer。Vitest 没有 WebGL2：修改 `patches/@xterm__addon-webgl@*.patch` 或终端 raster scale 时，另跑 `pnpm test:e2e:web-canvas tests/e2e-web-canvas/terminalWebglAddon.contract.spec.ts --project=chromium`；Electron 用例要在 Linux 上覆盖 WebGL，用 `launchApp({ softwareWebgl: true })`。不得削弱断言、改变断言时的画布内容或改用共享 app 进程。
- **下沉必须证明等价**：低层测试通过且断言等价性有记录后，才可替换原 E2E 断言；独有边界用例先迁移，无法等价的部分留在 E2E。移动文件时同步 `scripts/precommit-e2e-selection.mjs`。
- **E2E 提速先削减用例本身，不共享 app 进程**：按文件共享 app 进程收益小（macOS 上最多约 1.5 分钟），还会引入用例间状态泄漏。提速优先把非渲染断言下沉到 unit/contract，或缩短慢用例中的等待与重复路径；用 `node scripts/report-e2e-durations.mjs` 读 CI 耗时 artifact 定位慢用例，再看慢用例的 step 时间线（大块二进制传给 `page.evaluate` 用 base64，不要 `Array.from`）。实测数据见[CI 与 E2E 说明](docs/development/CI_AND_E2E_NOTES.md#e2e-提速为什么不共享-app-进程)。
- **主题/样式改动必须遵守 UI 规范**：新增颜色走 token，Light/Dark 都要验收可读性；优先在 E2E 中附带截图。详见 `docs/ui/README.md`。
- **复杂交互辅以截图 / 录屏**：当行为依赖拖拽、滚动、动画、命中点或视觉反馈时，用截图或录屏帮助确认真实体验。
- **提交前做一次 smoke 验证**：至少确认核心用户路径、关键视觉状态和交互目标没有回归。
- **开发中用视觉调试**：必要时主动看截图、边框、命中区域、选择框、hover/active 状态，而不是只看日志和断言。
- **非用户可感知改动优先低成本验证层**：纯内部重构、类型收敛、工具链/脚本调整等，优先跑目标明确的 unit/contract 测试；UI 回归风险较高时再补 E2E。

### 快速迭代与完整回归

本地速度和合并质量使用不同入口，不删除既有测试：

| 时机 | 入口与范围 |
| --- | --- |
| 每轮修改 | 运行能复现本轮不变量的最低层测试；用户可感知变化再跑已有对应 E2E，新增条件见上文；不要对累计暂存的整个功能反复跑全量 |
| 本地提交 | `pnpm verify:quick` 或 `pnpm pre-commit`：静态检查、staged 相关测试、native recovery contracts、固定核心 E2E 与受影响模块的代表场景 |
| 按需本地完整检查 | 暂存后运行 `pnpm verify:full`：静态检查、完整 Vitest、native contracts、完整 Electron E2E |
| PR 合并前 | 最终提交必须通过 PR 的 CI。唯一的 required check 是 `PR checks`，没有 bypass；PR 的 job 一律不重试，失败的用例直接使 job 失败。macOS 在 PR 上只运行一个平台 job。新增或修改的 `tests/e2e/**/*.spec.ts` 在分片通过后再重复运行两次，并在 macOS 平台 job 中运行一次（超过 10 个时不运行） |
| 合并后 | `main` 的 push run 运行完整 macOS E2E，必须为绿。红 run 自动打开带 `ci-red` 标签的 issue（不要手动开关），由合并者负责；issue 未关闭期间，下一次合并必须是修复或回滚 |

- **合并前手动触发完整 run**：改动终端与 PTY 层、窗口生命周期、文件系统路径、原生菜单与快捷键、字体与渲染时，先在 Actions 中对 `CI` 使用 `workflow_dispatch` 并选择该分支。不要选 `main`：它与 push run 共用队列，可能顶替一个正在排队的 push run。
- **代表组不是完整依赖分析**：E2E 选组规则在 `scripts/precommit-e2e-selection.mjs`，未知范围会扩大代表组并提示。开发者仍须为本次修改的不变量补跑直接相关用例。只暂存文档的提交（仓库根目录、`docs/` 与 `changelog.d/` 下的 Markdown，随应用发布的 `docs/plugins/` 除外）跳过 native 契约与 E2E，并打印 `SKIPPED`；CI 与 `verify:full` 不跳过。快速 E2E 首个失败即停止，保留 trace 后先定向修复。没有图形显示的 Linux（云容器）不需要 `xvfb-run`：Electron E2E 自己启动 Xvfb。Web 端用例缺少 Playwright 锁定的 Chromium 时，本地改用 `PLAYWRIGHT_BROWSERS_PATH/chromium` 并打印提示；CI 始终用锁定版本。
- **持久化与迁移、启动/退出恢复、IPC/认证、Worker 所有权与生命周期变更**：新增或加强 contract/integration 覆盖，并运行已有真实边界/恢复旅程，不能仅以普通冒烟通过代替。共享窗口几何或依赖/构建变更也须选择对应回归层。睡眠、窗口焦点和测试夹具导致的失败按环境问题定位，不用重试或放宽断言掩盖。
- **一次代码版本的一组定向 E2E 只构建一次**；代码改动后重新构建。本地快速通过不代表完整回归通过，汇报必须分别列出通过、跳过与尚未执行的范围。
- **E2E 用例预算**：新增/重命名须执行 `pnpm e2e:budget:update --reason "Desktop: 所需边界和独有断言"`（也可用 `browser:` / `native:`），删除后执行 `pnpm e2e:budget:update`。稳定 ID 为 spec 文件 + 完整标题路径；平台条件用 `test.skip`，不要按 OS 隐藏声明。
- **E2E 用例不能假定本机只有自己一个 app**：Ubuntu 分片以两个 worker 运行。不监听固定端口，也不先占一个端口、释放后再绑定（Worker 用端口 0 启动，从连接文件读端口；启动前就要地址时用 `createDeferredLoopbackForwarder`），产物写到 `testInfo.outputPath()` 或 `mkdtemp` 目录，不写固定路径。
- **新增 CI job**：PR job 必须加入 `pr-checks` 的 `needs`；需要浏览器的 Ubuntu job 使用 `.github/actions/install-playwright-browsers`。

CI 的 job 组成、分片规划、容量重跑、`ci-red`、nightly 与发布 smoke 的完整规则见 [CI 运行规则](docs/development/CI_AND_E2E_NOTES.md#ci-运行规则)；只有修改 workflow、`scripts/` 下的 CI 脚本或处理 CI 故障时才需要读。

### 变更影响面（`pnpm impact`）

改动之间的联系不能只靠 Agent 的记忆：每次会话都从零开始，而一个典型提交约涉及 20 个文件、3 个区域。`pnpm impact` 在动手前和提交前列出一组文件的影响面，不改动工作区和 Git 状态，退出码恒为 0（仅用法或 I/O 错误非 0）。命中有专题规则的路径时，它先打印 `Read first: <文档>`，动手前先读那份文档；映射登记在 `scripts/lib/impact/read-first.mjs`，新增专题规则时在那里加一条，不要把正文写回本文件。

- **输入**：`pnpm impact <文件...>`（计划中尚不存在的文件也可以）、`pnpm impact --staged`、`pnpm impact --base origin/main`（与合并基点的差异，含未提交与新建文件）。输出格式：默认完整、`--brief` 摘要、`--json`（`schemaVersion: 1`）、`--pr-section`（可直接粘贴的 PR 小节）。
- **输出内容**：涉及的区域与分层（`src/contexts/<x>`、`src/app/<x>`、`src/shared`、`src/platform`，其余取顶层目录；分层来自 `harness/architecture/rules.json`）；直接引用者（按区域分组，标注运行时或仅类型；`export … from` 会穿透，barrel 不会遮住真正的引用者）；相关测试（引用者中的 `tests/**/*.spec.*` 与源码旁的 `src/**/*.spec.*`，加上从磁盘读文件的测试，见“运行单元测试”一条）；快速 E2E 组（直接调用 `selectPrecommitE2E`）；以及历史上常与它们一起改动、但本次缺席的**共变伙伴**。
- **共变伙伴**来自提交的索引 `scripts/impact-cochange-index.json`，由 `pnpm impact:index` 从 Git 历史生成（跟随重命名；排除合并提交、超过 40 个文件的提交、spec/CSS/多语言/快照等；取最近 500 个符合条件的提交）。展示条件：共同出现至少 5 次，且共同占该文件改动的至少 50%。支持度 ≥10 且置信度 ≥90% 的一对会标为"always together"，应优先考虑生成或抽取，而不是反复解释。索引是生成物，不要手改（`AGENTS.md` 规则 3）：`pnpm impact:index` 需要完整历史（浅克隆会拒绝并提示 `git fetch --unshallow`），`pnpm impact:index --check` 从记录的 `throughCommit` 重建并逐字节比较，PR 修改索引时 CI 会运行它。维护者约每月运行一次 `pnpm impact:index` 并作为单独提交；超过 45 天输出会给出过期警告。为什么提交索引见[CI 与 E2E 说明](docs/development/CI_AND_E2E_NOTES.md#为什么提交共变索引)。

- **PR 检查**：PR 描述必须有 `## 🔗 Co-change partners left untouched` 小节，对本 PR 差异里每个缺席的强伙伴（共同出现 ≥10 次且置信度 ≥70%，阈值只在 `scripts/lib/impact/cochange.mjs` 的 `partnersNeedingReason`）写一行理由；较弱的伙伴只由 `pnpm impact` 作为建议列出（"should be extracted, follow-up #N" 也是有效理由）；伙伴或理由缺失、理由为空或仍是 `<reason>` 都会失败，失败日志会打印应粘贴的完整小节。PR 检查与 `pnpm impact --base` 使用同一个函数 `findMissingPartners` 和同一份索引。
- **本地门禁**：`verify:quick` 末尾运行 `pnpm impact --staged --brief`，只做提示，不阻塞提交。
- **不能告诉你什么**：经由字符串、IPC 通道名、依赖注入注册、CSS 类名、i18n key 或动态 import 产生的耦合；没有历史的新文件；以及伙伴是否真的需要修改（它只说"通常一起改"，不说"必须"）。相关测试只覆盖静态 import（含 re-export）、测试里写出的路径、`*.guard.spec.ts` 与 `FILE_READ_DEPENDENTS`。

## 全局硬规则（摘要）

-   **架构基线**：本项目以 `DDD` 划分领域，以 `Clean` 约束依赖；`context` 是一级组织单位，每个 context 强制拆为 `domain / application / infrastructure / presentation`，`app/main`、`app/preload`、`app/renderer` 只做组合与边界。细则见 `docs/architecture/ARCHITECTURE.md`。
-   **Small vs Large**（详见 `AGENTS.md`）：
    -   **Small**：直接做，小步快反馈，跑针对性验证。
    -   **Large / 运行时高风险**：遵循 **Spec -> (Feasibility Check) -> Plan** 流程。
        -   **高风险触发器（最易漏）**：启动/重启恢复、hydration、持久化写回、退出生命周期、跨层状态同步、external CLI / watcher 回写、fallback/cleanup 改写状态、多写者共享同一真相、边界冲突、同一入口对应多套竞争语义。
        -   **Spec**：明确验收标准、风险点及验证手段，等待确认。
        -   **Feasibility Check**：针对新技术/高性能/核心重构，必须先调研并跑通 PoC。
        -   **Plan**：制定详细执行计划，等待确认。
    -   **验证**：用户可感知变化必须跑对应 E2E；UI 变更需提供截图/录屏。包括重大功能在内，本地提交跑快速门禁；完整回归由 PR CI 承担，不要求每次本地提交重复全套。
        -   **兼容与迁移（必须可回归）**：改动 IPC 接口、持久化数据结构、拓扑/配置文件时，必须提供迁移或启动期修复（repair）策略，并补回归测试覆盖“已有用户数据”（缺字段/空记录/旧格式）。不要只验证“新建流程”的 happy path。
        -   **跨平台兼容**：开发默认应考虑 `macOS / Windows / Linux` 三平台；如本次只支持部分平台，必须在方案与交付说明中明确标注差异、限制与后续补齐计划。平台特有 bug 在能复现问题的最低层补回归，并在该平台 CI runner 验证；真实渲染/原生边界遵循上文 E2E 新增规则。Windows / macOS / Linux 专属用例优先使用 `*.windows.spec.ts` / `*.mac.spec.ts` / `*.linux.spec.ts` 命名收口。
-   **禁止提交**：
    -   lock 文件 (`pnpm-lock.yaml`) 必须由命令生成/更新。
    -   生成代码（如自动生成的类型定义等）禁止手改。
    -   **调研/验收报告默认不入库**：调研分析报告，以及某次 PR 的 review / acceptance 记录，都只是**本地分析与决策产物**，不是仓库资产。它们是某一时刻的快照，会很快过期，却没有人维护。除非明确要求，否则不要提交；评审结论写在 PR 描述/评论里。`docs/` 只收**本项目自身的**长期文档：架构、不变量、开发流程、案例。若调研中得出的结论具有长期价值（如一条不变量），把**结论**写进对应的项目文档，而不是提交整份报告。
-   **示例使用中性数据**：代码、测试、文档、提交信息和 PR / issue 里的示例与复现数据，一律使用中性的占位内容，不要直接照搬其他项目或真实会话中的内容。
-   **提交前检查（本地快速门禁，合并前 CI 完整回归）**：
    -   `pnpm verify:repo` 对整个仓库检查行数、命名（`cove:*` 等前缀）、UI 样式、测试类型（`pnpm test-types:check`）、测试闸门（`pnpm test-gates:check`）、架构棘轮（`pnpm arch:check`）、死代码（`pnpm deadcode:check`）与兼容路径到期（`pnpm compat:check`，每个条目必须写明 `lastProducer`，见 `docs/development/COMPATIBILITY_EXPIRY.md`）；结果不依赖 staged 内容，CI（`ci-ubuntu` 的 `Repository checks` 步骤）以同样方式运行。这些只读检查由 `scripts/run-checks.mjs` 并行运行（默认最多 3 个，内存紧张时设 `OPENCOVE_CHECKS_CONCURRENCY=1`），一项失败不影响其他项，最后一行列出全部失败项。行数上限只约束手写代码（`.ts/.tsx/.mjs/.css/.sh` 等），生成文件与 `.md/.json/.jsonl/.yml/.html` 不受限；超限文件只能登记在 `scripts/check-max-lines.mjs` 的 `LINE_LIMIT_EXEMPTIONS` 中，且记录的行数只降不增。命名检查不处理 `cove:m0:` 前缀（由 `pnpm compat:check` 负责，写 `legacy` 不能绕过）；UI 设计系统前缀仍保留 `cove`（见上文命名约定）。
    -   其余 staged 检查（格式、密钥、相关测试）只看 staged 文件；CI 会对整个仓库重跑格式、密钥扫描与全部单测。对 0 个文件运行的 staged 检查实际上没有运行，将其报告为“通过”属于错误陈述；需要强制防空时，使用 `OPENCOVE_REQUIRE_STAGED=1 pnpm pre-commit`（运行前先 `git add -A`，并用 `git diff --cached --name-only` 确认文件列表非空）。三项检查只把“什么都没有 staged”当作空，只有删除的提交不算；有 staged 文件、但没有一个归它检查时，密钥检查与相关测试输出 `SKIPPED` 并继续。
    -   若本次改动包含用户可感知变化（新增功能、UX 改动、修复 bug、默认行为变化），在**同一个提交**里新增一个 `changelog.d/<slug>.md`（格式见 `changelog.d/README.md`），不写 PR 编号，也不改 `CHANGELOG.md`；发 `stable` 时脚本把碎片并入新版本段并补上编号。`nightly` tag 不要求更新 changelog。
    -   创建/更新 PR 时：若本次改动包含用户可感知变化，必须跑对应 Playwright E2E，并列明本地验证范围；合并前以最终提交的 PR CI 为准（macOS 的完整 E2E 在合并后的 `main` push run 上运行）。
    -   创建/更新 PR 时：必须按 `.github/pull_request_template.md` 的结构完整填写（`Large Change` 小节只在勾选 Large Change 时需要）；若使用 `gh pr create` / `gh pr edit`，也要显式按模板组织 title/body，不得跳过必填段落。
    -   **提交 PR 正文前，必须先把正文写入文件并运行 `node scripts/check-pr-template.mjs <file>`，确认输出为通过。** 章节标题必须逐字取自 `.github/pull_request_template.md`（先读模板，不要凭记忆写），因为 `pr-template` CI 按精确标题匹配：少一个字或改写措辞都会判失败。本地校验一次，比推上去等 CI 红再改快得多。
    -   PR 中的截图 / 录屏应通过 GitHub PR 描述或评论框直接上传，不要把这类评审素材作为 repo 资产提交；只有明确作为视觉回归基线的 snapshot / golden 文件，才应进入仓库并纳入测试。
    -   若本次改动涉及 **Renderer 用户可见文案**，必须做好 i18n：禁止新增硬编码用户文案，新增/修改文案时同步更新 `src/app/renderer/i18n/locales/en.ts` 与 `src/app/renderer/i18n/locales/zh-CN.ts`，并在提交前做一次对应语言的最小 smoke/测试验证。
    -   通过上述检查后，再执行 `pnpm pre-commit` （type, lint, format, test）。
    -   **门禁通过后必须立即 `git commit`，然后才能汇报完成。** 只 `git add` 不 `git commit` 的工作不算交付：暂存区不是持久状态，清理 worktree、`git checkout`、`git stash` 都会让它消失。汇报前用 `git log --oneline <base>..HEAD` 确认自己的提交在列，且 `git status --short` 为空——这两条是「已交付」的判据，`pnpm pre-commit` 通过不是。
-   **测试失败排查前置**：
    -   凡遇到 `pnpm pre-commit`、`pnpm test --run`、`pnpm test:e2e` 或单独 `Playwright` 用例失败，继续排查前**必须先阅读** `docs/development/DEBUGGING.md`。
    -   需要复现/定位 bug 时：先阅读 `docs/development/DEBUGGING.md` 选择合适的调试方法与测试层级；若没有覆盖到的合适方法，则自行探索新方法；当用户反馈“确实解决了困难问题”后，应补充对应案例到 `docs/cases/`，并按需更新 `docs/development/DEBUGGING.md`（方法+适用场景）及其它必要信息。
-   **安全（Electron Security）**：
    -   始终开启 Context Isolation。
    -   Renderer 进程禁止开启 Node Integration。
    -   IPC 通信必须校验参数类型 (validate ALL inputs)。
    -   生产环境 CSP 禁止 `style-src 'unsafe-inline'`（仅开发环境允许），配置入口：`electron.vite.config.ts`。

## 快速开始

-   **安装依赖**：`pnpm install`
-   **启动开发环境**：`pnpm dev`
    - 默认使用独立的 `userData` 目录（避免污染已安装版本的数据）
    - 如需临时复用已安装包的数据：`OPENCOVE_DEV_USE_SHARED_USER_DATA=1 pnpm dev` 或 `pnpm dev --shared-user-data`
    - 如需自定义 dev 的数据目录：`OPENCOVE_DEV_USER_DATA_DIR=/path/to/userData pnpm dev`
    - 每个 `userData` 只允许一个 Desktop 实例（Electron single-instance lock）：再次启动同一 profile 只会聚焦已有窗口，第二个进程立即以 0 退出。因此在 macOS/Linux 上，已安装的 OpenCove 运行时 `OPENCOVE_DEV_USE_SHARED_USER_DATA=1 pnpm dev` 会直接退出（Windows 上可执行文件名不同，两者仍可同时运行）
-   **使用 Worker/Web UI（dev）**：先执行 `pnpm build`
    - Worker 进程运行 `out/main/worker.js`，不会随 `pnpm dev` 的 HMR 自动更新
    - 若遇到“恢复/同步/持久化看起来没生效，但代码明明已改”的情况，先 `pnpm build` 再重启 App
    - 旧数据说明（M6 mounts / locations）：若你的 profile 早于 M6，引入 mounts 后首次启动会尝试自动修复旧项目数据（为缺失 mounts 的本地项目创建一个默认本地位置，并修复 Space 的 target mount 绑定）。若项目是 remote-only 且缺失位置数据，无法凭空推断远程路径，需要在项目菜单中手动添加位置后才能正常运行相关能力。
-   **运行 CLI**：先 `pnpm build`，再 `pnpm opencove --help`；仅 CLI 迭代可用 `pnpm build:cli`，产物为 `out/cli/opencove.mjs`，不随 dev HMR 更新。
-   **类型检查**：`pnpm check`（`tsc -b`）。`typescript` 是 7.x（原生编译器，只提供 `tsc`，主入口没有编译器 API）；需要解析源码或使用 checker 的工具（`harness/architecture/lib/`、`scripts/lib/` 与读源码的 spec）一律 `import ts from 'typescript6'`，它是 `npm:@typescript/typescript6@6.0.2` 的别名，新代码不要再 `import 'typescript'`。`@ts-expect-error` 在 TS 7 报错行可能与 5.x 不同（重载失败落在出错的属性上），移动指令后要用 `pnpm check` 确认；`tsconfig` 不再使用 `baseUrl`，`paths` 目标以 `./` 开头。
-   **测试也要类型正确**：Vitest 不读类型，过期的夹具和形状不对的 mock 在运行时可能仍是绿的。`pnpm test-types:check`（属于 `pnpm verify:repo`）用 `tests/tsconfig.json` 检查全部测试；已有错误按文件记在 `scripts/test-types-ratchet.json`，只减不增，不在其中的文件必须为 0。改好后运行 `pnpm test-types:ratchet` 锁定。首次约 40 秒，之后增量约 6 秒。
-   **运行单元测试**：`pnpm test --run`
    - 测试环境：`.ts` spec 在 Node 里跑，`.tsx` spec 在 happy-dom 里跑（`vitest.config.ts` 的两个 project）。需要 DOM 的 `.ts` spec 首行写 `// @vitest-environment happy-dom`；没有声明环境、被测代码却读了 DOM 全局量时，spec 会失败，若要测的正是没有 DOM 的分支，首行写 `// @vitest-environment node`。
    - **从磁盘读文件的 spec**：`vitest related` 只看 import，看不到这种依赖。以下 spec 由脚本补上（`scripts/lib/file-read-dependents.mjs`）：
        - 字符串里写出了改动文件或其上级目录路径（至少一个 `/`，或仓库内唯一的文件名）的 spec 与测试夹具，包括 workflow、`package.json`、配置和快照；脚本的改动会沿 import 与调用传到启动它的 spec。不用登记，但路径要写成一个字符串：`join(root, 'docs/cli')`，不要写成 `join(root, 'docs', 'cli')`。
        - 扫描整个 `src/` 的 spec 命名为 `*.guard.spec.ts`，`src/` 下任何改动（含删除与移动）都会运行它。
        - 列出其他顶层目录（`docs`、`scripts`、`tests`……）的 spec 在 `FILE_READ_DEPENDENTS` 登记；漏了会让 `tests/unit/scripts/file-read-dependents.spec.ts` 失败。
        - 看不到的：构建整个应用的 spec，以及由单词拼出的路径。它们只在 CI 中保证运行。
    - `harness/architecture/` 有改动时，同一个脚本先运行 `pnpm arch:test`。
    - 本地 staged 相关测试（`scripts/run-vitest-related-staged.mjs`）的用例默认超时是 30 秒，因为它和机器上的其他工作共用 CPU。
    - 覆盖率运行（`pnpm test:coverage`，只在 `main` 的 push run 中执行）同样把用例默认超时设为 30 秒，其余运行保持 Vitest 默认的 5 秒（插桩使 CPU 密集用例慢约 4 倍）。因此只在覆盖率下超时的用例不要单独加超时参数；本身就需要更久的用例显式写出超时并注明实测值。该参数由 `tests/unit/scripts/coverage-timeout.spec.ts` 校验（实测数据见[CI 与 E2E 说明](docs/development/CI_AND_E2E_NOTES.md#覆盖率超时的实测数据)）。
-   **真实 Worker / CLI 契约**：先 `pnpm build`，再 `pnpm test:contract:worker-cli`；重复验证可加 `--repeat-each=5`。默认并行（Linux 3 个 worker、macOS 2 个，见 `scripts/lib/e2e-workers.mjs`），不重试；用例不能监听固定端口或写固定路径。
    - 独立 Playwright runner 不启动 Desktop 或浏览器；每例隔离 userData、workspace、真实 PTY 和生产 session grant。Worker 使用 `ELECTRON_RUN_AS_NODE=1`，复用 postinstall 的 Electron ABI 原生模块，不另行构建 Node ABI。
    - 夹具拥有进程清理，退出时检查 Worker 与已观测 PTY 子进程；断言通过 HTTP 控制面和真实内置 CLI 执行。只把不依赖 UI 的断言放到这里。
    - Ubuntu 在 unit job 的 Build 后运行；macOS 在 PR 的 `macos-platform` job 中运行（与 macOS 专属文件和核心 E2E 组同一个 job），push 与手动 run 在一个 `ci-macos` 分片中运行，避免挤占 E2E shard 预算。CLI、Worker、控制面和进程实现的 staged 修改会在快速门禁构建后运行此套件。
-   **Native 契约**：`pnpm test:terminal-recovery:native` 按文件名选中全部 `*.native.spec.*`，新增时不用登记；使用 `describeWithElectronNativeModules` 而文件名不符的 spec 会直接报错。
-   **运行 E2E 测试**：`pnpm test:e2e`
    -   说明：`pnpm test:e2e` 已包含构建步骤，默认使用 `offscreen` 后台窗口模式；检测到 Electron 崩溃特征时，会按窗口模式链路自动降级并重跑失败用例（例如 `hidden -> offscreen`、`offscreen -> inactive`）。
    -   可通过 `OPENCOVE_E2E_WINDOW_MODE` 指定窗口模式（`inactive / offscreen / hidden`，禁止 `normal` 以避免抢占焦点）。
    -   如需关闭自动降级，可设置 `OPENCOVE_E2E_DISABLE_CRASH_FALLBACK=1`。
    -   Linux 默认用 DOM 渲染终端，macOS 与 Windows 用 WebGL。设置 `OPENCOVE_E2E_SOFTWARE_WEBGL=1` 可在 Linux 上用 WebGL（软件渲染，较慢）运行任意用例，本地复现只在 `ci-macos` 出现的终端失败。
    -   macOS 只把键盘给活动应用，而 E2E 窗口从不抢占焦点：在那里 `webContents.getFocusedWebContents()` 为 `null`。要断言键盘归属，先调用 `takeKeyboard`（`tests/e2e/workspace-canvas.website-window.shared.ts`），并把按键直接发给目标 `webContents`。
    -   成功路径的诊断截图与 viewport screencast 默认关闭；设置 `OPENCOVE_E2E_DIAGNOSTICS=1` 恢复采集。失败保留可用的最终截图与已采集指标，断言读取的图像和 Playwright 的 failure screenshot / trace 策略不变。
    -   `pnpm pre-commit` 与 CI 的 required Electron/Web continuity gates 固定使用 `OPENCOVE_E2E_RETRIES=0` 且关闭 crash fallback，例外只有两处，都只在合并后 `main` 与手动 run 上各重试一次：`ci-macos` 分片与 Windows E2E 步骤（pull request 上一律不重试，见“快速迭代与完整回归”的“合并后”一行）；本地诊断命令可以显式覆盖，但 retry/fallback 结果不能作为合并证据（原文见[CI 与 E2E 说明](docs/development/CI_AND_E2E_NOTES.md#e2e-重试例外原文)）。
    -   若需单独执行 Playwright（如 `pnpm exec playwright test tests/e2e/xxx.spec.ts`），必须先执行 `pnpm build`，否则可能仍会使用旧的 `out/` 产物，导致结果与当前源码不一致。

## 常见问题（FAQ）

-   **为什么我用 `pnpm dev` 启动后，Worker/Web UI 相关功能表现很奇怪（恢复/同步/持久化不生效）？**
    -   先检查是否启用了本机 Worker 模式（userData 目录下的 `home-worker.json` 中 `mode=local`，或环境变量 `OPENCOVE_WORKER_CLIENT=1`）。
    -   然后执行一次 `pnpm build` 并重启 App，确保 `out/main/worker.js` 与当前源码一致。

## 文档地图（按问题找入口）

-   **Agent 关键指令与决策门槛**：`AGENTS.md`
-   **架构标准（DDD + Clean）**：`docs/architecture/ARCHITECTURE.md`
-   **架构 harness（源码偏离检查）**：说明见 `harness/architecture/README.md`
-   **Project / Space / Endpoint / Mount 能力链路**：`docs/architecture/WORKSPACE_CAPABILITY_ARCHITECTURE.md`
-   **统一控制面（command/query/event）**：`docs/architecture/CONTROL_SURFACE.md`
-   **CLI 规范**：`docs/cli/README.md`
-   **外部可执行发现与解析**：`docs/cli/EXTERNAL_EXECUTABLE_RESOLUTION.md`
-   **Filesystem（URI + providers + guardrails）**：`docs/canvas/FILESYSTEM.md`
-   **画布内文件编辑（Document Node）**：`docs/canvas/DOCUMENT_NODE.md`
-   **Space「Open in」与自定义目标（设备本地、仅桌面写入）**：`docs/canvas/SPACE_EXPLORER.md`
-   **画布内浏览器能力规格**：`docs/canvas/BROWSER_WINDOW_CAPABILITY_SPEC.md`
-   **恢复模型与 owner 表**：`docs/architecture/RECOVERY_MODEL.md`
-   **持久化（SQLite schema / migrations）**：`docs/architecture/PERSISTENCE.md`
-   **终端几何、attach authority 与启动不变量**：`docs/terminal/TERMINAL_RUNTIME_STABILITY.md`
-   **终端架构文档入口**：`docs/terminal/README.md`
-   **终端多端架构（当前 owner / attach / geometry / display calibration）**：`docs/terminal/MULTI_CLIENT_ARCHITECTURE.md`
-   **Worker Web access 生命周期**：`docs/runtime/WORKER_WEB_ACCESS_LIFECYCLE.md`
-   **终端渲染基准（tactical baseline）**：`docs/terminal/TUI_RENDERING_BASELINE.md`
-   **UI 开发标准**：
    -   总体 UI 规范：`docs/ui/README.md`
    -   窗口 UI 标准：`docs/ui/WINDOW_UI_STANDARD.md`
    -   任务 UI 标准：`docs/ui/TASK_UI_STANDARD.md`
    -   视口导航标准：`docs/ui/VIEWPORT_NAVIGATION_STANDARD.md`
-   **诊断与复盘案例**：
    -   Issue Report 诊断包：`docs/development/ISSUE_REPORT_DIAGNOSTICS.md`
    -   Win10 Codex Scroll：`docs/cases/WIN10_CODEX_SCROLL_DIAGNOSTICS.md`
    -   画布抖动与终端持久化：`docs/cases/CASE_STUDY_CANVAS_JITTER_AND_TERMINAL_DURABILITY.md`
-   **参考优秀项目与方案调研法**：`docs/development/REFERENCE_RESEARCH_METHOD.md`
-   **兼容路径与到期门禁**：`docs/development/COMPATIBILITY_EXPIRY.md`
-   **画布状态规则（改动画布状态前必读）**：`docs/architecture/CANVAS_STATE_RULES.md`；历史与切片：`docs/architecture/CANVAS_STATE_HISTORY.md`
-   **CI 运行规则、E2E 分片与实测数据**：`docs/development/CI_AND_E2E_NOTES.md`
-   **调试指南**：`docs/development/DEBUGGING.md`
-   **贡献代码指南**：`CONTRIBUTING.md`
-   **API Client 生成与使用**：暂无，参考 `src/shared/contracts` 定义。

## 检索建议（避免一次性读完）

-   优先在 `AGENTS.md` 中查找开发及其流程规范。
-   若问题大概率已有行业成熟做法、主流产品先例或框架惯例，先读 `docs/development/REFERENCE_RESEARCH_METHOD.md`。
-   涉及具体 UI/功能模块时，检索 `docs/` 下的相关文档。
-   搜索现有代码中的实现模式，遵循 "Prioritize Reuse" 原则。
