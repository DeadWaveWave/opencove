# UI Standard

本规范定义 OpenCove 的 **统一 UI 语言** 与 **实现约束**，用于保证：

- Light / Dark / System 三种主题下都可读、克制、层级清晰；
- 组件风格一致（像同一个“系统”）；
- 开发和改动可持续（可复用、可测试、可演进）。

命名约定：
- 产品/对外接口统一使用 `OpenCove` / `opencove`。
- UI 设计系统与样式命名空间保留 `cove` 前缀（例如 `--cove-*`、`data-cove-*`、`.cove-window`），作为稳定的内部约定，不随产品命名调整而变更。

> 关联专项规范：
> - Window：`docs/ui/WINDOW_UI_STANDARD.md`
> - Task：`docs/ui/TASK_UI_STANDARD.md`
> - Viewport：`docs/ui/VIEWPORT_NAVIGATION_STANDARD.md`
> - Spatial Pixel：`docs/ui/SPATIAL_PIXEL_THEME.md`
> - Canvas Signals：`docs/ui/CANVAS_SIGNALS.md`

---

## 1) 设计原则（Apple-level 基线）

1. **层级优先**：标题/主信息/次信息/辅助信息必须一眼可分（字体、颜色、间距共同实现）。
2. **克制的对比**：Light 模式避免“白底+纯黑+强边框”；Dark 模式避免“大面积纯黑+纯白字”导致刺眼。
3. **少即是多**：阴影、描边、渐变只在“解释结构/层级”时使用；不是装饰。
4. **一致的交互反馈**：hover/focus/active/disabled 的反馈强度在全局一致，且必须可预测。
5. **可访问性**：
   - 文字与背景保持足够对比；
   - `:focus-visible` 必须清晰（键盘可用）；
   - 不用颜色作为唯一信息通道（错误/警告配合图标/文案/布局）。

---

## 2) 主题系统（必须遵循）

### 2.1 单一真相

- 持久化设置：`settings.uiTheme: UiTheme`，取值见 `src/contexts/settings/domain/uiSettings.ts`（内置主题及 `plugin:<plugin-id>:<theme-id>` 扩展标识）。
- Renderer 主题入口（**两个互补的 hook**，共同构成命名主题扩展点）：
  - `<html data-cove-theme="light|dark">` —— 解析后的基础配色，所有 `--cove-*` token 默认基于此切换；`system` 会跟随 `prefers-color-scheme` 计算出 light/dark。
  - `<html data-cove-theme-id="<UiTheme>">` —— 当前选中的命名主题 id。命名主题通过 `:root[data-cove-theme-id='<id>']` 选择器覆盖 `--cove-*` token，与基础配色解耦。内置主题只有 Cove 的三个外观：`dark`、`light`、`system`，由生成器产出，默认 `dark`。像素风格是 Cove 本身的主调（像素墙、窗口外框、像素图标），不再是单独的主题；插件可以通过声明式 `contributes.themes` 接入颜色、材质、尺寸、字体、动效与受作用域约束的组件样式；详见 [插件主题契约](../plugins/THEMES.md)。
  - `<html data-cove-family="cove">` —— 生效的主题族，目前总是 `cove`，插件主题也一样（它们只能 `extends` Cove 的 `dark` 或 `light`）。生成的主题族 token（2.4）只在 `data-cove-family` 匹配时生效。
- 添加一个新内置主题的步骤：① 在 `UI_THEMES` 中登记 id；② 在 `UI_THEME_DESCRIPTORS` 声明 `baseScheme`、`terminalScheme` 与 `i18nKey`；③ 它的配色由 `src/shared/design` 生成（2.4），不手写主题样式表。
- 退役的内置主题在读取设置时迁移（`RETIRED_UI_THEMES`）：`ember`、`pixel` → `dark`，`ember-light`、`pixel-light` → `light`；插件 `extends` 的同名旧值按同样规则解析。没有有效主题的设置使用当前默认值：Cove 深色，像素效果全部开启。保存过 Pixel 的设置迁移时保留像素效果全部开启（`pixelEffectSettings.ts` 读迁移前的原值判断）。
- `baseScheme` 与 `terminalScheme` 是两个独立语义：前者决定应用 shell 的 light/dark token，后者决定 xterm 与内嵌 TUI 的配色协议。内置主题的 `terminalScheme` 目前都与 `baseScheme` 一致；终端设置可以在浅色 shell 下把终端固定为深色。
- 每个 xterm 实例必须通过一个 revisioned `TerminalAppearanceSnapshot` 应用主题。快速连续切换采用 final-wins：每帧至多应用/刷新一次最新 snapshot；xterm theme、OpenCode OSC/CSI 与 Find decoration 必须消费同一份 **applied** snapshot，不能各自读取时序不同的 desired theme。
- 同一 xterm 在 placeholder handoff/DOM remount 后必须从 live `containerRef` 定位主题 scope，不能
  继续写 detached DOM；一次瞬态 render mutation 失败只能 bounded retry，且成功 refresh 前不得
  发布新的 applied revision。
- 必须设置 `color-scheme`，让原生控件在主题下正确渲染。

### 2.2 Token 优先（禁止硬编码颜色）

- 全局 Token 定义在：`src/app/renderer/styles/base.css`
  - `:root` 作为默认（暗色基线）
  - `:root[data-cove-theme='light']` 覆盖浅色
- 组件样式必须使用 `var(--cove-*)` Token：
  - ✅ `color: var(--cove-text-muted)`
  - ✅ `border-color: var(--cove-border-subtle)`
  - ❌ `color: #fff`
  - ❌ `background: rgba(255,255,255,0.08)`

> 例外：极少数与业务语义绑定、且跨主题一致的品牌色/状态色允许硬编码，但必须在规范评审中说明原因；优先新增 token。

- 尺度同样走 token：字号与行高 `--cove-font-size-*` / `--cove-line-height-*`（display 24/32、
  title 18/26、emphasis 15/22、body 13/20、secondary 12/16、caption 11/16，随用户字号缩放），
  字重 400/500/600，间距 `--cove-spacing-*`（4px 网格），圆角 `--cove-radius-*`，页面级层级 `--cove-z-*`。
- `pnpm ui:style-check` 按文件统计写死的字号、圆角、间距（≥ 4px）和页面级 z-index（≥ 10），
  计数只能下降，基线是 `scripts/ui-style-ratchet.json`。新增写死的值会失败；减少后运行
  `pnpm ui:style-ratchet` 锁定新基线。基线由该命令生成，不手改。该命令按规则总数与合并基线
  （`git merge-base HEAD origin/main`）比较，总数上升或规则消失时拒绝写入；确实要记录时对每条规则加
  `--accept-rise <规则>`，并在 PR 描述的 `## 📈 Ratchet rises` 段落写明理由（见 `DEVELOPMENT.md` 的“棘轮基线守卫”）。
  移动或重命名文件但总数不变不需要标志。
