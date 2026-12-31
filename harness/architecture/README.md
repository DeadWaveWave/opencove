# 架构 Harness

该 harness 检查源码依赖和 renderer 边界是否偏离 `../../docs/architecture/ARCHITECTURE.md` 中的架构契约。
`rules.json` 是可执行规则与例外的唯一事实来源；文档只描述意图，不重复规则清单。

## 目录结构

- `check.mjs`：所有 `arch:*` 命令的 CLI 入口。
- `rules.json`：层级、alias、allowlist、例外和 severity，手工编辑并经 review。
- `ratchet.json`：ratchet 基线，只由 `pnpm arch:ratchet` 写入。
- `lib/`：分析器与 ratchet 实现。
- `tests/`：harness 专用回归测试。

## 命令

```bash
pnpm arch:audit    # 打印全部发现（error 与 warn），不影响退出码
pnpm arch:check    # 阻塞门禁：verify:quick 与 CI 运行
pnpm arch:ratchet  # 把当前计数写入 ratchet.json；任一规则总数相对合并基线上升或消失都会被拒绝，除非用 --accept-rise <规则> 点名
pnpm arch:test     # harness 自身的测试
```

## Ratchet 语义

ratchet 基线 `ratchet.json` 的形状是 `{ ruleId: { file: count } }`，每个 (规则, 文件) 一个计数，不记录行号。
只有 `severity: "warn"` 的规则进入基线；`severity: "error"` 的规则必须为 0 个发现，且不得出现在基线里。

`pnpm arch:check` 在以下任一情况退出 1：

- 存在任何 error 级发现。
- 任一 (规则, 文件) 的计数与基线不同：上升是新增违规；下降时提示运行 `pnpm arch:ratchet` 并提交 `ratchet.json`，让每次改进都被同一个改动锁定。
- 基线引用了未知规则或 error 级规则。

`pnpm arch:ratchet` 写入当前计数，但只要任一规则的**总数**相对合并基线（`git merge-base HEAD origin/main` 上的 `ratchet.json`）上升就拒绝（退出 1，不写任何内容）；
M 上总数大于 0 的规则从文件里消失也同样被拒绝。缺失的规则或文件按总数 0 计，所以新增 warn 规则、或 M 上没有这个文件时，每条总数大于 0 的规则都是上升。比较对象始终是 M 上的文件，从不读磁盘上的文件：删除文件或手动删除某个规则键再运行，不会改变拒绝与否，总数不超过 M 的重新生成照常允许。
单个文件的计数可以变化，所以移动或拆分带有既有违规的文件不需要例外。
确实要记录上升（并行 PR 的合并偏差、检测变宽、新规则）时，对每条规则加 `--accept-rise <规则>`，并把命令打印的 `## 📈 Ratchet rises` 段落填好理由放进 PR 描述；
PR 描述检查（`scripts/check-pr-template.mjs`）对所有基线做同样的比较，细则见根目录 `DEVELOPMENT.md` 的“棘轮基线守卫”。

## 添加有理由的例外

新增违规需要修改 `rules.json`，`ratchet.json` 本身不能放行新违规：

- `checks.layerDependencies.allowedEdges`：给指定的组合文件开放额外 inward edge。每一项都必须有非空的 `reason`，否则 `rules.json` 加载失败。
- 修改某条规则的 `severity`、`exclude` 或 `allowedPatterns`（例如 `window.opencoveApi` 只能经由匹配 `*Api.ts` 的边界 adapter 访问）同样等于例外，必须在 review 中写明理由。
- 每条规则的 `severity` 必须恰好是 `warn` 或 `error`，其他值会让 `rules.json` 加载失败。

`check.mjs` 不能覆盖基线路径；`--config` 只用于 `--mode audit`，在 `--mode check` 和 `--update-ratchet` 下会报错；`--accept-rise` 只能和 `--update-ratchet` 一起使用。

## 规则语义

