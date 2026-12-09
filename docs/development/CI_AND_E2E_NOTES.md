# CI 与 E2E 说明（从 `DEVELOPMENT.md` 移出的背景与细节）

本文是 `DEVELOPMENT.md` 中被移出的原文：实测数据、分配规则细节、某条规则的来历。规则本身仍在 `DEVELOPMENT.md`，那里的链接指向这里的对应小节。各段原文按原样移入，没有改写。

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

吞吐约为 1.4 倍而不是 2 倍：runner 只有 4 个 vCPU，两个 Electron 同时运行时单个用例变慢。同一份代码的 duration 报告里，Ubuntu 串行合计从 54.0 分钟升到 74.3 分钟，而各分片 wall 时间之和从 54.3 降到 37.5 分钟。所以 `e2e-duration-summary` 的 Ubuntu 增长行在耗时基线用 2 worker 的 run 刷新之前约为 +27%，这是 worker 数的偏移，不是用例变慢；分片规划只看各文件耗时的相对大小，不受影响。

只改这一个步骤：Xvfb 每 worker 一个 display 只在 Linux 可用；macOS runner 只有 3 个 vCPU，窗口焦点和 Dock 为整机共享；重复变更 spec 的步骤只跑少数文件，并行几乎省不下时间。用例在同一台机器上与另一个 app 同时运行，所以不能监听固定端口或写固定路径（`plugins.*.spec.ts` 的截图原先写到 `/tmp` 下的固定目录，已改为 `testInfo.outputPath()`）。

## 为什么提交共变索引

- **为什么提交索引**：它让 50 个提交的浅克隆、1 个提交的 CI 检出和完整本地克隆得到同样的答案，PR 检查与 Agent 本地看到的一致。索引是生成物，不要手改（`AGENTS.md` 规则 3）：`pnpm impact:index` 需要完整历史（浅克隆会拒绝并提示 `git fetch --unshallow`），`pnpm impact:index --check` 从记录的 `throughCommit` 重建并逐字节比较，PR 修改索引时 CI 会运行它。维护者约每月运行一次 `pnpm impact:index` 并作为单独提交；超过 45 天输出会给出过期警告。

## 覆盖率超时的实测数据

- 覆盖率运行（`pnpm test:coverage`，只在 `main` 的 push run 中执行）把用例默认超时设为 30 秒，其余运行保持 Vitest 默认的 5 秒：插桩使 CPU 密集用例慢约 4 倍（CI 实测 1.0 秒变为 3.8 至 4.2 秒，慢 runner 上超过 5 秒）。因此只在覆盖率下超时的用例不要单独加超时参数；本身就需要更久的用例显式写出超时并注明实测值。该参数由 `tests/unit/scripts/coverage-timeout.spec.ts` 校验。

## E2E 重试例外原文

-   `pnpm pre-commit` 与 CI 的 required Electron/Web continuity gates 固定使用 `OPENCOVE_E2E_RETRIES=0` 且关闭 crash fallback。例外只有两处，都只在合并后 `main` 与手动 run 上各重试一次：`ci-macos` 分片（macOS 的完整 E2E 只在合并后运行，见 #696）与 Windows E2E 步骤；pull request 上一律不重试。重试通过的用例由 `scripts/check-e2e-retried-tests.mjs` 报告为警告注解，不使 job 变红。本地诊断命令可以显式覆盖，但 retry/fallback 结果不能作为合并证据。

## 平台专属 Vitest 步骤

平台专属用例写在 `*.windows.spec.ts` / `*.mac.spec.ts` 里，是因为 CI 的 Windows 与 macOS job 用 Vitest 的文件名过滤选择这些文件：Windows 步骤是 `pnpm exec vitest run --pool=forks --maxWorkers=1 ".windows.spec." --exclude <一个文件>`，macOS 步骤是同样命令加 `".mac.spec."`（位置参数是子串过滤，不是 glob，作用于根配置的 `include`/`exclude`，所以 `tests/e2e` 不会被选中）。新增文件无需有人去改 CI 列表。Windows 步骤唯一的排除项是 `windowsNativeArguments.windows.spec.ts`，它有自己的 Electron + WSL 步骤；其他排除必须在步骤上方的注释里写出文件名和 issue 编号，由 `tests/unit/scripts/ci-platform-vitest.spec.ts` 检查，该测试还要求两个步骤没有 `if:` 与 `continue-on-error`、命令不被 `-t` 之类的参数收窄。移动一个用例时：保留原来的闸门，共享夹具移到 `*.helpers.ts`，E2E 用例还要执行 `pnpm e2e:budget:update --reason "…"`。

## Windows E2E 重试的背景

2026-11 至 2026-12-09，Windows E2E 步骤在所有 run 上（包括 pull request）重试一次。原因是 Electron 41 上重载处的渲染进程崩溃（#698）：首个错误是 Playwright 在 `page.reload` 丢失页面（`Page crashed`），进程诊断记录渲染进程以访问冲突退出（exit code -1073741819），约五次 run 出现一次，与被测改动无关。pull request 上只接受首次失败正是该崩溃的用例，每个 run 至多两个（审计的 107 个 PR Windows job 中，有 10 个出现两次，没有三次）；其他靠重试通过的用例使 job 失败（`check-e2e-retried-tests.mjs --enforce`）。

升级到 Electron 45（#864，`ea6430f7`）后，该崩溃不再出现：升级 PR 的 27 次尝试为 0 次（Electron 41 上 23 次尝试中有 8 次），之后 7 天的 147 个 CI run（68 个 PR、39 个 push、40 个手动）也是 0 次。因此取消了 pull request 上的例外，同时删除了崩溃识别逻辑：Windows E2E 步骤与 macOS 分片一样，只在合并后与手动 run 上重试一次并报告。