- 同一命令也统计被共享组件取代的原生标记（`scripts/ui-markup-ratchet.json`，同样只减不增）：
  原生元素上的 `title` 属性改用 `Tooltip`（`iframe` 的 `title` 是可访问名称，不计入）；
  共享组件目录之外的原生 `<button>` 改用 `Button`、`IconButton` 或 `MenuItem`；
  原生 checkbox 改用 `Toggle`、`Checkbox` 或 `Chip`。
  每条规则随它的替代组件一起加入。

### 2.3 CSS 写法约定

- Token/主题差异 **集中在 `base.css`**，组件 CSS 不写分支主题选择器，除非确有必要。
- 避免在 React 里用 inline `style` 写颜色；布局/定位可以，但能 class 化就 class 化。

### 2.4 生成的主题族

- 生成器在 `src/shared/design/`：明暗、底色色相与彩度、强调色、对比度四个输入生成 12 阶色阶、
  窗口类别色族、标记与状态色、终端 ANSI 调色板和玻璃参数。文字不低于 4.5:1、图形不低于 3:1，
  正文与次要文字还要在玻璃叠着像素背景的最坏情况下达到，由 `tests/unit/shared/design/` 断言。
- 收起卡片的色阶也由生成器产出（`themeCardTokens.ts`）：每种卡片色调（ai、shell、plan、knowledge、
  media、neutral、waiting、failed）一组 `--cove-card-<tone>-0..5` 像素阶，深浅外观各一份，底板就是窗口的
  中性底板；卡片组件只读这些 token，不自己混色。
- `styles/themes/generated/<family>.css` 由 `pnpm design:tokens` 生成，禁止手改；单测比对生成结果，
  文件过期时 CI 失败。改生成器后重新运行该命令并提交生成文件。
- 生成的 token 作用在 `:root[data-cove-family='<id>'][data-cove-theme='dark|light']` 上，并完整映射
  插件契约的全部 v1 公共 token（`PLUGIN_THEME_TOKENS`），已安装的插件主题继续可用。主题 owner
  设置 `data-cove-family`（见 2.1）。
- `base.css` 的 `:root` 与浅色块里写着字面颜色的 token，主题族必须全部替换（`themeHostTokens.ts`），
  否则标准主题的旧色会透出来；单测逐个检查。给 `base.css` 新增字面颜色 token 时，同步在生成器里映射。
  只有主题预览色块（`--cove-theme-preview-*`）与遮罩色（`--cove-mask-opaque`）不随主题族变化。
- 深色终端窗口会重新声明一组 token（`terminal-node.theme-opencode.css`）。主题族为它生成一份已解析的
  深色调色板（`terminalScopeTokens`），浅色外壳里被强制为深色的终端也使用它；单测检查这组 token 全部被覆盖。
- 生成器只把依赖运行时 token 的混色（如玻璃透明度）写成 `color-mix()`，常量混色直接输出计算结果。
- 插件主题可以只声明生成器输入（主题 API v2 的 `palette`，见 [插件主题契约](../plugins/THEMES.md)）：
  `useApplyUiTheme` 在运行时用同一条管线（`renderPaletteStylesheet`）生成样式，作用域是
  `:root[data-cove-family='cove'][data-cove-theme-id="<id>"]`，放在 `opencove` 层里，所以比主题族更具体，
  又仍然低于作者样式表和 manifest token。`tests/unit/shared/design/themePalette.spec.ts` 在 manifest
  允许的输入范围内逐一断言对比度规则。

---

## 3) 组件与层级（统一规则）

### 3.1 Surface / Border / Shadow

- Surface 必须有“可解释层级”：背景（app） < 面板/窗口（surface） < 强化面板（surface-strong）
- Border 默认使用 `--cove-border-subtle`，hover/active 才提高对比。
- Shadow 必须服务于层级，不得用极黑/极硬的阴影压住内容。
- 材质只走 `Surface`（`components/ui/Surface.tsx`）或 `surfaceProps()`：实色（对话框与长时间阅读）、
  玻璃（顶栏和侧栏）、亚克力（菜单、浮层等短暂出现的表面：着色、真模糊、颗粒）。
  使用方只管边框、圆角和阴影，背景与 `backdrop-filter` 归材质。不要再手写 `backdrop-filter`。
- 所有窗口共用一块中性底板（`PLATE`，令牌 `--cove-node-surface`，终端的 `--cove-terminal-background` 与它同色）：
  实色、不透明，标题栏和内容在同一块面上，中间没有色带也没有分隔线。窗口类别只由标题栏图标的颜色表示
  （`KIND_GLYPH`，`--cove-kind-<类别>-glyph`），关闭「窗口类别颜色」后图标也是中性的。xterm 通过取色探针读到
  终端的底色和 ANSI 色。对比度矩阵检查的就是这些颜色。程序自己写死的颜色大多是为深色屏幕挑的，所以浅色终端
  让 xterm 保证最低对比度 4.5:1（`resolveTerminalMinimumContrast`），深色终端原样显示。
- 窗口边框是一条发丝线加一层柔和投影（`nodeShadow`）；聚焦时线变亮、投影略深、底板略亮
  （`--cove-node-focus-veil`），选中时线用强调色。标记状态的边框也只用 1px 实线，不用模糊的光晕。
- 标题栏静止时只有图标、标题和状态；操作按钮在指针移入窗口、选中、键盘聚焦或菜单打开时淡入
  （`window-header.css`），只改透明度，位置一直留着，触屏上一直显示。状态是一个词加自己的标记
  （`StatusPill`）：运行中为青色并带计时，等你为琥珀色，失败为红色，其余为弱化文字，不铺底色。
- 窗口里的滚动条是没有轨道的细滑块，只在指针位于窗口上时出现（`window-scrollbars.css`）。
- 亚克力的底色由生成器给出（`--cove-acrylic-surface`），对比度矩阵检查它压在纯黑、纯白和像素墙上的
  最坏情况；手写主题沿用自己的 `--cove-menu-surface`。
- 顶栏和侧栏背后有像素墙时是玻璃：`--cove-surface` 以 40% 叠在不透明的 `--cove-panel` 上，只透出墙的一点变化，
  不模糊、没有光泽（`app-shell-wall.css`）。
- 颗粒只在亚克力上：180px 的均匀灰度噪点，同一 alpha（`--cove-glass-grain`，暗色 11/255，亮色 7/255）。启动时由
  `bootstrap/installGlassGrain.ts` 用固定种子画一次，每次启动都一样；对比度矩阵按平均灰计入。亮色颗粒比原型（8）
  低一档，这样插件调色板里对比最低的绿到青底色在 k=0 时次要文字仍有 4.5:1。
- 面板材质：设置 → 外观 → 窗口 →「面板材质」选「实色」，或系统开启降低透明度时（实时跟随，不用重启），
  `useApplyWindowAppearance` 在根节点写 `data-cove-transparency="reduced"`；样式只读这个属性，不再各自
  读媒体查询。此时生成的玻璃参数（`--cove-glass-*`）都变成 100%，颗粒去掉，
  面板变成不透明的同色，Surface 的玻璃和亚克力改为 `--cove-window-surface`，所有元素去掉 `backdrop-filter`
  （`themes/reduced-transparency.css`），透明终端露出终端底色。系统开启时「实色」被选中，「玻璃」不可选。
  验证：`tests/unit/app/uiSurfaceStylesheet.spec.ts`、`glassMaterialStylesheet.spec.ts`；
  `ui-gallery.probes.spec.ts` 和 `workspace-canvas.window-material.spec.ts` 用 CDP 模拟系统设置。