`layerDependencies.ignoreTypeOnly` 只影响层级依赖检查。`forbiddenImportSpecifiers` 默认仍检查 type-only import，
只有规则显式设置 `ignoreTypeOnly: true` 才跳过。`architecture.sharedNoContextDependency` 禁止 `shared` 通过 runtime 或
type-only import 反向依赖任何 context。规则可用 `fromPatterns` / `allowedPatterns` 把禁用边收敛到具体组合 seam。
`allowedEdges` 只给列出的文件开放额外 edge，`app/worker` 与 `app/renderer` 的其余文件仍走默认窄依赖。
`renderer-ui` 层（`layers` 中排在 `app-renderer` 之前，按首个匹配归类）收录 `src/app/renderer/components/ui/**`、`src/app/renderer/i18n/**` 和列出的通用组件：`presentation-renderer` 与 `app-renderer` 都可以依赖它，它只能依赖自身与 `shared`。新增通用组件时把路径加进该层，而不是给使用方加 `allowedEdges`；`tests/rendererUiLayer.spec.ts` 对两个方向都有断言。

`contexts` 块（`rules.json`）声明 context 根目录、公开入口路径（`entryFiles`）和跨 context 受限 layer 目录（`restrictedLayerDirs`）。
`checks.contextBoundaries` 配置下面四条规则的 severity，每条 edge 至多产生一条发现，type-only import 同样计入；
`**/*.spec.ts` 等测试文件由 `exclude` 排除，不受这些规则约束：

- `architecture.contextForbiddenLayer`（`warn`，进入 ratchet）：context 内的文件 import 另一个 context 的 `infrastructure/` 或 `presentation/` 下的任何文件，经入口也算。
- `architecture.contextPublicEntry`（`warn`，进入 ratchet）：context 外的文件（其他 context、`src/app/*`、`src/platform/*`）import 目标 context 中不是入口文件的文件；同一条 edge 已触发 `contextForbiddenLayer` 时不再重复报告。
- `architecture.contextEntryShape`（`error`）：入口文件含有具名 `export { ... } from` / `export type { ... } from` 之外的语句，或 re-export 了自身 layer 目录之外的文件。
- `architecture.contextSelfEntryImport`（`error`）：context 内的文件 import 自己的入口。

## SQLite 事务规则

`checks.sqliteTransactions` 要求源码里的 `.transaction(...)` 在创建处选择
`.immediate` 或 `.exclusive`，可以立即调用或保存该 callable。它也检查字符串字面量
属性访问，并拒绝提取未调用的 `.transaction` 方法。规则按语法检查，字符串和注释不计入。
DEFERRED 只读例外按文件与最近的具名函数登记，每项须说明理由。新增写事务必须选定写锁模式。

## 禁止文本规则

`checks.forbiddenText` 的每一项逐行匹配 `pattern`，`allowedPatterns` 里的文件除外；可选的 `scope` 把规则限制在匹配的文件里，可选的 `message` 与 `expected` 说明问题和改法；`severity` 为 `error` 时任何发现都会让 `pnpm arch:check` 失败。`architecture.windowOpenCoveApiBoundary`（`warn`，进入 ratchet）设置了 `codeOnly: true`，匹配任何 `.opencoveApi` 属性访问，所以 `(window as unknown as { ... }).opencoveApi` 这类跨行强转和 `globalThis.opencoveApi` 同样计入；Desktop 安装器 `src/app/renderer/bootstrap/installDesktopOpenCoveApi.ts` 是唯一按文件放行的写入方，`tests/windowOpenCoveApiBoundary.spec.ts` 对此有断言。此外，`architecture.workspaceStoreWriter`（`error`）接管了已退役的画布状态棘轮的 `workspace-writer` 计数器：`setWorkspaces` 与 `useAppStore.setState` 只允许出现在一个文件里：`workerConnectionState.ts`（写连接状态，不是 workspace）。每个例外都是一个具体文件路径，不是 glob，`tests/workspaceStoreWriter.spec.ts` 对此有断言。该规则设置了 `codeOnly: true`：先用 TypeScript 解析器把注释、字符串、模板文本和正则字面量替换成空白（换行保留），再对整个文件匹配 `pattern`（同一行多处匹配只记一条，与逐行规则的计数口径一致），所以 `useAppStore` 与 `.setState` 之间可以有任意空白和换行，而注释或字符串里提到它不算发现（其他 `forbiddenText` 规则仍按行匹配）。

