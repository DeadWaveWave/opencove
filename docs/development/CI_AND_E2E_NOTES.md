# CI 与 E2E 说明（从 `DEVELOPMENT.md` 移出的背景与细节）

本文是 `DEVELOPMENT.md` 中被移出的原文：实测数据、分配规则细节、某条规则的来历。规则本身仍在 `DEVELOPMENT.md`，那里的链接指向这里的对应小节。各段原文按原样移入，没有改写。

## E2E 提速：为什么不共享 app 进程

- **E2E 提速先削减用例本身，不共享 app 进程**：实测一次 Electron 启动、首屏、种子写入到关闭约 1.6 秒（其中进程启动约 1.0 秒），平均每个 spec 文件不到 2 个用例，按文件共享 app 进程在 macOS 上最多省约 1.5 分钟，还会引入用例间状态泄漏。提速优先把非渲染断言下沉到 unit/contract，或缩短慢用例中的等待与重复路径；用 `node scripts/report-e2e-durations.mjs` 读 CI 耗时 artifact 定位慢用例，再看慢用例的 step 时间线：单个异常 step 会藏在“种子写入”里，例如把 4 MB 图片以 `Array.from` 传给 `page.evaluate`，Playwright 逐元素序列化，每次约 7 秒；大块二进制改传 base64。

## Playwright 浏览器安装缓存

Ubuntu job 的 Playwright 浏览器都经 `.github/actions/install-playwright-browsers` 安装：apt 下载的 `.deb` 存进 Actions 缓存（按 runner 镜像版本、浏览器和 Playwright 版本分键），安装前归档目录里已有的每个 `.deb` 都先按刚更新的签名包索引校验 SHA256，不符的删掉重下（apt 自己只比较大小），所以 runner 的 apt 镜像只需提供包索引（约 13 MB）和缓存缺少的包；镜像变慢时安装步骤仍在 15 分钟后失败（#749）。新增需要浏览器的 Ubuntu job 也用这个 action（`tests/unit/scripts/ci-e2e-browser-provisioning.spec.ts` 检查现有两处）。

## E2E 分片规划

Ubuntu 五个分片、macOS 三个分片，数量只在 `scripts/lib/e2e-shards.mjs` 的 `E2E_SHARD_COUNTS` 定义；规划器、耗时报告和 CI 接线测试都读它，workflow 的 matrix 必须与之相等（`tests/unit/scripts/ci-e2e-budget.spec.ts` 校验），运行行不再带 `--shards`。分片用 `scripts/plan-e2e-shards.mjs` 按文件内用例的 OS 基线耗时之和做 LPT 分配（最长文件先放入最轻分片；文件同分按路径，分片同分按文件数和编号），不拆文件。新文件/未计时用例采用该 OS 正数基线的中位数，无样本时为 10 秒；只有显式零值计为未运行，缺失记录不能当作 skip。刷新耗时基线即重新平衡分片。`e2e-duration-summary` 通过 `--expect` 得知本次 run 含哪些平台（pull request 为 `ubuntu`，其余为 `ubuntu,macos`），不含的平台不读取、不告警，summary 标注 not in this run。静态 job 与每个分片执行前均校验完整、互斥、无非必要空分片，文件列表仍通过 `pnpm test:e2e` 运行；JSON summary 并列展示计划与实测分钟数。

本地查看计划：`node scripts/plan-e2e-shards.mjs --os ubuntu`（也支持 `macos`，按各自的分片数；加 `--shard 1 --run` 执行该分片）。`--shards <n>` 仅作本地查看其他分法的覆盖，`--check` 不接受它。原有 `pnpm test:e2e -- --shard=1/3` 和 pre-commit 选组保持不变。

## 为什么提交共变索引

- **为什么提交索引**：它让 50 个提交的浅克隆、1 个提交的 CI 检出和完整本地克隆得到同样的答案，PR 检查与 Agent 本地看到的一致。索引是生成物，不要手改（`AGENTS.md` 规则 3）：`pnpm impact:index` 需要完整历史（浅克隆会拒绝并提示 `git fetch --unshallow`），`pnpm impact:index --check` 从记录的 `throughCommit` 重建并逐字节比较，PR 修改索引时 CI 会运行它。维护者约每月运行一次 `pnpm impact:index` 并作为单独提交；超过 45 天输出会给出过期警告。

## 覆盖率超时的实测数据

- 覆盖率运行（`pnpm test:coverage`，只在 `main` 的 push run 中执行）把用例默认超时设为 30 秒，其余运行保持 Vitest 默认的 5 秒：插桩使 CPU 密集用例慢约 4 倍（CI 实测 1.0 秒变为 3.8 至 4.2 秒，慢 runner 上超过 5 秒）。因此只在覆盖率下超时的用例不要单独加超时参数；本身就需要更久的用例显式写出超时并注明实测值。该参数由 `tests/unit/scripts/coverage-timeout.spec.ts` 校验。