### 3.2 文本系统

- 主文字：`--cove-text`
- 次文字：`--cove-text-muted`
- 辅助/弱化：`--cove-text-faint`
- 禁止在 Light 模式出现“白字”（除非在深色 surface 上，且由 token 驱动）。

### 3.3 交互状态

- `hover`：轻量，优先用 `--cove-surface-hover`
- `focus-visible`：必须可见且不刺眼（建议 1px ring + 轻外发光）
- `disabled`：降低对比/透明度，但仍可读、可理解

### 3.4 共享组件图库与可访问性探针

- 共享组件（`src/app/renderer/components/ui/`）的每种状态都放进测试专用的组件图库
  `src/app/renderer/gallery/UiGallery.tsx`。图库只在 `NODE_ENV=test` 且
  `OPENCOVE_TEST_UI_GALLERY=1` 时代替应用外壳渲染，并按需加载，不进入正常启动路径。
- `tests/e2e/ui-gallery.probes.spec.ts` 在 Cove 的深色与浅色下扫描图库、
  对话框和浮层：文字对比度不低于 4.5:1（大字 3:1，禁用控件除外），点击区不小于 24×24
  CSS px（WCAG 2.5.8）。探针在 `tests/e2e/ui-accessibility.probe.ts`，测量前等待有限动画结束。
- 新增或修改共享组件时，先把它的各个状态加进图库；探针不通过不能合并。
- 对话框正文放在 `.cove-window` 表面上；共享 `Dialog` 只负责层级、焦点与关闭，不自带表面。
- 悬停提示用 `Tooltip`（`components/ui/Tooltip.tsx`），不用原生 `title`：悬停 500ms 后出现，
  刚关闭一个提示后 300ms 内移到相邻控件立即出现；键盘聚焦时也显示；Esc、按下、滚轮或窗口失焦时关闭；
  同一时刻只有一个；减少动态效果时没有淡入。提示与触发元素的可访问名称相同时不设
  `aria-describedby`（例如 `IconButton` 的 `label`）。层级是 `--cove-z-tooltip`，在对话框浮层之上、通知之下。
- 状态色只出现在 `StatusPill`，并且永远带文字：工作中用强调色（附三个像素点，减少动态效果时静止），
  等待你用黄色，失败用红色，其余状态（待命、已退出、已停止、恢复中、观察中）一律中性。
  状态到色调的映射是 `getStatusPillTone`，不铺底色；文字用 `--cove-status-<色调>-text`（对比度矩阵检查 4.5:1），
  `--cove-status-waiting` 本身只画线和色块，在浅色窗口上当文字只有 3.6:1。
- 窗口类别的图标放在 `KindTile` 里（AI、终端、计划、知识、媒体、中性）。类别色由生成器成套给出，只画图标，
  不铺底色、不画外框；没有类别色的主题显示中性图标。
- Agent 提供方标记（`AgentProviderIcon`）在创建工具、菜单、设置和任务会话里不加底片、不用厂商色，
  用身边图标的墨色（静止为次要文字色，悬停随所在行变亮），厂商位图也描成单色路径；只有窗口标题栏、
  卡片和命令中心用 AI 类别色画同一个标记（`NodeKindIcon`）。`workspace-canvas.provider-marks` 在
  深浅两套主题下检查创建工具与右键菜单的「选择 Agent」子菜单。
- 菜单行用 `components/ui/Menu.tsx`：`MenuItem`、`MenuCheckboxItem`、`MenuSeparator`，图标、文字、
  快捷键三列，末尾是子菜单箭头或勾。行高跟随主题的 `menuRowHeight`，触屏与窄屏不低于 44px。
  快捷键用 `describeKeyChord` 从生效的按键设置生成，显示格式与全应用一致（⌘T、Ctrl T），
  对读屏通过 `aria-keyshortcuts` 提供，不计入名称；未分配快捷键的命令不显示。
- 立即生效的开关用 `Toggle`（`role="switch"`，例如设置项）；要和其他选项一起确认的选择用
  `Checkbox`（例如归档前勾选「删除 worktree」）；标签和筛选用 `Chip`。`Checkbox` 的名称只取标签，
  补充说明放在 `description`，通过 `aria-describedby` 提供；方框对齐标签第一行，行高不同时设置
  `--cove-checkbox-line`。可选的 `Chip` 是切换按钮（`aria-pressed`），选中时同时显示勾，不只靠颜色。
- 几个互斥选项并排时用 `SegmentedControl`（单选组：原生 radio 共用一个唯一的 `name`，方向键切换、
  只占一个 Tab 停留点）。组名用 `label`，或用 `labelledBy` 指向可见的标题。选中段是中性的浅底，
  不用强调色；只有图标的段设 `iconOnly`，名称同时作为提示文字。切换内容面板时再用 Tabs。
- 带标签的文本输入用 `TextField` / `TextAreaField`：标签通过 `htmlFor` 命名输入框，补充说明放在
  `description`，校验错误放在 `error`（同时设置 `aria-invalid`、`aria-errormessage` 并加入描述）。
  标签行右侧的操作（例如提示词模板按钮）放在 `labelAccessory`。输入框本身仍是 `.cove-field`。
- 设置页的每一行用 `SettingRow`：一个表单控件放在 `control`，行标签就是它的 `<label>`，说明通过
  `aria-describedby` 提供；只读的值或一组操作按钮放在 `value`，整行成为以标签命名的 `group`。
  行里的控件只用 `Toggle`、`SegmentedControl`、`CoveSelect`、`NumberInput`（带单位的数字框，
  单位也加入描述）。`CoveSelect` 在行里的名称是「行标签 + 当前值」（例如「显示语言 English」）。
- 窗口标题栏用 `WindowHeader`（`workspace/.../components/shared/`），顺序固定：标记圆点、类别图标、
  标题（13px / 500）、本类操作、状态、折叠、关闭。各窗口只填这些位置，不自己排版。
  类别图标随主题的图标尺寸缩放（`metrics.iconSize`）。
  整条标题栏就是拖动面；标题与文字同宽，旁边的空白双击可放大到该窗口（见
  `VIEWPORT_NAVIGATION_STANDARD.md` §2.6）。整条标题栏（包括标题文字）
  悬停时都显示抓手光标，提示这里可以拖动窗口，抓起后变成抓紧的手；只有正在编辑的标题输入框
  显示文本光标。可改名的标题
  （`InlineNodeTitleEditor`：任务、便签、终端、Agent）单击改名，按住 400ms 或移动超过 4px 就是抓起窗口，
  松开不改名；只读标题（文档、文件夹、网页、角色、插件窗口）单击选中窗口。类别图标和标题旁的空白只拖不改名，
  测试用的 `dragSurfaceTestId` 也挂在它上面。窗口自己的点击处理要放过标题的点击（`isWindowTitleGesture`）。
  右端的操作、折叠、关闭之间统一用 `--cove-control-gap`（插件主题的 `controlGap`）。