`architecture.windowErrorMessage`（`error`，`scope` 为两个 renderer 目录）禁止窗口直接显示 `error.message`，也禁止在 `toErrorMessage` 的结果前面自己拼一句“……失败”：见 `docs/architecture/ARCHITECTURE.md#error-messages-in-a-window`。

`architecture.storedAgentStatus`（`error`，同样的 `scope`，逐行匹配）禁止 renderer 代码把保存的 `data.status` 与 `'running'`、`'waiting'`、`'standby'` 比较：见 `docs/architecture/ARCHITECTURE.md#live-agent-state`。

## 类型感知规则

本目录的分析器（以及 `scripts/lib/` 与读源码的 spec）通过别名 `typescript6`（`npm:@typescript/typescript6@6.0.2`）使用 TypeScript 6 编译器 API：仓库的 `typescript` 是 7.x，只用于 `tsc`，主入口不导出 `createProgram`、`createSourceFile` 等。新规则请 `import ts from 'typescript6'`。每个源文件只由 `lib/source-file.mjs` 的 `parseSourceFile` 解析一次：`runArchitectureAudit` 把同一棵语法树传给所有逐文件规则，处理完该文件即丢弃。新的逐文件规则接收 `sourceFile` 参数，不要自己调用 `ts.createSourceFile`；`tests/parseOnce.spec.ts` 会检查这一点。

`checks.canvasHookChannels` 是第一条读取 TypeScript checker 的规则（共用的程序构建在 `lib/type-program.mjs`，分析器在 `lib/canvas-hook-channels.mjs`）。
它用 `tsconfig` 指定的编译选项，以 `scope` 匹配到的文件为根建一个 program，只查询 checker，不请求诊断；`runArchitectureAudit` 在逐文件检查之后运行一次。

- **检查对象**：`scope` 内每个 hook（名字匹配 `^use[A-Z0-9]`，导出与否都算）和每个导出函数（组件、helper）的每个参数类型与返回类型。
- **遍历**：按结构遍历对象属性（含 mapped type：`Record`、`Partial`、`Readonly`、`Pick`、`Omit`）、索引签名的值类型、数组与元组元素、联合与交叉成员，以及 `Promise`、`Map`、`Set`、`ReadonlyMap`、`ReadonlySet` 的类型参数，深度 5，沿当前路径防环。类型参数按其约束解析（`<T extends RefObject<number>>` 会被发现；没有约束的 `T` 是 `unknown`，是叶子）。函数类型是叶子（回调不是通道）。
- **不深入的类型**：声明在 `src/` 之外的具名 interface 或 class（`ReactFlowInstance`、DOM 类型）不再深入，只用来识别 ref 与 setter。库里的类型别名实例和 mapped type（`Readonly`、`Partial`、`Pick`、`Omit`、`Record`、`ComponentProps`、`HTMLAttributes` 等）只在至少一个类型实参声明在 `src/`、是写在 `src/` 的匿名对象类型、或本身是 ref 或 setter 时才遍历，否则是叶子（通道总是经由 `src/` 的类型或 ref/setter 本身传递）。`src/` 内的类型每条路径都会遍历并报告。
- **`architecture.canvasHookStateRef`**：唯一属性是 `current` 的对象类型（`RefObject`、`MutableRefObject`、结构类型 `{ current: T }` 在 checker 里没有区别），且 `NonNullable<T>` 不能赋给 `allowedRefTargets` 中的类型（目前只有全局 `Element`；`any`、`unknown`、`never` 一律不允许）。
- **`architecture.canvasHookStateSetter`**：别名为 React `Dispatch<SetStateAction<…>>` 的类型，或唯一参数别名为 `SetStateAction` 的函数；`useState` 返回的元组和推断出的返回类型也包含在内。
- **例外**：`exceptions` 的每一项是 `{ file, function, path, reason }`（`path` 如 `params.state.timerRef` 或 `return.timer`），起始为空。没有匹配任何发现的例外会以 `architecture.canvasHookStaleException`（`error`）失败。
- 发现的 `found` 形如 `useX parameter params.fooRef: MutableRefObject<boolean>`，`at` 指向该参数（或函数名，对返回类型）所在行。
- `pnpm arch:check` 对每条 error 级发现打印 `found`、`expected`（改成什么）和 `doc`（文档锚点）；任何规则的 error 发现只要带有这两项就会打印。

