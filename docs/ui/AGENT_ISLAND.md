# Agent Island

> 关联：提醒的路由与通道开关见 [Agent attention](../agent/ATTENTION.md)。

顶栏右侧的 Agent 胶囊、它打开的列表，以及 Agent 开始等你时从胶囊下出现的卡片，合起来叫
Agent island。三者读同一份 Agent 模型（`summarizeAgentActivity`，与侧栏一致），点哪里都走同一个
聚焦跳转。

## 胶囊

- 没有底色的一句话：有 Agent 等你时是琥珀色暂停符和「N 个需要你」；只有 Agent 在工作时是三个青色点和
  数量；没有 Agent 等待或工作时隐藏。
- 「等你」包括两种：卡在提示上的 Agent（运行状态 `waiting`），以及结束了一轮、卡片出过但你还没回应的
  Agent（`useAgentAttentionStore`，见 [Agent attention](../agent/ATTENTION.md#unanswered-agents)）。
  单个 Agent 的状态分别显示「需要你回复」（或「需要批准 / 有问题想问你 / 计划待审阅」）与「已完成」；聚合显示「需要你」，计数不变。
  后者的等待时长从卡片出现算起。侧栏的项目标记和 Agent 行都读同一份。
- 悬停 150ms 预览列表，离开留 300ms 余量；单击或 Enter 固定打开，ArrowDown 打开并聚焦第一行。
  悬停预览不抢焦点，也不替换顶栏里已经打开的其他面板。列表与控制中心共用右上角，打开一个会关闭另一个。

## 列表

- 应用里唯一列出「谁在等你」的地方：先列等你的 Agent，再列工作中的。每行是 provider 标记、标题、等了多久
  （工作中则是这一轮已用的时间），第二行是它需要什么和「项目 / Space」；provider 报告了问题原文时，
  问题也显示在这里（最多两行）。隐藏的 Agent 也会列出。
- 方向键、Home、End 在行间移动并循环，Escape 关闭并把焦点还给胶囊。

## 卡片

一个 Agent 结束一轮时，路由（`createAgentAttentionRouter`）决定是否出卡片；卡片仍是每个 Agent 一张，
同一个 Agent 再结束一轮是一张新卡片（`islandCardKey` = id + 出现时间）。

- **位置**：右边缘与胶囊对齐，在胶囊下方 12px，离窗口边缘至少 12px。胶囊未测量到时
  （隐藏或零宽）退回顶栏下方右侧。层级用 `--cove-z-popover`，对话框会盖住它。
- **内容**：provider 标记、标题、「已完成」和对勾（若已进入新的阻塞，则是琥珀色暂停符和对应阻塞状态）、
  上下文（项目，以及设置里打开的任务、Space、分支、PR），右上角 ✕。
  标题取自提醒快照；provider 与状态实时读 Agent 模型。
- **倒计时**：底边一条细线在 6 秒内缩短到零，然后卡片在 150ms 内收回胶囊，Agent 留在胶囊里继续等你。
  指针停在卡片堆上、焦点在卡片堆内，或 OpenCove 不在前台时，所有卡片暂停计时；暂停保留剩余时间。
  前台状态由 main 按窗口判断（`window-chrome:get-focus` / `window-chrome:focus-changed`），
  渲染层不自己猜。
- **堆叠**：最多 3 张，新的在前；旧卡收在后面，每张向下多露 8px、缩小 4%，只画外框。
  指针或焦点进入时按各自高度展开，间距 8px。被新卡挤到第 4 张的直接收回胶囊，前面的卡收回后
  不会再冒出来。
- **结束**：分「收回」和「回应」两种，参照 macOS 横幅进通知中心。
  - 收回：倒计时结束、被挤出前 3 张、打开胶囊列表（列表里本来就有它们，列表开着时新到的也直接收回）。
    Agent 仍算等你。
  - 回应：✕，或从任何入口跳到该 Agent（卡片、列表、侧栏、命令中心、系统通知，
    都走 `handleSelectAgentNode`）。Agent 重新工作时也会清除。
- **动效**：减弱动态下没有入场与收回动画，倒计时照常计时。

## 不变式

- 一次状态变化最多一张卡片、一次声音、一条系统通知（见 [Agent attention](../agent/ATTENTION.md)）。
- 卡片、列表、侧栏、命令中心、系统通知点击都用同一个聚焦函数，跳过去就算回应。
- 收回从不回应：胶囊里等你的 Agent 只在 ✕、跳转或它重新工作时离开。

## 测试

- 卡片堆、倒计时与暂停、收回与回应、列表并入：`AgentIsland.spec.tsx`。
- 未回应的 Agent：`useAgentAttentionStore.spec.ts`、`agentActivitySummary.spec.ts`；侧栏：
  `Sidebar.navigation.spec.tsx`。
- 倒计时剩余时间：`useIslandCountdown.spec.tsx`。
- 窗口前台状态：`useWindowFocused.spec.tsx`、`tests/unit/app/windowFocus.spec.ts`。
- 胶囊与列表：`AppHeaderAgentActivity.spec.tsx`。
- 端到端：`tests/e2e/workspace-canvas.agent-island.spec.ts`（卡片在胶囊下、不在前台时不收回、在前台 6 秒后收回而胶囊仍显示等你、从列表跳过去后胶囊消失）。E2E 的窗口是 `inactive` 模式，从不获得焦点，
  所以卡片默认一直暂停；测试用 `BrowserWindow.emit('focus')` 模拟回到前台。
