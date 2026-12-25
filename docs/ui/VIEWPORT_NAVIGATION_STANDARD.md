# Viewport Navigation Standard

本规范定义 OpenCove 画布中的定位导航行为，确保从不同入口进入目标区域时体验一致、可预期。

> 关联全局 UI 规范：`docs/ui/README.md`

## 1. 标准动作

当触发“节点定位导航”时，统一执行：

1. 将目标节点中心作为视口中心；
2. 将画布缩放切换到目标缩放（默认 `zoom = 1`，可配置）；
3. 使用用户选择的视口转移效果；系统减少动态效果开启时直接定位。

当触发“区域定位导航”时，统一执行：

1. 将目标 flow 坐标作为视口中心；
2. 保持当前画布缩放不变；
3. 使用用户选择的视口转移效果；系统减少动态效果开启时直接定位。

## 2. 触发入口

### 2.1 点击左侧 `Agents` 列表项

- 必须执行“定位 + 目标缩放”；
- 不受设置开关影响（始终生效）；
- 目标节点为被点击的 Agent 节点。

### 2.2 点击节点窗口本体

- 默认执行“定位 + 目标缩放”；
- 受设置项控制：`focusNodeOnClick`；
- 单击窗口标题栏只选中，不移动镜头：标题栏要被抓住或双击，不能从指针下移走。

### 2.3 点击 MiniMap

- 必须执行“定位 + 保持当前缩放”；
- 不受 `focusNodeTargetZoom` 影响；
- 目标位置为点击处对应的 flow 坐标；按住拖动时视口跟随指针。

### 2.4 在画布上创建窗口

- Cmd/Ctrl+T、Cmd/Ctrl+N 以画布可见区域中心作为创建锚点。
- 空白区域双击、右键菜单创建窗口时，鼠标距同一中心不超过 **120 CSS 像素**（圆形范围，包含边界），且两点命中同一个最内层 Space（或都不在 Space 内），使用中心作为窗口创建锚点；否则保留鼠标锚点。
- 距离在屏幕坐标中判定，再通过 React Flow 转换到画布坐标，因此吸附范围不随画布缩放改变。
- Renderer 画布交互层在双击/打开右键菜单时确定锚点；后续菜单操作、异步启动不重新读取视口来决定位置。
- 右键菜单仍在鼠标处显示；Space 创建、区域整理使用原始鼠标坐标。窗口居中不得改变目标 Space 或终端工作目录。
- 继续应用现有窗口避让与聚焦规则；中心有遮挡时允许必要位移，中心无障碍时避免鼠标小幅偏离引发的额外平移。

回归入口：`workspaceCanvas.pointerCreationAnchor.spec.ts`、`workspace-canvas.pointer-create-center.spec.ts`、`workspace-canvas.shortcuts.spec.ts`。

### 2.5 下一个需要你的 Agent（Shift+Cmd/Ctrl+J）

- 任何位置可用，包括焦点在终端里；跨全部项目，按侧栏顺序，从上次访问的 Agent 之后开始并循环；
- 与顶栏“需要你”、命令中心同一份 Agent 集合；落点与 2.1 相同，终端获得焦点；
- 没有 Agent 等待时只显示一句提示。

### 2.6 看全部与看一个窗口

- Shift+Cmd/Ctrl+1 看全部窗口与 Space；Shift+Cmd/Ctrl+2 看当前聚焦的窗口，或选中的全部对象；
  双击窗口标题栏（标题文字与按钮以外）看该窗口。
- 四周留 48px；看全部时还避开浮在画布上的导航与工具栏（`resolveCoveredEdges`）；不放大到 100% 以上，小窗口（不超过 420×320）最多到 150%。
- 已经在该视角时再触发一次，返回之前的视角。期间窗口有增减或移动、全部窗口的视角已经不同时，先重新看全部。
- 导航条上的「显示全部窗口」按钮、快捷键和命令中心是同一条命令，按钮的提示写明快捷键和再按一次会返回。

### 2.7 上一个 / 下一个视角（Shift+Cmd/Ctrl+逗号 / 句号）

- 每个项目各有一份记录，最多 50 个，不持久化；记录静止后、与上一处明显不同的视角
  （缩放相差 25% 以上，或移动超过视口四分之一）；
- 返回和前进自身的移动不产生记录；从中间去了新地方，丢弃其后的视角。

以上均可从命令中心触发，快捷键在设置中修改。用户已把某个组合键给了其他命令时，新命令的默认键让位。
回归入口：`cameraFraming.spec.ts`、`cameraHistory.spec.ts`、`workspaceCanvasControls.spec.tsx`、`nextAttention.spec.ts`、
`workspace-canvas.camera-commands.spec.ts`。

