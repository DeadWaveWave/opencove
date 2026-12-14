<div align="center">

# OpenCove 🌌

**把 Claude Code、Codex、终端、任务和笔记放进同一张空间画布。**

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Status](https://img.shields.io/badge/status-alpha-orange.svg)]()
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)]()
[![English](https://img.shields.io/badge/Language-English-blue) ](./README.md)

让多个 Agent 并行工作时的上下文、执行过程和思考痕迹始终可见。

不用在标签页、聊天历史和分裂的窗口之间来回切换。

[下载最新版本](https://github.com/DeadWaveWave/opencove/releases) · [Read the English README](./README.md)

<img src="./assets/images/opencove_header_readme.jpg" alt="OpenCove Header" width="100%" />

</div>

## 📣 重要公告

**OpenCove 0.6.0 让 Agent 可以用 `opencove` 命令行完成你在应用里能做的事：查看整张画布、整理窗口和 Space、在终端里运行命令。所有安装默认是“操作员”级别，Agent 可以做你能做的所有事；在 设置 → Agent → 权限 → Agent 控制 中选择“协作者”，可以把 Agent 限制在它自己的项目内。现在需要 macOS 13 或更高版本。**

## 📖 什么是 OpenCove？

OpenCove 是一款面向 AI Coding 工作流的**空间化开发工作台**。

它不是把更多面板塞进 IDE，而是把 **AI Agents**、**终端**、**任务** 和 **笔记** 放到同一张无限 2D 画布上，让你在多 Agent 协作时依然能看清全局。

它尤其适合这样的场景：

- 同时运行多个 `Claude Code` 或 `Codex` 会话，并排对比结果
- 把任务规划、执行终端和过程笔记放在同一个工作区里
- 切换项目后仍然保留布局、上下文与执行历史

<img src="./assets/images/opencove_app_preview_readme.jpg" alt="OpenCove App Preview" width="100%" />

## ✨ 核心特性

- **🌌 无限空间画布**：终端、笔记、任务、Agent 会话都能按你的思路自由摆放。
- **🤖 为 Agent CLI 而生**：针对 `Claude Code`、`Codex` 等终端式 Agent 工作流深度优化。
- **🧠 上下文始终可见**：规划、执行和结果放在一起，不再淹没在长聊天记录里。
- **💾 工作区可持久恢复**：重启后保留视口、布局、终端输出和 Agent 状态。
- **🗂️ 空间存档与回放**：随时给工作区打快照，回到之前的上下文。
- **🖼️ 富媒体与智能排版**：支持粘贴图片、框选多选、标签颜色和自动整理布局。
- **🔍 全局搜索与控制中心**：快速搜索画布内容和终端输出，统一管理活跃会话。
- **🗂️ 工作区隔离**：按目录和 Git Worktree 拆分项目，避免上下文串线。

## 💡 为什么选择 OpenCove？

OpenCove 围绕一个核心判断来设计：**多 Agent 工作流更适合用空间来组织，而不是藏在看不见的层级里。**

| 痛点 (传统模式) | 解决方案 (OpenCove 模式) |
| :--- | :--- |
| **线性对话容易失忆**：上下文会被长聊天历史不断往下冲。 | **空间化上下文**：关键任务、笔记和执行状态长期停留在画布上。 |
| **单面板来回切换**：标签页和分栏会不断打断思路。 | **并行可视化**：多个 Agent 同时工作时仍然能保持全局视野。 |
| **Agent 像黑盒**：后台到底做了什么并不直观。 | **执行过程透明**：终端输出和副作用就在眼前发生。 |

## 🚀 快速上手

*OpenCove 目前处于 Alpha 阶段，更适合希望尽早体验空间化 AI 工作流的早期用户。*

### 下载客户端

OpenCove 0.3.0 stable 及后续版本可在 [GitHub Releases](https://github.com/DeadWaveWave/opencove/releases) 页面下载，覆盖 macOS、Windows 和 Linux。Nightly 预发布版仍用于提前体验更新内容，其中可能包含尚未打磨完成的变化。

> **⚠️ macOS 用户注意**：
> OpenCove 需要 **macOS 13（Ventura）或更高版本**（Electron 44 起不再支持 macOS 12）。
>
> 当前发布版本暂未进行 Apple Developer ID 签名与公证，因此 macOS 也可能不显示系统通知。若首次打开时被 Gatekeeper 拦截，请在终端执行以下命令放行：
> ```bash
> xattr -dr com.apple.quarantine /Applications/OpenCove.app
> ```

### CLI / Server 安装

现在 `opencove` CLI 有两条正式安装路径：

- 通过 Desktop 安装：打开 **Settings → Worker → CLI**，点击 **Install CLI**。
- 不安装 Desktop：使用包含 standalone runtime bundle（`opencove-server-*`）以及
  release 专属 installer 资产的 GitHub Release，例如
  `opencove-install-v<tag>.sh` / `opencove-install-v<tag>.ps1`。stable release 还会额外
  发布通用别名 `opencove-install.sh` / `opencove-install.ps1`，它们始终指向最新的
  stable release。

如果 `releases/latest/download/opencove-install.sh` 返回 `404`，说明当前 latest stable
还没有发布 standalone installer。此时请先使用 Desktop 安装，或等待包含这些资产的
release。

安装 latest stable 时，macOS / Linux 可使用：

```bash
curl -fsSL https://github.com/DeadWaveWave/opencove/releases/latest/download/opencove-install.sh | sh
```

Windows 使用 PowerShell：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-RestMethod https://github.com/DeadWaveWave/opencove/releases/latest/download/opencove-install.ps1 | Invoke-Expression"
```

如果你要安装某个 nightly 或任意指定 tag 的 release，请使用该 release 页面中的
带版本 installer：

```bash
curl -fsSL https://github.com/DeadWaveWave/opencove/releases/download/v<version>/opencove-install-v<version>.sh | sh
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-RestMethod https://github.com/DeadWaveWave/opencove/releases/download/v<version>/opencove-install-v<version>.ps1 | Invoke-Expression"
```

Standalone installer 会先使用 release 中的 `SHA256SUMS.txt` 校验下载的 runtime，再进行解压安装。

如果你想在服务器上直接托管 Web UI，安装后可直接启动 worker：

```bash
opencove worker start --hostname 0.0.0.0 --web-ui-password 'change-me'
```

启动后 CLI 会打印 Web UI 地址，并启用基于密码的浏览器登录。只要 Web UI 暴露到 localhost 之外，就应始终设置密码。

### 通过 CLI 使用画布

每个画布终端的 `PATH` 中都有 `opencove`，并绑定到该终端节点。Agent 先阅读随 CLI 附带的指南
（`opencove skill`）；用户也可以用同样的命令编写脚本。

```sh
opencove tree
opencove search "login flow"
opencove node create note --near @self --title "Progress" --text "Review started"
opencove terminal run "pnpm test" --near @self --title Tests --wait
opencove node create agent --near @self --title Reviewer --prompt "Review the tests in src/app" --wait --read
```

结果以 JSON 输出到 stdout；错误输出到 stderr，并在 `next` 中给出可直接运行的命令。破坏性命令支持
`--dry-run`。Agent 的权限在 Settings → Agent → Permissions → Agent control 中设置，见
[Agent access](docs/cli/AGENT_ACCESS.md)。全部命令见 [CLI 文档](docs/cli/README.md) 或 `opencove help`。

### 源码编译

#### 环境依赖

- Node.js `>= 22.12.0`
- pnpm `12`，即 `package.json` 中 `packageManager` 固定的版本。执行一次 `corepack enable`（Corepack 随 Node.js 提供；Node.js 25 及以上需先执行 `npm install -g corepack`），首次使用时会自动下载固定版本的 pnpm。如果 `PATH` 上已有其他 pnpm（通过 npm、Homebrew 或独立安装包安装的 pnpm 9 或更早版本），请先卸载它，或执行 `corepack enable --overwrite`，让 `pnpm` 命令指向 Corepack；用 `pnpm --version` 确认。如果 pnpm 9 在本仓库报 `ERROR packages field missing or empty`，说明旧版 pnpm 仍排在 `PATH` 最前。pnpm 10.28 及以上会根据 `packageManager` 自动切换到固定版本，无需卸载。在 Windows 上，`corepack enable` 会写入 Node.js 安装目录；Node.js 装在 `Program Files` 下时，需要在管理员 shell 中执行。
- Python 3，`node-gyp` 编译原生模块（`node-pty`、`better-sqlite3`）时需要。
- 编译这些原生模块所需的 C/C++ 工具链：
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`）。
  - **Linux**：`make`、`g++` 和 `python3`（Debian、Ubuntu：`sudo apt install build-essential python3`）。
  - **Windows**：Visual Studio 2022 Build Tools，勾选 **使用 C++ 的桌面开发** 工作负载，其中包含 MSVC v143、Windows SDK 和 MSVC Spectre 缓解库。CI 与发布构建使用这个版本（`windows-2022`）；Visual Studio 2026 尚未验证。
- （推荐）全局安装 `Codex` 或 `Claude Code` 以充分体验完整的 Agent 工作流。

#### 构建步骤

```bash
# 1. 克隆仓库
git clone https://github.com/DeadWaveWave/opencove.git
cd opencove

# 2. 安装依赖
pnpm install

# 3. 启动开发模式
pnpm dev
```

> 更多底层构建与打包发布说明，请查阅 [RELEASING.md](docs/runtime/RELEASING.md)。

### Web UI（实验性）

OpenCove 提供一个**实验性的 Worker Web UI**，允许你用浏览器打开画布（包括在同一内网的其他设备，例如平板）。

- 在 **Settings → Experimental → Worker Web UI** 中手动开启 **Enable Web UI**（可选：设置固定端口），再启动本机 Worker。
- 默认只监听本机回环地址（`127.0.0.1`）。如需内网访问，开启 **LAN Access** 并设置 Web UI 密码。
- 开发提示：LAN 访问会使用 `out/renderer` 的 build 产物（无 HMR）。修改 UI 后需要先跑 `pnpm build` 再刷新。

更多说明：
- `docs/architecture/CONTROL_SURFACE.md`
- `docs/runtime/WEB_UI_TROUBLESHOOTING.md`

## 🏗️ 技术架构

OpenCove 致力于探索现代化的技术选型与极致的客户端性能体验：

- **核心框架**：Electron + React + TypeScript (`electron-vite` 驱动)
- **画布引擎**：基于 `@xyflow/react` 打造流畅的无限画布。
- **原生终端**：使用 `xterm.js` 搭配 `node-pty` 提供强大的跨平台 PTY 运行时。
- **工程保障**：`Vitest` 与 `Playwright` 构筑了坚实的组件级与 E2E 回归测试防线。

## 🤝 参与贡献

OpenCove 是一项长期演进的开源企划，我们需要你的加入，共同定义 AI 时代工具链的全新形态。无论你想探讨架构、提交代码还是报告 Bug，都可以参考以下指南：

- [贡献指南 (CONTRIBUTING.md)](./CONTRIBUTING.md)
- [行为准则 (CODE_OF_CONDUCT.md)](./CODE_OF_CONDUCT.md)
- [获取支持 (SUPPORT.md)](./SUPPORT.md)
- [商标与品牌使用 (TRADEMARKS.md)](./TRADEMARKS.md)

## 💬 加群交流

扫描下方二维码即可加入 OpenCove 社群，和大家一起交流产品使用、开发进展与想法。

<div align="center">
  <img src="./assets/images/opencove_qrcode.png" alt="OpenCove 社群二维码" width="320" />
</div>

---

<div align="center">

<p>基于现代 Web 标准构建，探索下一代人机协同体验。<br>由 OpenCove 团队倾注 ❤️ 设计开发。</p>

[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

</div>
