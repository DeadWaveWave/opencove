# CI 与 E2E：运行规则与背景

“CI 运行规则”一节是当前有效的规则；其余小节是实测数据、分配规则细节和规则的来历。每个作者都要遵守的部分在 `DEVELOPMENT.md` 的“快速迭代与完整回归”。

## CI 运行规则

本节是修改 workflow、CI 脚本或处理 CI 故障时必须遵守的规则，从 `DEVELOPMENT.md` 的“快速迭代与完整回归”移入。日常提交只需读那里的摘要。

| 时机 | 入口与范围 |
| --- | --- |
| PR 合并前 | 最终提交必须通过 PR 的 CI：Ubuntu 上的完整 E2E 分片、Windows 与 Desktop/Web continuity 检查；macOS 只运行一个 `macos-platform` job（Worker CLI contracts、macOS 专属 Vitest 文件、`tests/e2e/*.mac.spec.ts`、核心 E2E 组，以及 PR 新增或修改的 `tests/e2e` spec 文件；由 `scripts/run-macos-platform-e2e.mjs` 选取，新增 `.mac.spec.ts` 无需改 workflow。改动的 spec 超过 10 个，或需要 Playwright 浏览器（导入 `./headless-chromium`）时，仍等合并后的完整 run，job 用注解列出文件名）。每个 Ubuntu E2E 分片首次运行通过后，把 PR 新增或修改、且分配给本分片的 `tests/e2e` spec 文件再跑两次（`--repeat-each 2 --retries 0`；只看 spec 文件本身，重命名计为新增；结果单独记录，不计入时长汇总、E2E 预算与重试判定；某分片超过 10 个时跳过并说明原因，见 `scripts/run-changed-e2e-repeat.mjs`）。PR 的 job 一律不重试，Windows E2E 步骤也不例外：失败的用例直接使 job 失败。重复中任一次失败使该分片失败 |
| 合并后 | `main` 上的 push run 运行完整 macOS E2E（`ci-macos` 三个分片），必须为绿；`macos-platform` 只在 PR 上运行，push 与手动 run 上它的 Worker CLI contracts、macOS 专属 Vitest 文件与 worker ownership 恢复测试由计划 E2E 耗时最短的那个 `ci-macos` 分片运行。该 run 不会被后续 push 取消：一个在跑、最新的排队、更旧的排队项被丢弃，因此每个 run 覆盖上次以来的全部合并。红 run 由 `main-status` job 自动打开（或追加评论到）带 `ci-red` 标签的 issue，下一个绿 run 自动评论并关闭它；不要手动开关该 issue。只因 runner 未分配而失败的 attempt（失败的 job 都没有 runner，且带 “not acquired” 注解；注解读不到时不算）不开也不关该 issue，因为 `main` 只是未验证；`ci-capacity-rerun.yml` 对这样的 attempt 自动重跑：第 1 至 6 次 attempt 都可重跑，第 7 次不再重跑（`MAX_RERUN_ATTEMPT`，`scripts/lib/ci-capacity-rerun.mjs`），且要求 run 仍是最新（push：提交仍是 `main` 的最新；PR：仍打开且 head 未变），PR run 同样适用；真实失败从不自动重跑，判定逻辑共用 `scripts/lib/ci-job-classes.mjs`。合并者负责响应，issue 未关闭期间，下一次合并必须是修复或回滚。改动终端与 PTY 层、窗口生命周期、文件系统路径、原生菜单与快捷键、字体与渲染时，合并前先在分支上手动触发完整 run（Actions 中对 `CI` 使用 `workflow_dispatch`，选择该分支，不要选 `main`：在 `main` 上手动触发会与 push run 共用队列，可能顶替一个正在排队的 push run）。合并后与手动 run 上，macOS 分片与 Windows E2E 步骤的失败用例重试一次（pull request 上不重试，背景见[CI 与 E2E 说明](#windows-e2e-重试的背景)），重试通过的用例报告为 flaky，不使 `main` 变红：两者在 E2E 步骤之后运行 `scripts/check-e2e-retried-tests.mjs`，靠重试通过的用例成为“Test passed only on a retry”警告注解，该步骤不使 job 变红（#696）。定时 nightly 发布取 `main` 上最新一个 CI push run 为绿的提交构建，不是 `main` 的最新提交；没有绿 run 时跳过并给出原因。 |

`main` 的 `CI required` 规则集把 PR 合并前的 CI 变成硬门禁：唯一的 required check 是 `ci.yml` 的 `PR checks` job（`pr-checks`），它等待 PR 上运行的全部 job，任一结果不是 success（包括 cancelled 与 skipped）即失败；它用 `always()` 而不是 `!cancelled()`，因为被跳过的 job 对 required check 报告为通过。新增 PR job 必须加入它的 `needs`（`tests/unit/scripts/ci-required-check.spec.ts` 检查）；容量重跑把它归为 derived，不当作失败原因（`scripts/lib/ci-job-classes.mjs`）。该规则集没有 bypass，管理员也不能合并红 PR；GitHub Actions 整体故障时，只能由仓库管理员在 Settings → Rules 临时停用它，恢复后立即启用。

Ubuntu job 的 Playwright 浏览器都经 `.github/actions/install-playwright-browsers` 安装（`.deb` 缓存，安装前按签名包索引校验 SHA256；安装步骤 15 分钟后失败，#749）。新增需要浏览器的 Ubuntu job 也用这个 action（`tests/unit/scripts/ci-e2e-browser-provisioning.spec.ts` 检查现有两处）。缓存键与校验细节见[CI 与 E2E 说明](#playwright-浏览器安装缓存)。

发布构建的打包应用 smoke：`release.yml` 的每个构建 job（nightly 经它调用）在构建后运行 `scripts/smoke-packaged-app.mjs`，启动打包产物（Linux 为提取后的发布 AppImage，macOS 为构建出的 .app，Windows 为静默安装的 NSIS 安装包），不开启任何测试钩子，断言窗口渲染、终端输出回到应用（node-pty）、重启后节点仍在（better-sqlite3）、内置 CLI 以安装 launcher 的方式应答；Linux 另外下载上一个稳定版的 AppImage 写入数据，再用新构建打开同一 profile。Linux 在隔离 profile 中运行；macOS 与 Windows 的 Electron 不跟随环境变量，只在 CI 且 profile 不存在时运行。检查失败时 job 失败并点名检查项。逻辑在 `scripts/lib/packaged-app-smoke.mjs`（单测 `tests/unit/scripts/packaged-app-smoke.spec.ts`）。该检查不对签名作任何断言：未经下载的构建没有隔离属性，Gatekeeper 不检查它。macOS 构建只有 ad-hoc 签名（`package.json` 的 `build.mac.identity: "-"`，没有 Developer ID），由 smoke 之前的 `Verify macOS app signatures` 步骤对 zip 与 DMG 里的 .app 运行 `codesign --verify --deep --strict` 并要求签名封存了资源（`Sealed Resources`）；electron-builder 26.15 起找不到证书时不再自动补 ad-hoc 签名，0.6.0 因此发出了未封签、被 Gatekeeper 判为“已损坏”的 arm64 包。配置与该步骤由 `tests/unit/scripts/macos-adhoc-signing.spec.ts` 守护。

E2E 选组规则维护在 `scripts/precommit-e2e-selection.mjs`。快速门禁输出选中组、原因和测试文件，固定覆盖启动、终端创建、重启后可输入；插件、Agent（启动参数、终端状态恢复、CLI 等待 Agent；匹配 `src` 下路径含 agent 的源码）、共享窗口、Space、设置、连接、Sidebar 和文件相关改动追加对应组。删除、重命名、CSS、配置与未知源码也必须参与判断；未知范围扩大代表组并明确提示，不能静默跳过。代表组选取不等于完整依赖分析：开发者仍须为本次修改的不变量补跑直接相关用例。曾捕获真实产品缺陷的测试优先进入快速组。

E2E 数量门禁：`pnpm e2e:budget` 用 Playwright `--list` 检查全部 Electron 用例（含 skip 和平台专属声明），不启动 Electron。稳定 ID 为所属 spec 文件 + 完整参数化标题路径，不含行号；平台条件用 `test.skip`，不要按 OS 隐藏声明。基线在 `tests/e2e/budget/cases-*.json`。新增/重命名须执行 `pnpm e2e:budget:update --reason "Desktop: 所需边界和独有断言"`（也可用 `browser:` / `native:`）；理由随每个新 ID 进入 diff。删除后执行 `pnpm e2e:budget:update` 锁定下降。`verify:checks` 在 staged E2E/枚举配置变化时执行，CI 静态检查始终执行。

Ubuntu/macOS 每个 Electron 分片保留 list 日志并上传 `e2e-durations-<OS>-<shard>` JSON artifact（成功或失败均上传）。CI 的 `e2e-duration-summary` job summary 展示总串行/分片耗时、最慢 20 例、新增超过 15 秒的用例和相对 `tests/e2e/budget/duration-*.json` 中位数基线的增长。计时仅供观察；缺失、损坏或中断报告显示警告，不阻断 CI，也不视为节省。基线来源和更新方法见该目录的 `README.md`。

Ubuntu 五个分片、macOS 三个分片，数量只在 `scripts/lib/e2e-shards.mjs` 的 `E2E_SHARD_COUNTS` 定义；workflow 的 matrix 必须与之相等（`tests/unit/scripts/ci-e2e-budget.spec.ts` 校验），运行行不再带 `--shards`。分片由 `scripts/plan-e2e-shards.mjs` 按文件内用例的 OS 基线耗时之和分配，不拆文件；新文件/未计时用例采用该 OS 正数基线的中位数，无样本时为 10 秒；只有显式零值计为未运行，缺失记录不能当作 skip；刷新耗时基线即重新平衡分片；静态 job 与每个分片执行前均校验完整、互斥、无非必要空分片。本地查看计划：`node scripts/plan-e2e-shards.mjs --os ubuntu`（也支持 `macos`；加 `--shard 1 --run` 执行该分片；`--shards <n>` 仅作本地覆盖，`--check` 不接受它）；原有 `pnpm test:e2e --shard=1/3` 和 pre-commit 选组保持不变。分配规则（LPT、同分次序、无样本基线）与 `--expect` 见[CI 与 E2E 说明](#e2e-分片规划)。

Ubuntu 分片步骤设 `OPENCOVE_E2E_WORKERS: '2'`：两个 Playwright worker 各有自己的 Xvfb display（`scripts/e2e-xvfb-global-setup.mjs`，仅 Linux）、app 实例与 userData；同一文件内的用例仍在同一 worker 中按序执行。重复变更 spec 的步骤、macOS、Windows 和本地默认都是 1 个 worker（`tests/unit/scripts/e2e-workers.spec.ts` 校验只有该步骤设置它）。因此 E2E 用例不能假定本机只有自己一个 app：不监听固定端口，产物写到 `testInfo.outputPath()` 或 `mkdtemp` 目录，不写固定路径。实测数据与 Ubuntu 耗时基线的偏移见[CI 与 E2E 说明](#ubuntu-分片的两个-worker)。

Dependabot 的 PR 跳过 PR 描述检查，其余检查照常。postinstall 由 `scripts/install-electron.mjs` 下载 Electron，失败时在新进程中重试，最多 4 次。改变某平台的 E2E worker 数之后，要按 `tests/e2e/budget/README.md` 刷新该平台的耗时基线。

## E2E 提速：为什么不共享 app 进程

- **E2E 提速先削减用例本身，不共享 app 进程**：实测一次 Electron 启动、首屏、种子写入到关闭约 1.6 秒（其中进程启动约 1.0 秒），平均每个 spec 文件不到 2 个用例，按文件共享 app 进程在 macOS 上最多省约 1.5 分钟，还会引入用例间状态泄漏。提速优先把非渲染断言下沉到 unit/contract，或缩短慢用例中的等待与重复路径；用 `node scripts/report-e2e-durations.mjs` 读 CI 耗时 artifact 定位慢用例，再看慢用例的 step 时间线：单个异常 step 会藏在“种子写入”里，例如把 4 MB 图片以 `Array.from` 传给 `page.evaluate`，Playwright 逐元素序列化，每次约 7 秒；大块二进制改传 base64。

## Playwright 浏览器安装缓存

Ubuntu job 的 Playwright 浏览器都经 `.github/actions/install-playwright-browsers` 安装：apt 下载的 `.deb` 存进 Actions 缓存（按 runner 镜像版本、浏览器和 Playwright 版本分键），安装前归档目录里已有的每个 `.deb` 都先按刚更新的签名包索引校验 SHA256，不符的删掉重下（apt 自己只比较大小），所以 runner 的 apt 镜像只需提供包索引（约 13 MB）和缓存缺少的包；镜像变慢时安装步骤仍在 15 分钟后失败（#749）。新增需要浏览器的 Ubuntu job 也用这个 action（`tests/unit/scripts/ci-e2e-browser-provisioning.spec.ts` 检查现有两处）。

## E2E 分片规划

Ubuntu 五个分片、macOS 三个分片，数量只在 `scripts/lib/e2e-shards.mjs` 的 `E2E_SHARD_COUNTS` 定义；规划器、耗时报告和 CI 接线测试都读它，workflow 的 matrix 必须与之相等（`tests/unit/scripts/ci-e2e-budget.spec.ts` 校验），运行行不再带 `--shards`。分片用 `scripts/plan-e2e-shards.mjs` 按文件内用例的 OS 基线耗时之和做 LPT 分配（最长文件先放入最轻分片；文件同分按路径，分片同分按文件数和编号），不拆文件。新文件/未计时用例采用该 OS 正数基线的中位数，无样本时为 10 秒；只有显式零值计为未运行，缺失记录不能当作 skip。刷新耗时基线即重新平衡分片。`e2e-duration-summary` 通过 `--expect` 得知本次 run 含哪些平台（pull request 为 `ubuntu`，其余为 `ubuntu,macos`），不含的平台不读取、不告警，summary 标注 not in this run。静态 job 与每个分片执行前均校验完整、互斥、无非必要空分片，文件列表仍通过 `pnpm test:e2e` 运行；JSON summary 并列展示计划与实测分钟数。

本地查看计划：`node scripts/plan-e2e-shards.mjs --os ubuntu`（也支持 `macos`，按各自的分片数；加 `--shard 1 --run` 执行该分片）。`--shards <n>` 仅作本地查看其他分法的覆盖，`--check` 不接受它。原有 `pnpm test:e2e --shard=1/3` 和 pre-commit 选组保持不变。

## Ubuntu 分片的两个 worker

2026-12-02 与 2026-12-09 各做三次手动 run（五个 Ubuntu 分片 × 2 worker，其余 job 不跑），六次全部通过、无重试。12-09 的三次与同日两个 1 worker 的 pull request run 相比：

| | 1 worker（48283046645、48284926607） | 2 worker（48281151936、48283600857、48285846157） |
| --- | --- | --- |
| 最慢分片的 E2E 步骤 | 13.4、13.5 分钟 | 11.0、8.6、7.9 分钟 |
| 五个分片 E2E 步骤之和 | 53.6、55.0 分钟 | 42.5、39.3、38.3 分钟 |

吞吐约为 1.4 倍而不是 2 倍：runner 只有 4 个 vCPU，两个 Electron 同时运行时单个用例变慢。同一份代码的 duration 报告里，Ubuntu 串行合计从 54.0 分钟升到 74.3 分钟，而各分片 wall 时间之和从 54.3 降到 37.5 分钟。这是 worker 数的偏移，不是用例变慢，而且各用例的偏移不同：用 1 worker 的耗时规划时，最长分片的串行耗时可达最短分片的近 2 倍。Ubuntu 耗时基线已于 2026-12-30 用三个 2 worker 的 `main` run 刷新（见 `tests/e2e/budget/README.md`）；改变 worker 数之后要再刷新一次。

只改这一个步骤：Xvfb 每 worker 一个 display 只在 Linux 可用；macOS runner 只有 3 个 vCPU，窗口焦点和 Dock 为整机共享；重复变更 spec 的步骤只跑少数文件，并行几乎省不下时间。用例在同一台机器上与另一个 app 同时运行，所以不能监听固定端口或写固定路径（`plugins.*.spec.ts` 的截图原先写到 `/tmp` 下的固定目录，已改为 `testInfo.outputPath()`）。

## 为什么提交共变索引

- **为什么提交索引**：它让 50 个提交的浅克隆、1 个提交的 CI 检出和完整本地克隆得到同样的答案，PR 检查与 Agent 本地看到的一致。索引是生成物，不要手改（`AGENTS.md` 规则 3）：`pnpm impact:index` 需要完整历史（浅克隆会拒绝并提示 `git fetch --unshallow`），`pnpm impact:index --check` 从记录的 `throughCommit` 重建并逐字节比较，PR 修改索引时 CI 会运行它。维护者约每月运行一次 `pnpm impact:index` 并作为单独提交；超过 45 天输出会给出过期警告。

## 覆盖率超时的实测数据

- 覆盖率运行（`pnpm test:coverage`，只在 `main` 的 push run 中执行）把用例默认超时设为 30 秒，其余运行保持 Vitest 默认的 5 秒：插桩使 CPU 密集用例慢约 4 倍（CI 实测 1.0 秒变为 3.8 至 4.2 秒，慢 runner 上超过 5 秒）。因此只在覆盖率下超时的用例不要单独加超时参数；本身就需要更久的用例显式写出超时并注明实测值。该参数由 `tests/unit/scripts/coverage-timeout.spec.ts` 校验。

## E2E 重试例外原文

-   `pnpm pre-commit` 与 CI 的 required Electron/Web continuity gates 固定使用 `OPENCOVE_E2E_RETRIES=0` 且关闭 crash fallback。例外只有两处，都只在合并后 `main` 与手动 run 上各重试一次：`ci-macos` 分片（macOS 的完整 E2E 只在合并后运行，见 #696）与 Windows E2E 步骤；pull request 上一律不重试。重试通过的用例由 `scripts/check-e2e-retried-tests.mjs` 报告为警告注解，不使 job 变红。本地诊断命令可以显式覆盖，但 retry/fallback 结果不能作为合并证据。

## 平台专属 Vitest 步骤

平台专属用例写在 `*.windows.spec.ts` / `*.mac.spec.ts` 里，是因为 CI 的 Windows 与 macOS job 用 Vitest 的文件名过滤选择这些文件：Windows 步骤是 `pnpm exec vitest run --pool=forks --maxWorkers=1 ".windows.spec." --exclude <文件> …`，macOS 步骤是同样命令加 `".mac.spec."`（位置参数是子串过滤，不是 glob，作用于 `vitest.config.ts` 两个 project（`.ts` 用 node，`.tsx` 用 happy-dom）的 `include`/`exclude`，命令行的 `--exclude` 由同文件里的插件传给它们，所以 `tests/e2e` 不会被选中）。新增文件无需有人去改 CI 列表。Windows 步骤排除的文件都在同一个 job 里有自己的步骤：`windowsNativeArguments.windows.spec.ts` 需要 Electron + WSL，`cliPathInstaller.wsl.windows.spec.ts` 在 WSL guest 准备好之后才能跑（#839）；新的排除必须在步骤上方的注释里写出文件名和 issue 编号，由 `tests/unit/scripts/ci-platform-vitest.spec.ts` 检查，该测试还要求两个步骤没有 `if:` 与 `continue-on-error`、命令不被 `-t` 之类的参数收窄。移动一个用例时：保留原来的闸门，共享夹具移到 `*.helpers.ts`，E2E 用例还要执行 `pnpm e2e:budget:update --reason "…"`。

## Windows E2E 重试的背景

2026-11 至 2026-12-09，Windows E2E 步骤在所有 run 上（包括 pull request）重试一次。原因是 Electron 41 上重载处的渲染进程崩溃（#698）：首个错误是 Playwright 在 `page.reload` 丢失页面（`Page crashed`），进程诊断记录渲染进程以访问冲突退出（exit code -1073741819），约五次 run 出现一次，与被测改动无关。pull request 上只接受首次失败正是该崩溃的用例，每个 run 至多两个（审计的 107 个 PR Windows job 中，有 10 个出现两次，没有三次）；其他靠重试通过的用例使 job 失败（`check-e2e-retried-tests.mjs --enforce`）。

升级到 Electron 45（#864，`ea6430f7`）后，该崩溃不再出现：升级 PR 的 27 次尝试为 0 次（Electron 41 上 23 次尝试中有 8 次），之后 7 天的 147 个 CI run（68 个 PR、39 个 push、40 个手动）也是 0 次。因此取消了 pull request 上的例外，同时删除了崩溃识别逻辑：Windows E2E 步骤与 macOS 分片一样，只在合并后与手动 run 上重试一次并报告。
