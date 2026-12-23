<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" height="96" alt="Latch Logo" />
</p>

<h1 align="center">Latch</h1>

<p align="center">
  A minimalist multi-engine AI coding workbench for Codex and Antigravity.
</p>

## Features

- **Multi-Engine Workbench**: Run and manage multiple AI coding engines (Codex, Antigravity) inside one clean desktop interface.
- **Seamless Cross-Engine Handoff**: Switch engines or accounts mid-thread with read-only context snapshots and continuous conversation timelines.
- **Multi-Account & Quota View**: Manage multiple engine accounts and inspect cached quota windows at a glance.
- **Native Session Vault**: Browse, preview, and continue native conversation histories from Codex and Antigravity.
- **Built-in Diff Review & Terminal**: Inspect live Git diffs in a slide-over drawer and open a collapsible PTY terminal directly in your project directory.

## Tech Stack

- **Desktop Shell**: Tauri v2 (Rust)
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Zustand, xterm.js
- **Storage**: SQLite (`~/.latch/latch.db`)

## Development

```bash
# Install dependencies
pnpm install

# Run in development mode
pnpm tauri dev

# Build frontend
pnpm build

# Build desktop bundle
pnpm tauri build
```
