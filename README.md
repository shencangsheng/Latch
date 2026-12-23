<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" height="96" alt="Latch Logo" />
</p>

<h1 align="center">Latch</h1>

<p align="center">
  A minimalist two-column multi-engine AI coding workbench for <strong>Codex</strong> and <strong>Antigravity</strong>.
</p>

<p align="center">
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" />
</p>

---

## Overview

**Latch** brings multiple AI coding engines together in a single, distraction-free desktop workbench. Instead of juggling separate apps, terminals, and disconnected chat histories, Latch gives you a unified conversation timeline, cross-engine handoff, live Git diff review, and an integrated project terminal—all backed by local SQLite storage.

## Features

- **Multi-Engine Workbench** — Run and manage **Codex** (via app-server JSON-RPC) and **Antigravity** (via ACP / `agy` CLI) side by side in one minimalist two-column desktop UI, with per-engine model and reasoning-effort controls.
- **Seamless Cross-Engine Handoff** — Switch engines or accounts mid-thread without losing momentum. Latch writes read-only context snapshots (`focused` or `full` mode) and keeps a continuous, segmented timeline across handoffs.
- **Slash Commands & Custom Prompts** — Trigger built-in commands (`/compact`, `/review`, `/plan`, `/explain`, `/fix`, `/new`, `/clear`), engine-discovered skills, or your own reusable custom commands with `{{input}}` placeholders.
- **Rich Structured Agent Timeline** — Stream GitHub-Flavored Markdown alongside collapsible reasoning/thought chains, step plans, shell command outputs, file-change summaries, and inline tool-approval cards.
- **Native Session Vault** — Scan, preview, and continue native conversation histories directly from Codex and Antigravity.
- **Multi-Account & Read-Only Quota View** — Manage multiple engine accounts and inspect cached quota windows at a glance (including read-only Codex Tools local cache support without reading tokens or secrets).
- **Project Workspaces, Git Diff Drawer & Built-in Terminal** — Group multi-folder projects, inspect live branch status and file patches in a slide-over diff drawer, and toggle a project-scoped PTY terminal (`xterm.js` + `portable-pty`) right above the composer.

## Built-in Slash Commands

| Command | Description |
| :--- | :--- |
| `/compact` | Compress and summarize current conversation context to save tokens |
| `/review` | Review uncommitted workspace changes for bugs, edge cases, and risks |
| `/plan` | Generate a step-by-step implementation plan before editing code |
| `/explain` | Explain code logic, architecture, or error messages in context |
| `/fix` | Diagnose root causes and apply a minimal, safe fix |
| `/new` | Start a fresh conversation thread |
| `/clear` | Clear the current view and reset context |

You can also define custom slash commands scoped to `all`, `codex`, or `antigravity` in Settings.

## Prerequisites

- **Node.js** & **pnpm**
- **Rust** toolchain (for Tauri v2)
- At least one supported AI coding CLI installed locally:
  - **Codex CLI** — Auto-discovered from `CODEX_BIN`, `PATH`, `~/.codex/bin/codex`, or bundled inside `ChatGPT.app` / `Codex.app`
  - **Antigravity CLI (`agy`)** — Auto-discovered from `AGY_BIN`, `PATH`, `~/.gemini/antigravity/bin/agy`, `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, or `/usr/local/bin/agy`

> You can override binary discovery at any time with environment variables:
> ```bash
> export CODEX_BIN=/path/to/codex
> export AGY_BIN=/path/to/agy
> ```

## Getting Started

```bash
# 1. Clone the repository
git clone https://github.com/shencangsheng/Latch.git
cd Latch

# 2. Install frontend dependencies
pnpm install

# 3. Launch in development mode (Vite + Tauri)
pnpm tauri dev
```

### Build & Scripts

```bash
# Type-check and build frontend assets
pnpm build

# Build production desktop application bundle
pnpm tauri build

# Regenerate Codex app-server TypeScript protocol bindings (requires codex CLI)
pnpm gen:codex-protocol
```

## Architecture & Local Data

```text
Latch/
├── src/                  # React 19 + TypeScript frontend
│   ├── components/       # Sidebar, ChatTimeline, Composer, DiffDrawer, TerminalPane, Modals
│   ├── engines/          # Engine adapters (codex/, acp/)
│   ├── lib/              # Tauri IPC wrappers & slash command engine
│   ├── state/            # Zustand workbench store
│   └── types/            # Shared TypeScript definitions
├── src-tauri/            # Tauri v2 Rust backend
│   └── src/
│       ├── commands/     # Tauri invoke handlers
│       ├── rpc_bridge/   # Engine process spawning, JSON-RPC bridge & CLI discovery
│       ├── store/        # SQLite persistence & handoff snapshot creation
│       ├── vault/        # Native Codex & Antigravity session scanner
│       ├── accounts/     # Account & read-only cached quota loader
│       ├── git/          # Branch status & live diff collector
│       └── pty/          # Embedded pseudo-terminal manager
└── scripts/              # Protocol generation & helper scripts
```

All local workspace metadata and handoff snapshots are stored under `~/.latch/`:

- `~/.latch/latch.db` — SQLite database for projects, threads, segments, accounts, and settings
- `~/.latch/vaults/handoff-snapshots/` — Read-only context snapshots generated during cross-engine handoffs

## Tech Stack

- **Desktop Shell & Backend**: Tauri v2, Rust, `rusqlite` (bundled SQLite), `portable-pty`, `tokio`, `reqwest`
- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Zustand, `react-markdown` + `remark-gfm`, `xterm.js`, `lucide-react`

## License

This project is licensed under the [MIT License](./LICENSE).