这类规则的耗时随 program 大小增长：在本仓库的 `pnpm arch:check` 墙钟时间，基线（无该块）三次依次为 6.2、6.4、6.4 秒（平均 6.3 秒），加该块后为 8.6、8.7、8.9 秒（平均 8.8 秒），即约增加 2.5 秒（基线与分支交替运行，持锁串行，4 核机器，负载 2.9 到 3.7）。若超过预算（Ubuntu runner 上 15 秒），回退方案是把同一个块拆成 `pnpm arch:hooks`（`check.mjs --only canvasHookChannels`），保持配置与消息不变。

## Variant 规则

`variantRules` 块（`rules.json`）声明封闭的 variant 集合（当前：agent provider、node kind），并配置下面两条规则的 severity。
判断依据是 variant 的**身份比较**（`provider === 'codex'`、`case 'task':`）：这类决策应写进 variant 自己的 registry 条目，
调用方只读字段。新增 provider 或 node kind 的步骤见 `docs/architecture/ARCHITECTURE.md#variants-and-registries`。

每个 variant 的配置项：

- `source`：`{ file, export }`。分析器从该文件的 AST 读取名为 `export` 的 `as const` 字符串数组作为字面量集合，不会与类型漂移。
  文件或导出缺失、或不是字符串字面量数组时，分析器直接报错退出，不会静默通过。
- `ownerGlobs`：按字面量列出的 owner 路径。该字面量在这些文件里可以直接比较（provider 起始为 `providers/<id>/**`，node kind 起始为空）。
  `source` 文件与 `descriptorFiles` 对所有字面量都视为 owner。
- `subjectPattern`：被比较表达式的**末尾名字**必须匹配的正则（不区分大小写；`null` 表示不过滤）。node kind 使用 `kind$`，
  所以 `data.kind`、`nodeKind`、`getKind(x)` 计入，`x.title === 'task'` 不计入。已知缺口：把 node kind 变量改名成不以 `kind` 结尾可以绕过；provider 没有名字过滤，不受影响。
- `allowExitGuards`：是否放行 exit guard（仅 node kind 开启）。

规则（severity 来自 `variantRules.literalDecision` / `variantRules.switchExhaustive`，当前都是 `warn`，进入 ratchet；没有行内 suppress 注释，变更 owner 只能改 `rules.json`）。
每条规则按 variant 拆成独立的规则 id：`architecture.variantLiteralDecision.agentProvider`、`architecture.variantLiteralDecision.nodeKind`、
`architecture.variantSwitchExhaustive.agentProvider`、`architecture.variantSwitchExhaustive.nodeKind`，因此一个 variant 计数下降不能抵消另一个 variant 的上升（`pnpm arch:ratchet` 按规则 id 比较总数）：

- `architecture.variantLiteralDecision.<variant>`：每个 variant 字面量比较一条发现：
  - `===` / `!==`，一侧是集合内的字符串字面量，另一侧不是字面量（两侧都是字面量不算）；
  - `case` 标签使用集合内字面量；
  - `[...].includes(x)`，数组字面量只由字符串字面量组成且全部属于该集合（有任一字面量不在 owner 范围内则整条计入）。
  - 不算比较：对象 key、`Record` 条目、类型层面的字面量、测试文件。
  - 例外：(a) 文件在该字面量的 owner globs 内，或是该 variant 的 source / descriptor 文件；(b) 仅 node kind：exit guard，即构成 `if` 整个条件、
    或 `||` 链中一个操作数的 `!==`，且该 `if` 没有 `else`、主体只有一条纯退出语句：`return;`、`return <已有值>`、`continue`、`break` 或 `throw …`。
    “已有值”指字符串/数字/布尔/null 字面量（数字可带前导负号）、`undefined`、标识符、只由标识符和 `this` 组成的属性链（`a.b.c`）、空 `[]` / `{}`；调用、`new`、JSX、条件表达式、非空字面量、带插值的模板、`await` 都不是已有值，此时该比较仍计为决策；(c) exhaustive switch 的 `case` 标签。