- 类别色与标记色是两个通道（`window-kind-identity.css`）。类别（这个窗口是什么，由 `resolveWindowKindFamily`
  推导：Agent 与角色 AI、终端、任务计划、笔记与文档知识、网页与图片媒体）只画图标；标记（你怎么归类它）只画
  窗口外框和标题栏左上角的短旗标。未标记的窗口外框是中性色，没有旗标。
  设置 → 外观 →「窗口类别色」关闭后图标都变成中性，标记色不受影响。
- 折叠和关闭由 `WindowHeader` 渲染（`WindowCollapseButton`、`WindowCloseButton`），都是 24px 的
  `IconButton`，名称即提示文字。关闭按钮按实际效果命名（关闭、删除便签、删除任务），关闭前的确认仍由
  各窗口自己的 `onClose` 负责；两个按钮都在按下时阻止冒泡，不会开始拖动窗口。
- 菜单项只在声明了 `role="menu"` 的菜单表面（`ViewportMenuSurface`，窄屏的底部面板同样适用）里
  取得 `menuitem` / `menuitemcheckbox` 角色，其他地方仍是普通按钮。所以一个菜单的所有行都换成
  菜单项之后，才给它加 `role="menu"` 与名称。键盘方向键跳过禁用项。

### 3.5 像素图标

- 应用里的图标都是像素画（Tide：像素是主调），不再使用 lucide。界面图标用
  `components/ui/pixelIcons.ts` 的具名组件（`CloseIcon`、`FolderOpenIcon` 等），按含义命名，不按外形。
  画稿在 `components/ui/pixelIconArt/`：每个 12×12 格，`#` 画一格，`.` 留空；多数由 pixelarticons
  （MIT，许可随画稿保留）的 24 格画稿对折而来，其余按同一网格手画。新增图标先补画稿，再导出组件。
- 尺寸只用 12、18、24（`--cove-icon-size-sm/md/lg`），单独的插图（例如无法打开的文件）用 36，
  在 2× 屏上每格都落在整设备像素上。组件的 `size` 只接受这几档；CSS 在上下文里改尺寸时用这些 token，
  不写 14、16、20 这类让格子跨像素的值。
- 图标用 `currentColor` 填色、`crispEdges` 绘制；默认是装饰（`aria-hidden`），名称由所在的按钮或
  菜单行提供，传了 `aria-label` 才成为 `img`。
- 像素图标不做任意角度的旋转（箭头转 90° 或 180° 仍在格子上）。忙碌状态用 `PixelSpinner`：环上八个
  2×2 块依次点亮；减少动态效果时放慢到三分之一，不静止。
- 窗口类别仍用 9 格的 `PixelGlyph`（`NodeKindIcon`、`KindTile`）。创建工具用同一套类别字形
  （18px），和新建出来的窗口一致；Agent 按钮用提供方标记，插件按钮用插件声明的图标。
- `tests/e2e/app-shell.pixel-icons.spec.ts` 在工作区、画布菜单和设置各页检查：没有 lucide 图标，
  每个可见的像素图标都是正方形且尺寸在上述几档。`PixelIcon.spec.tsx` 检查画稿、路径和每个导出组件。
- 像素基础件在 `styles/ui-pixel.css`：2px 台阶圆角（`--cove-pixel-corners`，`clip-path` 用）、
  填充代替描边（`--cove-pixel-fill`）和按 `steps(1, end)` 跳变的闪烁（`cove-pixel-blink`，减少动态效果时停用）。

---

## 4) Canvas 特化约束

### 4.1 MiniMap（可读 + 不抢戏）

- 没有底板和边框：窗口是中性方块，视野是一条细框。
- 颜色只表示 Agent 的状态：工作中青色、等你黄色、失败红色（`minimap.ts`）。
- 点击或拖动缩略图移动视口，滚轮缩放。

实现锚点：`WorkspaceCanvasMap.tsx`，样式与 `--cove-canvas-map-*` 在 `src/app/renderer/styles/workspace-canvas-navigator.css`。

### 4.2 Terminal Node

- Terminal body 是 PTY rows/cols 的唯一测量区域。Header、error 与 node frame 可以影响可用
  区域，但局部浮层不得偷偷成为 geometry writer。
- Find 必须 absolute overlay 在 `.terminal-node__body` 内；打开、关闭、查询与主题刷新均不得
  改变 xterm container 高度或触发 PTY resize。
- Renderer 只提交 side-effect-free 测量结果；Worker runtime ACK 后还必须复核 presentation
  identity 与 authority，Renderer 才应用返回的 canonical geometry。Attach/detach/control/write/
  resize 在 Worker 侧共享同一 session FIFO，Find 不参与该队列且不是 geometry writer。
- Transport 断线后必须把缓存 authority epoch 清为 unknown；新 `attached`/`control_changed`
  到达前不得把旧连接 epoch 带入 resize。
- 主题刷新应保留 terminal DOM、selection、viewport 与 Find state；禁止用 remount 或虚假
  resize/SIGWINCH 修复调色板残影。
- 终端背景（设置「终端背景」：自动 / 透明 / 不透明）决定 xterm 是否以 `allowTransparency` 打开，
  背景为底板等效色的零透明度（OSC 11 报告的就是文字所在的颜色）。这个值只取决于设置和平台
  （自动 = 仅 macOS 透明），改变时重建 xterm 实例、保留 PTY 与屏幕。透明时文字背后就是窗口底板，
  它与终端底色同色，所以两种模式看起来一样。回放历史输出前去掉其中的终端查询，避免新实例把旧问题的回答写进 shell。
- Terminal appearance 只有一个 final-wins apply owner；新 revision 仅在实际 apply/refresh 完成后
  成为 applied state。任何真实 presentation change 都必须标记 durable dirty；退出前需 drain
  完整 session FIFO 后再做最终 recovery flush。

---

## 5) Settings（可读性硬约束）

