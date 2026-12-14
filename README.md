<div align="center">

# OpenCove 🌌

**An infinite canvas for Claude Code, Codex, terminals, tasks, and notes.**

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Status](https://img.shields.io/badge/status-alpha-orange.svg)]()
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)]()
[![简体中文](https://img.shields.io/badge/Language-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-blue)](./README_ZH.md)

Keep every agent, terminal, task, and note on one infinite canvas.

See parallel work at a glance, keep context visible, and resume exactly where you left off.

[Download the latest builds](https://github.com/DeadWaveWave/opencove/releases) · [Read the Chinese README](./README_ZH.md)

<img src="./assets/images/opencove_header_readme.jpg" alt="OpenCove Header" width="100%" />

</div>

## 📣 Important Announcement

**OpenCove 0.6.0 lets agents do from the `opencove` command line what you do in the app: read the whole canvas, arrange windows and Spaces, and run commands in terminals. Every install starts at the Operator level, where an agent can do everything you can; choose Collaborator in Settings → Agent → Permissions → Agent control to keep agents to their own project. macOS 13 or later is now required.**

## 📖 What is OpenCove?

OpenCove is a **spatial development workspace** for people who work with AI coding agents every day.

Instead of burying work inside tabs, sidebars, and long chat threads, OpenCove puts your **AI agents**, **terminals**, **tasks**, and **notes** on the same infinite 2D canvas, so the full state of your work stays visible.

It is built for workflows like:

- Running multiple `Claude Code` or `Codex` sessions side by side
- Keeping task plans, notes, and terminal output in one shared workspace
- Switching projects without losing layout, context, or execution history

<img src="./assets/images/opencove_app_preview_readme.jpg" alt="OpenCove App Preview" width="100%" />

## ✨ Highlights

- **🌌 Infinite spatial canvas**: Arrange terminals, notes, tasks, and agent sessions the way you actually think.
- **🤖 Built for CLI agents**: Optimized for `Claude Code`, `Codex`, and similar terminal-native agent workflows.
- **🧠 Context stays visible**: Planning, execution, and results live together instead of getting buried in linear chat history.
- **💾 Persistent workspaces**: Restore your viewport, layout, terminal output, and agent state after restarts.
- **🗂️ Space archives**: Snapshot and revisit previous workspace states when you need to jump back into old contexts.
- **🖼️ Rich media and smart layouts**: Paste images, multi-select nodes, use label colors, and tidy messy boards quickly.
- **🔍 Global search and control center**: Search across the canvas and terminal output, then manage active sessions from one place.
- **🗂️ Workspace isolation**: Separate projects cleanly with directories and git worktrees.

## 💡 Why OpenCove?

OpenCove is designed around a simple idea: **agent workflows are easier to reason about when context is spatial, not hidden**.

| Pain Point (Traditional) | The OpenCove Workspace |
| :--- | :--- |
| **Linear amnesia**: context disappears into long chat histories. | **Spatial context**: important tasks, notes, and execution stay visible on the canvas. |
| **Single-pane bottlenecks**: tabs and split panes force constant context switching. | **Parallel execution**: compare and monitor multiple agents without losing your place. |
| **Opaque automation**: background agent work feels like a black box. | **Transparent actions**: terminals and side effects stay visible while work is happening. |

## 🚀 Getting Started

*OpenCove is currently in Alpha. We recommend it for early adopters and power users who want to explore spatial AI workflows.*

### Download

OpenCove 0.3.0 stable and newer builds are available on the [GitHub Releases](https://github.com/DeadWaveWave/opencove/releases) page for macOS, Windows, and Linux. Nightly prereleases remain available for early testing; they contain newer changes and may have rough edges.

> **⚠️ macOS note**
> OpenCove requires **macOS 13 (Ventura) or later** (Electron 44 dropped macOS 12).
>
> Current macOS builds are **not signed or notarized** with an Apple Developer ID, so macOS may also withhold system notifications. If Gatekeeper blocks the app, run this in your terminal:
> ```bash
> xattr -dr com.apple.quarantine /Applications/OpenCove.app
> ```

### CLI and Server Install

You now have two supported ways to install the `opencove` CLI:

- From the Desktop app: open **Settings → Worker → CLI** and click **Install CLI**.
- Without Desktop: use a GitHub Release that includes standalone runtime bundles
  (`opencove-server-*`) plus release-specific installer assets such as
  `opencove-install-v<tag>.sh` / `opencove-install-v<tag>.ps1`. Stable releases also
  publish the generic `opencove-install.sh` / `opencove-install.ps1` aliases, which
  always target the latest stable release.

If `releases/latest/download/opencove-install.sh` returns `404`, the latest stable release
has not published the standalone installer yet. In that case, use the Desktop installer for
now or wait for a release that includes those assets.

For the latest stable release, install on macOS / Linux with:

```bash
curl -fsSL https://github.com/DeadWaveWave/opencove/releases/latest/download/opencove-install.sh | sh
```

On Windows, use PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-RestMethod https://github.com/DeadWaveWave/opencove/releases/latest/download/opencove-install.ps1 | Invoke-Expression"
```

For a nightly or any specific tagged release, use the versioned installer asset from that
release page:

```bash
curl -fsSL https://github.com/DeadWaveWave/opencove/releases/download/v<version>/opencove-install-v<version>.sh | sh
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-RestMethod https://github.com/DeadWaveWave/opencove/releases/download/v<version>/opencove-install-v<version>.ps1 | Invoke-Expression"
```

The standalone installer verifies the downloaded runtime against the release's `SHA256SUMS.txt` before extracting it.

For a headless server that hosts the Web UI, start the worker directly after install:

```bash
opencove worker start --hostname 0.0.0.0 --web-ui-password 'change-me'
```

This prints the Web UI URL and enables password login for browser access. Keep the password set whenever you expose the Web UI beyond localhost.

### Use the canvas from the CLI

Every canvas terminal has `opencove` on its `PATH`, bound to its node. Agents start with the
bundled guide (`opencove skill`); people can script the same commands.

```sh
opencove tree
opencove search "login flow"
opencove node create note --near @self --title "Progress" --text "Review started"
opencove terminal run "pnpm test" --near @self --title Tests --wait
opencove node create agent --near @self --title Reviewer --prompt "Review the tests in src/app" --wait --read
opencove agent read --node "Reviewer" --node "Lead"
```

Results are JSON on stdout; errors on stderr carry `next`, commands you can run as written.
Destructive commands take `--dry-run`. `agent read` takes up to 10 `--node` targets; `--turn`
requires a single target and `--expect-turn` is unsupported by `agent read`. What agents may do is
set in Settings → Agent → Permissions → Agent control; see [Agent access](docs/cli/AGENT_ACCESS.md).
See the [CLI documentation](docs/cli/README.md) or `opencove help` for every command.

### Building from Source

#### Prerequisites
- Node.js `>= 22.12.0`
- pnpm `12`, the version pinned in `packageManager` of `package.json`. Run `corepack enable` once (Corepack ships with Node.js; on Node.js 25 and later install it first with `npm install -g corepack`) and the pinned pnpm is downloaded on first use. If a different pnpm is already on your `PATH` (an npm, Homebrew, or standalone install of pnpm 9 or older), remove it or run `corepack enable --overwrite` so the `pnpm` command resolves to Corepack's shim; check with `pnpm --version`. pnpm 9 stops with `ERROR packages field missing or empty` on this repository: that means the old pnpm is still first on your `PATH`. pnpm 10.28 and later switch themselves to the version pinned in `packageManager`, so they need no removal. On Windows, `corepack enable` writes into the Node.js install folder and needs an administrator shell when Node.js is under `Program Files`.
- Python 3, which `node-gyp` needs to build the native modules (`node-pty`, `better-sqlite3`).
- A C/C++ toolchain for those native modules:
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`).
  - **Linux**: `make`, `g++` and `python3` (Debian and Ubuntu: `sudo apt install build-essential python3`).
  - **Windows**: Visual Studio 2022 Build Tools with the **Desktop development with C++** workload, which includes MSVC v143, the Windows SDK, and the MSVC Spectre-mitigated libraries. CI and release builds use this version (`windows-2022`); Visual Studio 2026 is not yet verified.
- (Recommended) Globally install `Claude Code` or `Codex` to experience full agent workflows.

#### Build Instructions

```bash
# 1. Clone the repository
git clone https://github.com/DeadWaveWave/opencove.git
cd opencove

# 2. Install dependencies
pnpm install

# 3. Start the dev environment
pnpm dev
```

> See [RELEASING.md](docs/runtime/RELEASING.md) for more packager and build documentation.

### Web UI (Experimental)

OpenCove includes an **experimental Worker-hosted Web UI** so you can open the canvas from a browser (including other devices on your LAN).

- In **Settings → Experimental → Worker Web UI**, turn on **Enable Web UI** (optionally set a fixed port), then start the Local Worker.
- By default it is loopback-only (`127.0.0.1`). For LAN access, enable **LAN Access** and set a Web UI password.
- Dev note: LAN access uses the built `out/renderer` bundle (no HMR). Run `pnpm build` after UI changes.

More details:
- `docs/architecture/CONTROL_SURFACE.md`
- `docs/runtime/WEB_UI_TROUBLESHOOTING.md`

## 🏗️ Technical Architecture

OpenCove is built with modern, high-performance web standards:

- **Framework**: Electron + React + TypeScript (via `electron-vite`)
- **Canvas Engine**: `@xyflow/react` for buttery smooth infinite canvas interactions.
- **Underlying Terminal**: `xterm.js` and `node-pty` powering full-fledged PTY runtimes.
- **Testing**: `Vitest` and `Playwright` for robust unit and E2E regression testing.

## 🤝 Contributing

OpenCove is open source. We need your help to define what the IDE of the AI intelligence era should look like.
Read our guidelines below:

- [Contributing Guidelines (CONTRIBUTING.md)](./CONTRIBUTING.md)
- [Code of Conduct (CODE_OF_CONDUCT.md)](./CODE_OF_CONDUCT.md)
- [Support (SUPPORT.md)](./SUPPORT.md)
- [Trademarks & Brand Guidelines (TRADEMARKS.md)](./TRADEMARKS.md)

## 💬 Community Group

Scan the QR code below to join the OpenCove community group and chat with other users.

<div align="center">
  <img src="./assets/images/opencove_qrcode.png" alt="OpenCove Community Group QR Code" width="320" />
</div>

---

<div align="center">

<p>Redefining dev environments for the modern web.<br>Built with ❤️ by the OpenCove Team.</p>

[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

</div>