## E2E 重试例外原文

-   `pnpm pre-commit` 与 CI 的 required Electron/Web continuity gates 固定使用 `OPENCOVE_E2E_RETRIES=0` 且关闭 crash fallback（例外只有两处，各重试一次：合并后 `main` 与手动 run 上的 `ci-macos` 分片，以及各 run 上的 Windows E2E 步骤，因其在重载处的渲染进程崩溃与被测改动无关，约五次 run 出现一次（#698）；pull request 上该步骤只接受因这一崩溃而重试通过的用例，其他重试通过的用例仍使 job 失败，见“合并后”一行）；本地诊断命令可以显式覆盖，但 retry/fallback 结果不能作为合并证据。

## 平台专属 Vitest 步骤

平台专属用例写在 `*.windows.spec.ts` / `*.mac.spec.ts` 里，是因为 CI 的 Windows 与 macOS job 用 Vitest 的文件名过滤选择这些文件：Windows 步骤是 `pnpm exec vitest run --pool=forks --maxWorkers=1 ".windows.spec." --exclude <一个文件>`，macOS 步骤是同样命令加 `".mac.spec."`（位置参数是子串过滤，不是 glob，作用于根配置的 `include`/`exclude`，所以 `tests/e2e` 不会被选中）。新增文件无需有人去改 CI 列表。Windows 步骤唯一的排除项是 `windowsNativeArguments.windows.spec.ts`，它有自己的 Electron + WSL 步骤；其他排除必须在步骤上方的注释里写出文件名和 issue 编号，由 `tests/unit/scripts/ci-platform-vitest.spec.ts` 检查，该测试还要求两个步骤没有 `if:` 与 `continue-on-error`、命令不被 `-t` 之类的参数收窄。移动一个用例时：保留原来的闸门，共享夹具移到 `*.helpers.ts`，E2E 用例还要执行 `pnpm e2e:budget:update --reason "…"`。

## Windows E2E 重试的背景

以下是“快速迭代与完整回归”表中“合并后”一行的原文（`DEVELOPMENT.md` 里该行保留规则，去掉了括注的背景）：

| 合并后 | `main` 上的 push run 运行完整 macOS E2E（`ci-macos` 三个分片），必须为绿。该 run 不会被后续 push 取消：一个在跑、最新的排队、更旧的排队项被丢弃，因此每个 run 覆盖上次以来的全部合并。红 run 由 `main-status` job 自动打开（或追加评论到）带 `ci-red` 标签的 issue，下一个绿 run 自动评论并关闭它；不要手动开关该 issue。合并者负责响应，issue 未关闭期间，下一次合并必须是修复或回滚。改动终端与 PTY 层、窗口生命周期、文件系统路径、原生菜单与快捷键、字体与渲染时，合并前先在分支上手动触发完整 run（Actions 中对 `CI` 使用 `workflow_dispatch`，选择该分支，不要选 `main`：在 `main` 上手动触发会与 push run 共用队列，可能顶替一个正在排队的 push run）。合并后的 macOS 分片失败时重试一次，重试通过的用例报告为 flaky，不使 `main` 变红；Windows E2E 步骤在所有 run 上重试一次（其在重载处的渲染进程崩溃与被测改动无关，约五次 run 出现一次，#698）：pull request 上，只有首次失败正是该崩溃的用例才允许靠重试通过（该次尝试的首个错误是 Playwright 在 `page.reload` 丢失页面，且进程诊断记录渲染进程以访问冲突退出），每个 run 至多两个；其他靠重试通过的用例、第三个这样的崩溃、失败的用例或与 Playwright 自身计数不符的报告都使 job 失败（`scripts/check-e2e-retried-tests.mjs --enforce`）；合并后与手动 run 上只报告、不判红。`ci-macos` 分片在 E2E 步骤之后用 `--report-only` 运行同一脚本，靠重试通过的用例成为“Test passed only on a retry”警告注解，该步骤不使 job 变红（#696）。定时 nightly 发布取 `main` 上最新一个 CI push run 为绿的提交构建，不是 `main` 的最新提交；没有绿 run 时跳过并给出原因。push 与手动 run 不运行 `macos-platform`：其 Worker CLI contracts、macOS 专属 Vitest 文件与 worker ownership 合约在计划 E2E 时间最短的 `ci-macos` 分片中运行（每个 run 三个 macOS job）。若一次尝试仅因 macOS runner 容量而不绿（job 没有 runner、没有步骤，约 15 分钟后被 GitHub 取消），`main-status` 不开也不关 `ci-red` issue（只在已开的 issue 上评论），`ci-capacity-rerun` workflow 对仍是最新的 run 自动重跑一次失败的 job（仅第 1 次尝试；有真实失败时从不自动重跑） |