## 3. 参数约定

- 目标缩放：`zoom = focusNodeTargetZoom`（默认 `1`）。
- 允许值：`0.1 ~ 2.0`（步进 `0.01`）。画布本身能缩到 `0.05`，「显示整个画布」才放得下几百个窗口；
  再远就只剩光能说明状态。
- 动画时长：`duration = 120~220ms`（当前实现：
  - 侧栏 Agent 导航：`220ms`
  - 终端点击归一：`120ms`
  ）
- 缩放派生值：画布投影从 store 订阅缩放并命令式写入，不触发 React 渲染。随每一步缩放变化的值
  （`--cove-canvas-zoom`）只写在 Space 图层 `.react-flow__viewport-portal` 上；
  窗口树的祖先只在取值跨档时写入（按半像素分档的标记条高度、`data-cove-lod`、`data-cove-window-lod`）。
  自定义属性会被继承，写在画布根上会让每一步缩放都重算全部窗口的样式。

## 4. 设置项

- Key: `focusNodeOnClick`
- 默认值：`true`
- UI 位置：`Settings > Canvas > Auto-focus on Click`

- Key: `focusNodeTargetZoom`
- 默认值：`1`
- UI 位置：`Settings > Canvas > Target Zoom`

说明：`focusNodeOnClick` 只控制“节点点击”入口；不影响左侧 `Agents` 导航。`focusNodeTargetZoom` 对两个入口都生效。

### 4.1 视口转移效果

- Key：`viewportTransition`；可选 `fly`（缩放飞行，默认）与 `slide`（平滑移动）。
- 设置位置：`Settings > Canvas & Windows > Node Focus > Viewport Transition`。
- 节点点击、侧栏定位、方向快捷键、Space 与全部 Space 定位共用同一策略；MiniMap
  区域定位也遵循该策略。原有目标位置、目标缩放和 120–220ms 时长保持各入口的语义。
- `fly` 使用 React Flow 的 `smooth` 插值，保留远距离时先拉远再靠近的效果。
- `slide` 使用 `linear` 空间插值与框架默认 cubic-in-out 时间缓动；同倍率移动保持倍率，
  变倍率时缩放只在起止范围内变化，不额外拉远。
- 系统 `prefers-reduced-motion: reduce` 优先于效果偏好，下一次导航直接定位。
- 切换设置不触发导航，下次导航读取最新值；缺失/非法值归一为 `fly`，重启恢复已保存值。

| 状态 | Owner | 写入入口 | 重启来源 |
| --- | --- | --- | --- |
| 效果偏好 | settings domain 定义，AppStore 持有 Renderer 设置投影 | 现有设置 updater、归一化与持久化链路 | 已保存的 settings |
| 当前位置与动画 | React Flow / D3 | 共用导航 helper、Space 定位与用户手势 | 已提交的 workspace 视口（画布的视口提交，静止 220 ms 后写入） |
| 导航请求 | 现有节点/Space 导航 owner | 点击、侧栏与快捷键 | 不恢复未完成动画 |

路由：用户入口 → 现有目标计算 → 共用动画策略 → React Flow → 静止 220 ms → 画布的视口提交（绑定其 workspace）。
只把策略收口，不创建另一套逐帧状态或动画引擎，不在主进程执行动画。

不变量：

1. 效果只改变路径，不能改变目标位置、选择语义或最终缩放。
2. 新导航与手动手势接管旧动画；画布卸载/切换工作区在 layout cleanup 中以即时定位停止旧动画。
3. 设置与视口使用各自已有 owner；动画帧不写入偏好。被打断的 React Flow Promise 可能
   不结束，必要清理不得依赖它完成。

初始化恢复以 React Flow 的 `viewportInitialized` 为准，在 layout 阶段完成；不能通过延迟一帧
恢复旧位置，否则可能覆盖更新的节点定位。入口是一个 layout effect，依赖绑定当前 workspace 的
文档读取器与 `viewportInitialized`，所以每进入一个 workspace（首次挂载或切换）恰好运行一次；它在
运行时读取待处理的聚焦请求和 `readDocument().viewport`：目标存在的请求取代恢复，否则以
`duration: 0` 应用已提交的视口。没有 ref 记录“已恢复哪个 workspace”，画布也不接收 `viewport`
属性（`defaultViewport` 在视图挂载时从文档读取一次），所以一次视口提交既不会再次放置相机，也不会
渲染画布。新建节点的定位意图在视口就绪前保留，就绪后在恢复完成的 effect 阶段消费；连续创建只保留
最新定位。