- 所有文本/边框/输入框必须基于 token；尤其避免 `#fff` / `#ccc` 这类暗色假设。
- provider/card 标题与错误信息必须可读（Light/Dark 都可读）。
- 页面 registry 是 Settings 信息架构的单一来源：规范页面 id、别名、导航分组、标题/说明键和滚动目标；侧栏、动态页头、搜索结果与窄窗选择器必须共同消费它，禁止各自维护映射。
- 桌面主导航按通用、外观、画布、Agent、终端、快捷操作、连接组织，高级固定在底部。范围选择器区分应用与项目；项目范围只展示项目拥有的字段，不暗示全局偏好支持项目覆盖。旧页面 id 保留为规范页面与锚点别名。
- 页头必须随当前页面显示对应标题和简短说明，标题与说明来自 registry，不使用泛化的固定标题替代页面上下文。
- Settings 内容层级固定为 `Page H2 → Group H3 →（必要时）Module H4 → Row`；Group 标题与说明必须位于内容面之外，不能用 `<strong>` 冒充结构标题。
- Group 标题不重复页面标题（快捷操作页的第一组按内容出现的位置叫“右键菜单”）。设置页是一列偏好，不是只有一个决定性动作的表单：添加、保存单个字段、打开、校准都用默认的 secondary `Button`（添加带加号），accent 实心按钮只留给对话框的确认和等待安装的更新（Apple HIG：一个视图至多一个显著按钮）。`settings.page-hierarchy` E2E 逐页检查。
- 普通 Group 和 Module 使用透明内容面、留白与细分隔线，避免嵌套卡片。设置行左侧是名称与必要说明，右侧控件按内容宽度排列；窄内容区换行，开关仍与标签同排。Agent 提供方使用列表进入详情，返回恢复列表焦点和滚动；安装状态与错误保持可见。
- Agent 列表使用紧凑内容行和独立拖动手柄，鼠标与键盘排序共用同一提交入口。首个可选 Agent 即默认 Agent，顺序与默认值必须原子更新；旧设置以已有默认值对齐顺序，隐藏提供方保留兼容数据。纵向摘要不得继承横向布局的 `flex-basis`，行高由文字内容决定。
- 连接设置按本机运行、浏览器访问、远程连接组织。密码与局域网访问属于浏览器访问；远程机器属于远程连接。去除实验性入口门禁不等于启用网络监听，打开设置不得改变 Worker 模式、启动进程或修改 Web 访问权限。
- 远程机器列表只保留一个添加入口，空列表不重复渲染操作卡片；打开 Web UI 的行只在运行时确认可访问时出现，刷新与错误反馈始终可达。终端字体预览使用独立的静态窗口与终端主题 token，字号只影响内容，不创建 PTY。
- 单项页面不为了形式统一强加空洞层级；条件内容不得产生空 Group；重排时必须保留搜索/深链依赖的 `settings-section-*` anchor。
- 窄窗口使用顶部范围与页面选择器、单列内容；应用页面选择器不混入项目。搜索在页头，所有导航入口（含外部 props）共用清理路径，避免旧 provider 搜索请求在重挂后重放。搜索先挂载详情、展开原生 details，再定位并聚焦目标。
- Settings 是主内容区的命名页面，铺满画布所在区域，保留应用 Header 与 Sidebar 导航。
  不使用 Dialog、遮罩、aria-modal 或焦点陷阱；顶部画布入口与设置关闭按钮可返回工作区。
  点击 Sidebar 项目、Space、Agent 或命令中心中的画布目的地也应退出设置，再执行导航。
- 设置开关仍由 shell 的单一状态持有，配置持久化与页面内导航分别沿用原 owner。
  画布保持挂载和原尺寸；覆盖期间通过共享 inert lease 禁止输入并从辅助技术隐藏，
  不得使用 display:none、重新创建 PTY 或更改 viewport。缩放预览期间只恢复画布可见性。
- 桌面打开设置聚焦搜索，移动端聚焦关闭按钮以避免唤起软键盘；显式关闭返回导航入口，
  Sidebar 导航保留目标焦点。弹层交接取消旧 Dialog 的延迟焦点恢复，嵌套菜单/弹窗先处理 Escape。
  所有交互保留清晰的 :focus-visible，响应式布局根据设置内容区域宽度切换。
- 搜索支持方向键选择结果、`Enter` 跳转和 `Escape` 退出；查询非空时首次 `Escape` 先清空查询，再次 `Escape` 关闭面板。关闭按钮必须有可访问名称。
- 设置页的每一行都能被搜索到：搜索行的名称时，结果里有一条标题就是这个名称。新加的行要在
  `settingsSearchIndex.*` 里加条目（同一组的行用 `rowsIn` 指向组的锚点；快捷键行由命令列表生成），
  `settings.search-coverage` E2E 会在中英文下逐页逐行检查。

- 外观点阵预览必须消费现有画布绘制、mask、assembly、burst 与调度器。它使用独立 DOM 类和局部时钟，不创建真实 React Flow 节点、不启动 PTY、不发运行时创建/关闭事件；离屏、减少动态效果与关闭开关均需停止不必要的循环。

- 新安装默认 Cove 深色；显式保存的主题与各项像素开关不因升级或切换主题被覆盖。
  工作中的光只消费 `resolveAgentPresentation` 的 Working 状态（含终端中的 Agent），PTY 输出不能作为判据；
  触发、节奏和关闭条件见 [Canvas Signals](./CANVAS_SIGNALS.md)。

实现锚点：
- 面板样式：`src/app/renderer/styles/settings-panel.css`
- 分组原语：`src/contexts/settings/presentation/renderer/settingsPanel/SettingsGroup.tsx`
- 主题选择：`src/contexts/settings/presentation/renderer/settingsPanel/AppearanceSection.tsx`

