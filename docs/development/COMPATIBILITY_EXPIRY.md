# 兼容路径与到期门禁（Compatibility Expiry）

本文有两部分：第 0 节是支持政策，说明哪些版本能一起工作、旧数据和脚本接口保留多久；其余各节是执行它的注册表和 CI 检查。

兼容代码仍会被调用，静态“死代码”工具（knip）看不到它。它只会在它所服务的条件消失后才变成死代码，所以必须把这个条件记下来，并让 CI 在条件消失时失败。本文定义规则；检查脚本是 `scripts/check-compat-expiry.mjs`（`pnpm compat:check`）。

`pnpm compat:check` 属于 `pnpm verify:repo`：本地的 `pnpm verify:quick` / `pnpm pre-commit` 和 CI 的 `Repository checks` 步骤都会运行它。它只读文件、只影响 CI 的结论，**不改变任何运行时行为**。

## 0. 支持政策

给用户看的短版在 [CLI 安装与运行](../cli/INSTALLATION.md#12-哪些版本能一起工作)；改这里的规则时两处一起改。

### 0.1 Peer：自己的 minor 和之前两个

一个版本能与自己的 minor 以及之前两个 minor 的 Worker、Desktop、浏览器页面和 CLI 一起工作：`0.8.0` 支持 `0.6.0` 及以后。Nightly 按它的稳定版计。

- **唯一的数字**是 `compatRegistry.json` 的 `peerSupport.oldest`，运行时由 `src/shared/compat/peerVersion.ts` 读取。它不由 `package.json` 计算，因为旧路径可以先于版本号的提升而删除；检查 (g) 保证它与版本号相符。
- **旧 Worker 会在任何工作之前被拒绝。** Desktop、Home 和 CLI 看 Worker 在 `system.capabilities` 或本机连接文件里报告的版本，太旧就以 `common.protocol_incompatible`（`details.reason: worker_too_old`）拒绝。消息写出两个版本，说明那里的会话会继续运行、但只有更新那个 Worker 或用旧的 app 才能再连上，并说明怎样更新。中英文文案由 `src/shared/errors/workerTooOldError.ts` 从同一份 details 得出。新增一个首次接触 Worker 的入口时，必须先经过这个检查；各入口见 [Control Surface](../architecture/CONTROL_SURFACE.md) 的“Versions of the two sides”。
- **不报版本就是旧的。** `0.3.2` 起的每个构建（包括开发构建）都报告版本，所以没有版本、或版本读不懂的 Worker 一律按太旧处理。
- **客户端也报自己的版本。** 从 `0.8.0` 起每个客户端的每个请求和流都带上它，好让 Worker 从 `0.10.0` 起能拒绝太旧的客户端。在那之前 Worker 不拒绝；缺少所需能力的旧客户端得到已有的“请更新这个 app”拒绝，绝不半工作。
- **CLI 新加的输入字段要先问 Worker 认不认识。** `tests/unit/app/fixtures/wireInputKeys/` 为每个仍受支持的 minor 保存一份文件：那个版本的 Worker 接受哪些输入字段、报告哪些能力标记。`cliWireInputRatchet.spec.ts` 拿当前的操作与每一份比较：旧版本没有的字段必须登记在 `GATED_INPUT_FIELDS`，而且它的能力标记不能是旧版本已经在报告的。准备一个新 minor 时写出它的文件，提高 `peerSupport.oldest` 时删除旧的；漏了哪一份，测试会说出文件和命令。
- 新版本删除一条旧 peer 路径后，若仍受支持的旧 peer 还会读某个能力标记，新版本继续发送它，并把它登记为一条 `peer-version` 条目，直到那些 peer 不再受支持。

### 0.2 已保存的数据：从 floor 起都能读

`upgradeSupport.floor` 之后任何版本写下的数据都必须能读。floor 只能移到一个**被替换已超过 12 个月**的版本。它现在是 `0.1.0`，下一次复查在 `0.10.0`。

### 0.3 脚本：至少两个 minor，并且至少 90 天

CLI 选项、输出字段、退出码或错误码在 `0.N` 被弃用后，最早在 `0.N+2` 删除，**并且**不早于弃用后 90 天；在那之前每次使用都会打印一行提示。为了不再给出错误答案、或不再允许未授权操作的改动不受此限，但必须写进 changelog。此规则从 `0.8.0` 之后开始。90 天是这里写下的承诺，自动检查仍然只看版本（见第 2 节“只用版本，不用日期”）；所以这类 `wire` 条目的 `reason` 要写明不早于哪个版本之后 90 天，到期时由删除它的人核对日期。

### 0.4 第三方工具：每个工具一个最低版本

每个外部工具（Claude Code、Codex、Pi、Git 等）最多有一个最低版本，只写在一处：`docs/agent/README.md` 的[外部工具版本表](../agent/README.md#external-tool-versions)，其他文档只链接它。有测试或该工具公开的改动能证明时才写版本，否则写明没有已知的最低版本。OpenCove 不检查这些版本，也不拒绝更旧的工具。为更旧的工具版本保留的分支用 `third-party` 条目登记；表里的最低版本提高时，在同一个改动里删除它。

## 1. 什么算兼容路径

读取旧版本写下的数据、为旧 Worker / 旧 endpoint / 旧客户端保留的回退、保留旧错误形状的校验器、清理旧版本留在用户机器上的残留、适配第三方工具旧版本的分支，以及临时的 kill switch。判断标准不是名字，而是“删掉它会不会让某个仍然存在的旧状态失效”。

## 2. 注册表

`src/shared/compat/compatRegistry.json` 是**唯一**记录原因和到期条件的地方，由仓库 owner 维护（包括 `upgradeSupport`、`peerSupport` 和每一次续期）。

```json
{ "upgradeSupport": { "floor": "0.1.0", "reviewBy": "0.10.0", "decidedIn": "#970" },
  "peerSupport": { "oldest": "0.6.0", "decidedIn": "#970" },
  "entries": {
    "storage-cove-m0-keys": { "kind": "user-data", "expires": { "dataBefore": "0.3.0" },
      "reason": "…", "lastProducer": "v0.2.0-nightly.20260327.1", "decidedIn": "#642" } } }
```

| 字段 | 含义 |
| --- | --- |
| `kind` | `user-data`、`machine-residue`、`peer-version`、`wire`、`third-party`、`kill-switch` 之一 |
| `expires.until` | `package.json` 的 `version` 达到或超过该版本时到期 |
| `expires.dataBefore` | `upgradeSupport.floor` 达到或超过该版本时到期（“不再支持从该版本之前写下的数据升级”） |
| `reason` | 这条路径为什么存在；`third-party` 必须写出涉及的外部版本 |
| `lastProducer` | 最后一个仍会产生旧状态（旧数据、旧 wire 形状、没有新能力的 peer）的已发布版本；写法见下 |
| `decidedIn` | 做出（或续期）该决定的 issue / PR；创建和每次续期都必须更新 |
| `upgradeSupport.floor` | 仍必须能升级的最老 OpenCove 版本；今天是 `0.1.0`，与 `SUPPORTED_INSTALLED_UPGRADE_SOURCE_VERSIONS` 覆盖的 schema 1..14 一致 |
| `upgradeSupport.reviewBy` | floor 这个决定本身的到期版本 |
| `peerSupport.oldest` | 仍能一起工作的最老 peer 版本（第 0.1 节）；必须是稳定版 |

规则：

- **只用版本，不用日期。** 版本检查只取决于提交里的文件，同一个提交永远得到同一个结果；日期会让 `main` 在某一天无代码改动地变红。minor 之间的间隔不固定（`0.6.0` 与 `0.7.0` 只差几天），所以版本数不能当作天数：第 0.3 节的 90 天由删除条目的人核对。
- **没有 `never`。** 每条路径要么绑定一个版本，要么绑定 floor。
- `until` 最多只能比 `package.json` 当前版本大 3 个 minor（当前 `0.7.x` 时最晚 `0.10.0`），防止用一个遥远的版本让条目永不到期；超出会以 `invalid-expiry` 失败。不接受“下一个主版本 `.0.0`”之类不受距离限制的值：那会让 `1.0.0` 成为所有条目最省事的写法，等于取消这条限制；结束时间确实更远的条目，到期时续期即可，每次续期都是一次有记录的决定。`dataBefore` 只允许 `user-data` 和 `machine-residue` 两种 kind 使用，其他 kind 一律用 `until`，否则同样以 `invalid-expiry` 失败。
- 为旧 peer 保留的路径（`peer-version`；旧 Worker、旧客户端、旧浏览器页面，包括它们发送的旧 Control Surface 输入）默认 `until` 是最后一个需要它的版本不再受支持的那个版本：只有 `0.N` 及更早的 peer 需要的路径在 `0.N+3` 到期（`0.7.0` 需要的在 `0.10.0`）。
- 为仓库之外的脚本和插件保留的接口（`wire`）按第 0.3 节到期：在 `0.N` 弃用，`until` 最早是 `0.N+2`（`0.8.0` 弃用的在 `0.10.0`），并且弃用已满 90 天。到期时还不满 90 天就续期。
- 数据迁移（`user-data`、`machine-residue`）用 `dataBefore`，只有 owner 提高 floor 才会到期，**不会**因为随手写的日期到期。floor 按第 0.2 节的规则移动，到 `reviewBy` 的版本时复查。旧版本留在机器上、升级时会影响数据的状态（例如仍在运行的旧 Worker）也随 floor 走，用 `machine-residue`。`dataBefore` 必须晚于 `lastProducer` 的版本（nightly 按它的稳定版计）：floor 等于 `lastProducer` 时，那个版本写下的数据仍受支持；否则以 `invalid-expiry` 失败。
- **`lastProducer` 必须写成下面三种形式之一**，检查只读提交里的文件，不查 tag 是否存在，所以填写前要自己用 `git grep <旧写法> <tag>` 证明：
  - release tag，例如 `v0.5.3`：最后一个仍产生旧状态的稳定版；没有任何稳定版产生过时，写最后一个产生它的 nightly tag（`v0.2.0-nightly.20260327.1`）。
  - 外部工具和版本，例如 `Pi 0.80.3`：只用于 `third-party`，并且 `third-party` 不能写 OpenCove 的 tag。
  - `unproven: <原因>`：没有任何已发布版本能证明旧状态已经停止产生，例如当前版本仍在写、调用方在仓库之外、所有 tag 都已经是新写法，或者只有还没发布的改动停掉了它。不要猜一个版本。
- `lastProducer` 不能是 `package.json` 的当前版本或更新的版本（包括它的 nightly）。当前版本仍会产生的状态不是“旧状态”：那段代码通常不是兼容路径，应该改名并取消登记。这条规则按 `package.json` 判断，`--at` 不影响它。
- 到期之后只有两个选择：删除这条路径，或带着新的 `reason` 和 `decidedIn` 续期。续期的 diff 应出现在发布准备 PR 中。

## 3. 在代码里标记

- `// @compat <id>` 写在被覆盖的声明、语句、对象属性、展开项、类型成员或参数的**正上方一行**（之间可以夹 JSDoc / 注释，但不能有空行）；覆盖范围是下一个 AST 节点的完整范围。联合类型成员前的 `|` 不算节点，标记写在 `|` 所在行之上即可。
- `/* @compat <id> */` 写在同一行、紧贴被覆盖的表达式之前（例如 `a ?? /* @compat <id> */ legacyValue`），只覆盖它后面的那个节点；用于只有一小段是兼容代码的行。标记写在 `&&`、`||`、`??` 链或条件表达式的开头时，只覆盖第一项（条件表达式覆盖其条件）。
- **标记只能覆盖兼容部分。** 不要把标记放在仍然活着的函数或语句上；如果一段活代码里只有一个属性、一个参数或一个分支是兼容代码，把标记移到那一项上。
- `// @compat-file <id>` 写在文件前 5 行内，覆盖整个文件。**只用于整个文件都是兼容代码的情况**（例如 `legacyManagedHookCleanup.ts`、`migrate.ts`）。检查脚本无法发现在这类文件里新加入的无关兼容代码，需要 reviewer 把关。
- 不属于兼容代码但命中了关键词的地方，**改措辞**而不是加标记。

## 4. 检查什么

`pnpm compat:check` 扫描 `src/**/*.{ts,tsx}`（非测试、非 `.d.ts`），在以下情况失败，并给出文件、行号和 id：

| 编号 | 规则名 | 含义 |
| --- | --- | --- |
| a | `expired` | 条目已到期，或 `reviewBy` 已到期 |
| b | `unknown-id` | 标记引用了不存在的 id |
| c | `stale-entry` | 注册表条目没有被任何标记使用 |
| d | `missing-field` / `invalid-version` / `invalid-kind` / `invalid-expiry` / `invalid-id` / `invalid-last-producer` | `reason`、`lastProducer`、`decidedIn` 缺失或为空，版本不合法，`kind` 或到期形式不合法，`lastProducer` 不是规定的形式或写了当前版本 |
| e | `feature-flag-unmarked` | `src/shared/featureFlags/` 下的文件没有 `@compat-file` |
| f | ratchet | 未被标记覆盖的兼容信号超过 `scripts/compat-ratchet.json` 基线（也包括低于基线但没有更新基线） |
| g | `peer-support` | `peerSupport.oldest` 比政策允许的更老（版本号已提升而它没有跟上），或者比下一个 minor 的政策更新（会拒绝仍受支持的 peer），或者缺失、不是稳定版 |

(g) 允许 `oldest` 提前一个 minor：旧路径在版本号提升之前就删掉了，从删除起就必须拒绝那些 peer。用 `--at` 检查一个发布时，它必须正好等于政策给出的版本。规则按 minor 计数，所以 `1.0.0` 这类前面没有两个 minor 的版本也会失败：那时要先决定它与哪些 peer 一起工作，再扩展规则。

信号是匹配 `legacy`、`deprecated`、`backwards compat…`、`compat` / `compatibility`（作为词）的标识符或注释，`cove:m0:` 字符串，`clientFeatures.` 读取。import 语句不计。基线只会下降：某个文件的计数下降时，用 `node scripts/check-compat-expiry.mjs --update-ratchet` 在同一个改动里更新基线。`--update-ratchet` 按规则总数与合并基线（`git merge-base HEAD origin/main`）上的基线比较：任一规则总数上升或规则消失就拒绝写入，除非用 `--accept-rise <规则>` 点名并在 PR 描述的 `## 📈 Ratchet rises` 段落里给出理由（见 `DEVELOPMENT.md` 的“棘轮基线守卫”）；文件间移动或重命名但总数不变则允许。比较对象始终是合并基线上的文件，不是磁盘上的文件，所以删除或手改基线文件不会改变拒绝与否：基线文件在合并基线上不存在时，每条总数大于 0 的规则都是一次上升；合并基线上有文件时，删除后重新生成只要总数不超过合并基线就允许。扫描到 0 个文件时不会写入基线。信号列表是安全网而不是围墙：真正的保证来自目录规则（`featureFlags/`）和 review。设计上“加一行标记”比“改标识符绕开关键词”更便宜。

命名检查（`scripts/check-naming.mjs`）只在 `compat:check` 扫描的文件里跳过 `cove:m0:`，该前缀在这些文件里由本检查负责；在同一行写 `legacy` 不再能让它通过。其他文件（测试、e2e 等）里出现 `cove:m0:` 仍然是命名违规。

选项：

- `--at <version>`：按某个未来版本评估，不读取 `package.json` 的版本。
- `--report`：列出在下一个 minor 到期的条目（带 `lastProducer`）、所有 `unproven` 的条目和所有文件级标记，不会失败。周期内用它提前看到要到期的路径，续期前先看它的旧状态最后由哪个版本产生。
- `--update-ratchet`：重写基线；总数相对合并基线上升或规则消失时拒绝，`--accept-rise <规则>`（可重复，只能和它一起用）点名接受。

## 5. 发布前

`node scripts/prepare-release.mjs <target>` 在修改版本号之前，用 `--at <target>` 运行本检查。例如 `node scripts/prepare-release.mjs 0.10.0 --dry-run` 会在还有 `until: "0.10.0"` 条目时失败并列出它们，因此发布在准备阶段被拦下，而不是在发布 PR 的 CI 里。

## 6. 新增或续期一条路径

1. 在注册表里加条目：`kind`、到期条件、`reason`、`lastProducer`、`decidedIn`。写不出 `lastProducer` 往往说明它不是兼容路径。
2. 在代码里加 `@compat` / `@compat-file`。
3. 新增 SQLite migration 或持久化格式兼容时，必须有 `user-data` 条目（见 `docs/architecture/PERSISTENCE.md`）。
4. 续期：改 `until`（或在 owner 决定后提高 `floor`），同时更新 `reason` 与 `decidedIn`，并复查 `lastProducer`：`unproven` 的条目此时可能已经能写出版本。
5. 删除路径时，同时删除条目、所有标记，以及它独占的测试；只删条目会因 (b) 失败，只删标记会因 (c) 失败。