验证：归一化、策略与初始化顺序用 unit 覆盖；Electron E2E 安装 Playwright Clock 后重载页面，
让 D3 和 rAF 使用同一可控时钟，检查两种效果落点误差 ≤1px、平移倍率边界、双向导航、
快速切换、手动接管、减少动态效果及重启恢复。普通 E2E 仍跳过动画；专用动画用例设置
`document.documentElement.dataset.opencoveTestViewportAnimation = 'true'` 启用生产动画路径。
轨迹数据标记为 controlled，失败时也保留已采样结果；可控时钟与截图只用于行为验证，
真实流畅度、掉帧与 Long Animation Frame 必须另外在实时运行中观察，不能由虚拟帧间隔推断。
该测试标记不改变生产环境策略。

参考：[React Flow viewport API](https://reactflow.dev/api-reference/types/react-flow-instance)、
[D3 zoom 的插值与中断](https://d3js.org/d3-zoom)。

## 5. 触控板输入模式（新增）

- Key: `canvasInputMode`
- 可选值：
  - `auto`（默认）：仅根据高置信输入信号自动切换；普通 `wheel` 模糊时保持当前模式，不靠单次滚轮幅度翻转；
  - `mouse`：保持鼠标优先习惯（滚轮缩放，`Shift + 左键拖动`框选）；
  - `trackpad`：触控板优先习惯（双指滚动平移，左键拖动直接框选）。

在 `auto` 模式下，优先识别 `pinch / ctrlKey / 连续高频 gesture burst` 这类高置信信号；普通鼠标滚轮默认保持鼠标语义。若检测结果与设备体验不一致，用户可手动切换为固定模式。

### 5.1 交互建模（画布特化）

以下规则属于画布交互系统的领域特化约束，应写在专项文档中，不上升为全局开发守则：

- `gesture target owner`：连续手势一旦开始，就锁定本次手势的目标对象；中途掠过其他节点不应改写语义。
- `selection owner`：节点/space 的选中与反选由统一 selection 语义负责，输入框、标题编辑等子元素不得偷偷保留或改写隐形选中。
- `mode owner`：`mouse / trackpad / auto` 模式切换只能由高置信输入信号触发；单次模糊滚动不应翻转模式。
- `semantic exclusivity`：同一连续输入在同一时刻只能落入一种主语义，例如 `pan`、`zoom`、`selection toggle`、`marquee select` 之一，不能并发混用。
- `blank-space rule`：空白点击负责清空选择；节点命中负责节点语义；两者边界必须稳定且可预测。

补充交互语义：

- 空白单击：清空当前节点选中；
- Shift + 左键单击节点 / space：切换该对象的选中状态；窗口卡片和 space 上 Cmd / Ctrl 也一样（macOS 只有 Cmd，Ctrl + 单击是打开菜单）；
- 框选（不按 Shift）：以本次框选结果替换当前选中；
- 框选（按住 Shift）：对本次框选命中的节点/空间执行反选；未命中的保持原状；
- 触控板平移/捏合手势启用“目标锁定”：同一连续手势中，即使指针掠过节点，仍保持起始目标（例如画布）不变。

## 6. 回归验收

至少覆盖以下场景：

1. 先缩放画布（非 1x），点击左侧 `Agents` 项，视口切到目标缩放并居中到对应 Agent；
2. 先缩放画布（非 1x），点击任意节点窗口，视口切到目标缩放并居中（开关开启）；
3. 关闭开关后，点击节点窗口不再强制定位/缩放；
4. 切换 workspace 后，上述行为仍一致。
5. 先缩放画布（非 1x），点击 MiniMap 某个区域，视口居中到该区域且缩放不变；
6. `trackpad` 模式下，不按 Shift 左键拖动可框选；
7. `mouse` 模式下，仍需 `Shift + 左键拖动` 才可框选；
8. `auto` 模式下，仅高置信手势输入可切换为触控板框选行为；单次普通滚轮不会切换。
9. 已选中节点在平移画布时不被清空，空白单击可清空；
10. 连续触控板平移中，指针掠过终端节点不应打断画布平移目标。

## 7. 参考实现位置

- `src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas.tsx`
- `src/contexts/workspace/presentation/renderer/components/TerminalNode.tsx`
- `src/contexts/settings/domain/agentSettings.ts`
- `src/contexts/settings/presentation/renderer/SettingsPanel.tsx`
- `src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/useSpaceVisualScale.ts`