参考原则：[VS Code Settings editor](https://code.visualstudio.com/docs/configure/settings)
（主区域设置页、搜索与作用域）、[React 状态保留](https://react.dev/learn/preserving-and-resetting-state)
（保持工作画布树位置）、[HTML inert](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inert)
（不可见画布的交互隔离）。分组沿用 Apple HIG Settings、Windows App Settings 与 GNOME HIG Boxed Lists。

---

## 6) 测试与验收（UI 变更必须做）

### Sidebar 导航契约

- Sidebar 只有一列（260px）：最上面是当前项目（名称、分支）和它的 Space，每个 Space 下缩进列出其中的
  Agent；不在任何 Space 里的 Agent 列在最后的「项目画布」行下，没有这样的 Agent 时不显示该行。
  其他项目在下面各占一行，保持保存的顺序。底部是设置与添加项目，不随列表滚动；画布停靠时把小地图放在
  底部之上。收起后整列不占宽度，移动抽屉用同一份内容。
  移动抽屉交接到设置后关闭，设置退出返回导航按钮，不恢复已卸载的抽屉按钮焦点。
- 每一行高 28px（`--cove-sidebar-row-height`）：左边是它是谁，右端只有一个安静的标记。Agent 行的右端是
  状态：三个青色点加这一轮已用的时间（工作中）、琥珀色暂停符（卡住等你）、小对勾（结束了你还没看）、
  红色叉（失败），空闲时什么也没有；屏幕阅读器读到的是对应的文字。这一轮何时开始只从运行中的会话读取，
  不写进节点或文档；没有看到开始就只显示三个点。Space 行的右端是分支，收起时再加上其中 Agent 的汇总标记。
- 其他项目的行在有 Agent 等你时显示琥珀色暂停符（多于一个时带数字），否则在有 Agent 工作时显示青色点；
  屏幕阅读器从项目名称里读到这两个数。点击切换到该项目；悬停时的箭头在原处展开它的 Space 与 Agent，
  不写 active workspace、active Space、viewport 或执行目录，也不保存。
- 等你的 Agent 只有一个列表：顶栏的胶囊（见 [Agent Island](./AGENT_ISLAND.md)）。「等了多久」只来自本窗口
  亲眼看到的状态变化：Agent 先被看到在做别的、之后进入等待才开始计时；启动时恢复出来、或第一次出现就在
  等待的 Agent 不显示时长。计时是不保存的界面状态，由外壳常驻记录，侧栏收起时也继续。没回应的 Agent
  从卡片出现时算起。
- 点击项目沿用该项目保存的画布视野；点击 Space / Agent 才发送定位意图。
- 固定偏好、分组折叠、条目隐藏与筛选由设置 owner 保存；悬停、其他项目的展开与移动抽屉属于
  renderer 临时状态。Sidebar 的可见性独立于画布中 Space / 窗口的收起状态。
  收起或打开覆盖式导航不能写入 viewport，也不能重建终端实例。
- 窄屏隐藏整个 Sidebar，导航按钮打开覆盖式抽屉，右侧至少保留 48px 画布关闭区域。
  抽屉拦截画布输入、锁定焦点，Escape / 遮罩关闭后恢复触发按钮焦点。项目切换保留抽屉；
  Space / Agent 导航关闭抽屉。移动 Agent 导航只定位，不请求输入焦点；桌面导航可聚焦输入。
- Remote 标记只来自项目唯一 Mount 的远端 endpoint，不来自浏览器运行模式。多目录或混合
  Mount 不显示整项目 remote；位置详情在标记或项目目录管理中查看，不常驻项目路径。
- 分支只在 Space 的目录属于它自己的 worktree 时出现（游离 HEAD 显示短提交）；在项目自身检出里的 Space
  与项目同一分支，不重复显示。worktree 列表只有一个 owner（`worktreeInfoStore`）：画布的 Space 框、
  Space 菜单与侧栏按「仓库路径 + Mount 集合」共享同一份列表，有人订阅时每 10 秒列一次、窗口隐藏
  时跳过，列表失败保留上一份，最后一个订阅者离开就停止。
- Space 的标记是名称前 8px 的色块；Agent 自有标记是图标前的短侧线。Agent 不继承 Space 标记，图标是提供方
  品牌标记。当前 Agent 或 Space 的行底色比悬停略深；导航意图、运行状态符号与标签色是三个独立语义。
- 项目、Space、同组 Agent 的手动排序保留，不因输出活动自动重排。触控行与操作至少 44px。
- 当前项目行悬停时的眼睛按钮打开「专注 / 正常 / 全部」菜单；不是「正常」时按钮常驻，被它藏起来的
  Agent 在等你时变成琥珀色。默认正常，仅显示未隐藏条目。专注
  显示置顶 Space 及其未隐藏 Agent；只置顶 Agent 时保留其所属 Space，不显示同组其他
  未置顶 Agent。全部包含隐藏条目。切换不修改运行状态、排序或分组折叠偏好；待处理状态
  只更新指示，不自动取消隐藏或展开条目。
- 行的操作在悬停或键盘焦点时接替右端的标记，只改变透明度，不改变行的尺寸；移动抽屉里它们常驻在标记旁边。
  被筛选显示的隐藏条目使用弱化文字，操作里的隐藏图标直接恢复。已置顶条目的操作里有置顶按钮，点击直接
  取消置顶。
  隐藏 Space 对子 Agent 有继承效力：先恢复父 Space，不能通过子项绕过；恢复父 Space
  保留每个 Agent 自己的隐藏偏好。偏好以项目与条目 ID 作用域保存，不由节点输出重写。

参考原则：VS Code Sidebar 的稳定项目导航与分组动作，GNOME Sidebar 的清晰导航层级。
此处沿用应用已有单目录执行模型，不引入多 repo 的隐式目录选择。

### 画布信号

涟漪、工作灯、等待与完成/失败信号、跳转高亮、边缘信标、像素墙光照、工作中巡航和创建/关闭粒子的
契约见 [Canvas Signals](./CANVAS_SIGNALS.md)。

### 速览与远景

- 窗口按画布缩放分三级（`canvasLod.ts` 的带迟滞纯函数 `resolveWindowLod`，`useWindowLod` 读取，画布根节点上是
  `data-cove-window-lod`）：`live` 是窗口自己；55% 以下是 `glance`（卡片），回到 60% 才还原；20% 以下是 `space`
  （Space 变成卡片，外面的窗口只剩图、名字和状态），回到 22% 以上才还原。只在切换层级时渲染，缩放过程中不渲染。
  Space 标题仍用两级的 `data-cove-lod="far|near"`（25% / 28%）。
- 卡片由 `WorkspaceFarView` 在视口门户里画，与窗口的矩形完全重合；卡片里的「面」按屏幕像素排版（宽高乘以
  门户层上的 `--cove-canvas-zoom`，再缩放回去），所以字号和圆角在屏幕上不变。窗口仍然挂载、保持原尺寸，
  `.cove-node-presentation__runtime` 用 `content-visibility: hidden` 跳过绘制（终端、编辑器和网页照常运行，
  rows/cols 与 PTY 尺寸不变）。图片窗口例外：图片本身就是最好的速览，继续显示原图，只收起窗口控件。
- 一种窗口一张卡片，共用一个骨架（`glance/GlanceCardFrame.tsx`），从上到下的顺序固定：图、名字、它需要什么或正在做什么、
  做出了什么、小字。新增窗口种类时在 `glance/GlanceCard.tsx` 的注册表里加一项；标题不足以说明内容的种类（网页、插件、
  没起名字的笔记）在 `glance/windowName.ts` 里说明它叫什么，Space 卡片用同一个名字。样式分三份：骨架、名字和断点在
  `workspace-cards.css`，Agent 与终端在 `workspace-cards-session.css`，其余在 `workspace-cards-papers.css`。
  底色、边线和阴影是主题 token `--cove-glance-*`（`themeGlanceTokens.ts`）。
- 五条规矩，加内容时先对照它们：
  1. 图说的是真话：Agent 是它自己的小景，终端是它真实的输出，网页和图片是它们自己；笔记、任务、文档、角色和文件夹
     本身就是文字，不配插图。
  2. 响度等于需要你的程度：只有等你的卡片底色和整圈边线带颜色；失败只有红边；其余都是同一种中性的纸。
  3. 颜色只表示状态。标记色是名字右边的一个小方块；笔记例外，整张纸带一点它的标记色。类别色只在图标上，关闭窗口
     类别色后图标也是中性色。
  4. 一张卡片最多一个大数字，而且只显示程序自己说出来的数。
  5. 会动的只有工作中的三个点，和指针移到卡片上时抬起的 2px。
- Agent 的小景（`agentPicture/`）是它一辈子不变的一处海湾：地标、山和水的形状由 Agent 的 id 决定，光由状态决定：
  工作是青色的夜、等你是琥珀色的傍晚、完成是灰白的月光、失败是低低的红日、待命没有月亮。同一幅画也出现在 Space 卡片
  和任务卡片上，所以换个地方也认得出是谁。画在 canvas 上，每个点是整数个设备像素；缩放时只由页面缩放，尺寸停下
  140ms 后才按新尺寸重画，每帧最多花 5ms，视野中央的先画；视野外的等走近了再画（`picturePainter.ts`）。
- Agent 卡片（`AgentGlanceBody.tsx`）名字下面依次是：计划（一步一格的进度条、「2/4」和当前步骤）或它需要你批准的命令
  和问题、它说的话、做过的事和结果（文件名、增减行数、测试结果）、小字里的型号和上下文余量。这些由 `agentActivity.ts`、
  `actionResult.ts` 和 `agentFacts.ts` 从屏幕末尾的几行读出，认得 Claude Code 和 Codex 的写法；读不出结构时退回最近
  的整句话，读不出数字时不显示数字。要批准的命令不止一行时，第一行以「…」结束，其余接在下面，免得只看第一行就批准。
  它结尾问你的那句话单独放一行，地方不够时先留下这一句。
- 终端卡片是它的屏幕：普通程序显示输出的末尾，全屏程序显示开头，命令是名字。最后一次输出能归结成一个数时
  （`terminalStat.ts`：测试通过或失败的个数、报错数、退出码、本地服务的端口），它用像素数字写在最上面，并代替状态。
  放不下输出时留下这个数和名字，再小只留这个数。没能启动的终端写「失败」和原因，与窗口里说的一样。
- 其他窗口是纸：笔记、文档、角色和文件夹是去掉标记的正文；任务先写状态和优先级（只有「紧急」有颜色），下面是要求，
  底边是正在做它的 Agent 的小景和用时；网页是最近一张快照，还没有快照时图的位置上是一个网页图标；文档窗口打开的图片文件
  是图片本身；源文件是开头几行。完成的任务退到底色里。
- 密度由卡片在屏幕上的大小决定（容器查询），与缩放无关。文字按整行显示，不出现半行字；还有下文时以省略号结束。放不下
  的部分整个退场，顺序是小字、做过的事、它说的话，名字最后。终端的输出和代码例外：它们按屏幕的样子在右边被裁掉。
- 卡片可以被读屏读到，窗口外框的名称就是卡片的标题加状态文字（`windowCardNameIds`），不含走动的时长；小景对读屏隐藏，
  因为名字和状态已经用文字写着。
- 正文的数据不进文档模型：会话状态和屏幕末尾来自 `useSessionGlance`，文档开头和图片来自
  `useDocumentPreviewStore`，都只在运行时存在。屏幕末尾属于一个会话：窗口换了会话，旧会话的内容就不再显示。
  时长由一个共享的秒钟驱动，只更新自己的文字。
- 鼠标移到（或单独选中）一张能就地回复的 Agent 卡片时，底部出现回复框（`SessionReplyField`）；它盖在正文末尾，
  不推动排版；卡片在屏幕上小于 180×120 时不出现。
- 网页原生视图盖在页面之上，所以卡片出现时它冻结成快照；关闭速览时沿用 25% / 28%。
- 近看，Space 是一块比画布略暗的底和一条细线，颜色只出现在名字前的 8px 方块上。从 92% 往下它逐渐变成一块
  实心的底板（60% 时完成，`--cove-space-plate`）：带一点标记色、边线更清楚、外圈有一道暗线，窗口之间不再透出点阵；
  标题同时变成底板的标签页，字号从 13px 升到 15px。标题
  （`WorkspaceSpaceCaption`）在左上角外侧：方块、名字、分支，右端是文件、折叠、`...` 三个操作，指到标题、
  用键盘到达或选中 Space 时出现，位置一直留着，所以出现时什么都不移动。标题按屏幕像素排版，
  父层 `--cove-canvas-zoom` 是它唯一的输入。它不超过自己 Space 的宽度，放不下时先收起分支，再截断
  名字；悬停或键盘聚焦时原地显示全部。拖动标题就是移动 Space。点名字：近景改名，远景飞到这个 Space。
- 标题从不压到别的 Space：`resolveSpaceCaptionHeadroom` 按布局（与缩放无关）算出每个 Space 上方到最近的
  上方 Space 底边（或包含它的父 Space 顶边）的空高，空间够就放在框外上方，不够就向自己的框里借窗口上方的留白；
  还不够时先收起分支，再缩小名字，标题不低于 16px 高。
  标题在窗口之上的单独一层，沉进框里时压在窗口上也清楚。
- 缩小到 20% 以下（放大到 22% 以上恢复），每个最外层 Space 画成一张卡片（`WorkspaceSpaceCards`）盖住自己的窗口，底色带一点
  它的标记色。从上到下是：名字和拉取请求、分支和变更文件数、每个 Agent 一行（小景、名字、状态和时长、它需要什么或
  正在做的一步）、其他窗口的种类和数量（任务写成「完成数/总数」）、终端最后的结果。等你的 Agent 排在最前，然后是失败、
  工作中、其余；它自己的那一行是琥珀色，Space 卡片本身不变色。
- Space 卡片放几个 Agent、每行写多少，都由卡片在屏幕上的大小决定，只用 CSS 容器查询，缩放不重渲染：放不下的 Agent 合成
  「+3」和它们的状态符号，只放得下一行时写在 Space 名字旁边；再小时每个 Agent 只剩一行名字和符号；最小时整张卡片只有
  名字和最要紧的状态，这时才由卡片本身变成琥珀色。读屏听到的描述总是完整的：几个 Agent、各在什么状态、还有哪些窗口。
  点卡片放大到这个 Space，点一行飞到那个 Agent，拖动移动 Space，右键打开 Space 菜单。
  子 Space 里的窗口算在最外层那张卡片里。不在 Space 里的窗口仍是各自的卡片。
- 交互：卡片出现后窗口内容不接收指针事件（交叉淡化期间也一样），点击落在窗口本身。单击飞到窗口（至少 60%
  缩放）；按住修饰键单击只做选择；整张卡片都可以拖动窗口（拖拽把手选择器此时包含
  `.cove-node-presentation__runtime`）；右键打开窗口菜单。框选照旧。在这些层级新建的窗口也飞到至少 60%。
- 切换时 160ms 交叉淡化，从视口中心向外最多错开 90ms；窗口在淡入结束后才停止绘制（`content-visibility` 的
  `allow-discrete` 过渡），返回时卡片再保留一次淡出。减少动态效果时直接切换。
- 设置 → 外观 → 窗口 →「速览卡片」可以关闭（`canvasFarViewEnabled`，默认开）；关闭后任何缩放下窗口都是自己。
- 画布没有常驻浮层：创建工具在顶栏（`WorkspaceCanvasActionBar`，点击在视野中央创建，拖到画布上在落点创建；
  Space 工具与它的快捷键是同一条命令：选中了窗口就用它们创建 Space，没有选中才在视野中央新建空的），
  缩略图与缩放在侧栏底部（`WorkspaceCanvasNavigator`），二者经 `useShellSlot` 挂进外壳。外壳没有位置时（侧栏收起、
  窄窗口）它们浮在画布下方：工具居中，导航在右下角，760px 以内上下叠放，互不遮挡。这一层
  （`WorkspaceCanvasChrome`）是画布元素的兄弟，手势不会落到画布上。网页工具只在打开网页窗口（实验功能）后出现。
- 选中的窗口与选中的 Space 里的窗口（含子 Space，`collectSelectedWindowIds`）合计两个以上时，底部居中出现选择条
  （`WorkspaceSelectionBar`）：写明选中了几个 Space、几个窗口，可以给其中所有 Agent 发同一条消息、整理、改颜色；
  创建 Space 与关闭只在没有选中 Space 时出现，因为它们只作用于选中的窗口。
- 导航的一行：缩小、百分比（点击回到 100%）、放大、适应全部、颜色标记筛选（只在用到标记时出现）、缩略图开关。
  只有百分比随每一步缩放重渲染。适应全部与聚焦会避开浮在画布上的控件（`resolveCanvasFitPadding`）。
- 缩放不应提交任何窗口：每个窗口标题栏在测试构建里按类别计数自己的提交（`windowCommitProbe.ts`，
  测试 API `getWindowCommitCounts`）。性能脚本 `pnpm test:perf`（先 `pnpm build`；不进快速门禁和 CI）
  在 100 个窗口、20 个持续输出终端的场景里按显示帧率往返缩放 1 → 0.12 → 1 三次，远景开和关各一轮，
  报告帧率、p95/p99 帧间隔、长帧和窗口提交数，写到 `test-results/perf/canvas-zoom.json`。绝对数字随机器
  负载变化，只比较同一批次。

### 搜索与快捷控制契约

- 命令中心负责窗口、Space、项目和命令导航；项目搜索负责当前项目的 Space、任务与笔记。
  入口与显示方式可变化，筛选、定位和设置写入仍由原有 owner 负责。「上报问题」在控制中心、
  设置 → 高级 →「性能诊断」，也是命令中心的一条命令：还没有项目时顶栏只有设置，没有控制中心。
- 命令中心的键在终端里也有效：macOS 是 Cmd+P；Windows 和 Linux 上 Ctrl+P 在 shell 里是「上一条命令」，留给终端，
  另有 Ctrl+Shift+P 处处可用。搜索按钮和顶栏位置的提示写的就是处处可用的那个键（`resolveCommandCenterChord`）。
  用户自己设了键就只认那个键；把 Ctrl+Shift+P 给了别的命令时，它让位。
- 命令中心的结果依次是：「需要你」（所有项目里等你的 Agent，带「项目 · Space」和等了多久）、
  当前项目的窗口（带所在 Space）、Space、项目、命令（带当前快捷键，与菜单的快捷键列一致）和插件命令。
  没有输入时按这个顺序；输入后按各组最佳匹配排序：名字整个相同、以输入开头、包含输入，然后才是项目、
  Space 等旁注和零散字母，匹配得一样好时「需要你」在前。所以输入窗口的名字，回车去的就是那个窗口。
  选中窗口和侧栏一样定位并聚焦它，所以只用键盘就能找到窗口并飞过去。
- 没有输入时窗口组只列 6 个、工作中的 Agent 在前，组名右侧写还有多少个；输入后搜索全部。
  「需要你」与顶栏同一份 Agent 集合。移动镜头和整理窗口的命令通过 `canvasCommandBridge` 交给当前画布执行。
- 命令中心的每一行只有一层：中性底色表示选中，窗口颜色只在图标里，Space 只是一个 8px 色块，状态是文字；
  列表不显示滚动条，下方还有内容时末行渐隐。项目搜索沿用 Space 的像素图标和标签侧线。
- 顶栏左侧、侧栏按钮之后写着「项目 / 当前 Space」，点它打开命令中心：当前 Space 是画布视口中心所在的最内层 Space
  （`viewportSpace.ts`，只在中心跨进另一个 Space 时更新），平移和导航都会改变它。中间是画布的创建工具，右侧先是
  Agent 胶囊（见 [Agent Island](./AGENT_ISLAND.md)），再是搜索和控制中心。
  项目目录保留为搜索关键字，不作为常驻副标题；remote 只表示唯一 Mount 的远端 endpoint。
- 桌面项目搜索是可调整宽度的非模态侧栏，控制中心是锚定按钮的非模态 Popover；
  窄屏分别使用近全屏搜索 Dialog 与底部控制 Dialog，触控目标至少 44px。
- 命令中心遵循 editable combobox 模式：输入框保留 DOM focus，方向键通过
  `aria-activedescendant` 选择结果，Enter 执行；IME 合成过程不执行导航或命令。
  键盘滚动只作用于结果列表，不得移动外层画布。
- 模态界面复用共享 Dialog 的 inert、Tab 约束与焦点恢复。手机打开搜索先聚焦关闭控件，
  避免自动唤起软键盘；定位后关闭搜索，返回导航控件，不聚焦终端输入。
  弹层交接后旧界面不得通过延迟恢复抢走新界面的焦点。
- 控制中心只放快捷设置：外观三张缩略图（与设置 → 外观共用 `AppearancePicker`）、四个 `aria-pressed` 快捷开关
  （`ToggleTile`：小地图、应用内通知、系统通知、提示音），以及「通知设置」「全部设置」和反馈问题三行。
  材质、像素背景和动态效果只在设置 → 外观。当前是插件主题时，控制中心显示它的名字，三个外观都不选中；
  不可用或加载失败时给出提示，但不改写用户保存的主题选择。

参考：WAI-ARIA APG Dialog (Modal) 与 Combobox 的焦点约束、返回目标与输入焦点模型。

### 6.1 最低验收

- Light / Dark 下主要页面可读（至少：Sidebar / Canvas / Settings / Node chrome）
- MiniMap 在深浅主题下都能分清工作中、等你和普通窗口
- 命名主题分别验收 app shell 与 `terminalScheme`；浅色 shell 下把终端固定为深色时，终端必须使用深色语义与该主题族的深色调色板。
- Terminal Find 打开前后 terminal body 尺寸、rows/cols 与 PTY geometry 保持不变。
- Terminal node 扩张与收缩后，Renderer accepted rows/cols、Worker presentation snapshot 与
  POSIX PTY `stty size` 必须三方一致，且收缩后的 rows 严格下降。

### 6.2 E2E 要求（有 UI 回归风险时必须）

- Playwright 用例必须：
  - 对关键样式做 **可解释** 的断言（例如 opacity / color-scheme / dataset）；
  - 附带截图（`testInfo.attach`）。

### 6.3 提交前门禁（与 CI 对齐）

- `git add -A`
- `pnpm line-check`
- `pnpm pre-commit`

---

## 7) 参考实现（可复用入口）

- Theme 应用：`src/app/renderer/shell/hooks/useApplyUiTheme.ts`
- Theme Token：`src/app/renderer/styles/base.css`
- Terminal 主题映射：`src/contexts/workspace/presentation/renderer/components/terminalNode/theme.ts`
- Terminal geometry 权威 E2E：`tests/e2e/workspace-canvas.terminal-resize-shrink.spec.ts`
- Terminal theme/Find E2E：`tests/e2e/workspace-canvas.terminal-theme.spec.ts`
- Multi-client authority/FIFO：`tests/unit/app/ptyStreamHub.attach.authority.spec.ts`、
  `tests/unit/app/ptyStreamHub.resize.authority.spec.ts`、`tests/unit/app/BrowserPtyClient.spec.ts`