- `architecture.variantSwitchExhaustive.<variant>`：含有至少一个 variant 字面量 `case` 的 `switch` 如果不是 exhaustive，每个 switch 一条发现。
  **Exhaustive** 指最后一个子句是 `default:`，且它的第一条语句是 `assertNever(<discriminant>)`（也可以是 `return` / `throw` 它），
  或旧写法 `const _exhaustive: never = <discriminant>`。“同一 discriminant”按参数源码文本与 `switch` 表达式文本相同判定；旧写法的初始化表达式不能带类型转换（`as`、`satisfies`、`<T>x`、`!`），普通括号可以。
  `assertNever` 必须是该文件中由 import 绑定到 `src/shared/utils/assertNever.ts` 的标识符（`assertNeverFile` 配置；别名与相对路径都可以），同名的本地函数或其他来源的 import 不算。
  如果该 import 绑定的本地名字在同一文件里还被其他声明占用（参数、变量或解构绑定、函数或类声明、catch 变量、另一个 import），整个文件里对该名字的调用都不算 exhaustive（不做作用域分析，文件级唯一即可）。
  `default` 子句的文本（含其前导注释与内部注释）含有 `@ts-expect-error` 或 `@ts-ignore` 时该 `switch` 不算 exhaustive；文件含有 `@ts-nocheck` 时没有任何 `switch` 算 exhaustive，因为被压制的编译错误会让漏掉的 case 照样通过编译。
  分析器不证明 exhaustive，只检查 `switch` 以 `assertNever` 收尾，其余由 `tsc` 证明；`assertNever` 在 `src/shared/utils/assertNever.ts`。

**检测不到的形式**（已知缺口，本规则按名字和字面量判断，不做类型分析）：字面量先放进常量再比较；`new Set([...]).has(p)`；对具名数组的 `.includes` / `.indexOf`；`'codex' in table`；把 `Record` 查表结果当作分支条件；`provider.startsWith('codex')`；通过别名读取主体（`const k = node.data.kind; k === 'task'`）；以及把 node kind 主体改名成不以 `kind` 结尾。后续方案是让规则感知类型（按操作数的类型是否为 variant 联合类型而不是按名字判断），可以一并关闭以上所有缺口和改名缺口。

发现里带有 `variant` 字段（`agentProvider` / `nodeKind`），`pnpm arch:audit --format jsonl` 可以按它拆分计数；ratchet 基线仍按 (规则, 文件) 计数。

## 架构契约变更清单

修改 `ARCHITECTURE.md`、`CONTROL_SURFACE.md` 或 `RECOVERY_MODEL.md` 时：

1. 判断 diff 是否改变了可执行规则；只是措辞变更时，在 review 中写明 `no executable-rule impact`。
2. 如果改变规则，更新 `rules.json`、`lib/` 和 `tests/`。
3. 运行 `pnpm arch:check` 和 `pnpm arch:test`；如果计数下降，再运行 `pnpm arch:ratchet` 并提交 `ratchet.json`。

## 无法表达为规则的契约

- **Control Surface operation id 边界**：在既有 transport、进程边界和依赖方向内新增 command/query/event id，不改变 dependency、
  进程边界或 renderer API allowlist，所以没有对应的 architecture finding；这类变化由 handler runtime validation 与 contract test 约束。
  若新 operation 同时改变上述任一可执行规则，仍必须更新 `rules.json` 与 `tests/`。
- **Listener 生命周期**：Control Surface runtime 与可替换 HTTP listener 的 disposal/排空顺序是运行时行为契约，静态 import/global
  分析器无法判定。它由 `controlSurfaceHttpRuntime.listenerLifecycle` 和 `controlSurfaceHttpListener` 的 contract/unit tests 执行；
  仅修改这类生命周期规则时记录 `no executable-rule impact`，不要添加无法表达该不变量的空规则。
