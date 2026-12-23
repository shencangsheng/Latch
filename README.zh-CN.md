<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" height="96" alt="Latch Logo" />
</p>

<h1 align="center">Latch</h1>

<p align="center">
  面向 <strong>Codex</strong> 与 <strong>Antigravity</strong> 的极简双栏多引擎 AI 编程工作台。
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License" />
</p>

---

## 简介

**Latch** 将多个 AI 编程引擎汇聚在一个纯粹、克制的桌面工作台中。无需在多个应用、终端与割裂的历史会话之间反复切换，Latch 为你提供统一的对话时间线、无缝跨引擎接力、实时 Git Diff 审查以及内置项目终端，所有数据均通过本地 SQLite 持久化管理。

## 核心特性

- **多引擎统一工作台** — 在同一极简双栏桌面界面中运行并管理 **Codex**（基于 app-server JSON-RPC）与 **Antigravity**（基于 ACP / `agy` CLI），支持按引擎切换模型与推理强度（Reasoning Effort）。
- **无缝跨引擎接力（Handoff）** — 在同一对话线程中随时切换引擎或账号。Latch 会自动生成只读上下文快照（支持 `focused` 与 `full` 两种模式），保持分段连续的对话时间线。
- **斜杠指令与自定义 Prompt** — 内置 `/compact`、`/review`、`/plan`、`/explain`、`/fix`、`/new`、`/clear` 等常用指令，自动合并引擎原生技能，并支持通过 `{{input}}` 占位符定义个人自定义指令。
- **结构化 Agent 时间线** — 支持流式 GFM Markdown 输出、可折叠思维链（Reasoning）、分步计划（Plan）、命令执行日志、文件变更摘要以及交互式工具审批卡片。
- **原生历史会话库（Session Vault）** — 自动扫描、预览并直接续聊 Codex 与 Antigravity 的原生本地历史对话。
- **多账号与只读配额视图** — 集中管理多个引擎账号，一眼查看缓存配额窗口（支持只读接入 Codex Tools 本地缓存，绝不读取任何 Token 或密钥）。
- **项目工作区、Diff 审查抽屉与内置终端** — 支持多目录项目管理；在侧滑抽屉中实时查看当前分支与代码变更 Patch；在输入框上方一键呼出与当前项目目录绑定的内置 PTY 终端（`xterm.js` + `portable-pty`）。

## 内置斜杠指令

| 指令 | 说明 |
| :--- | :--- |
| `/compact` | 压缩并总结当前对话上下文，释放 Token 空间 |
| `/review` | 审查当前工作区未提交的代码变更，排查 Bug、边界条件与风险 |
| `/plan` | 先制定分步实现方案，确认前不直接修改代码 |
| `/explain` | 结合代码上下文清晰解释逻辑、架构或报错原因 |
| `/fix` | 定位问题根因并实施最小化安全修复 |
| `/new` | 开启一个新的空白对话 |
| `/clear` | 清空当前对话视图并重新开始上下文 |

你也可以在设置中创建自定义斜杠指令，并按需限定生效范围为 `all`、`codex` 或 `antigravity`。

## 环境要求

- **Node.js** 与 **pnpm**
- **Rust** 工具链（用于构建 Tauri v2 应用）
- 本地已安装至少一个受支持的 AI 编程 CLI：
  - **Codex CLI** — 自动从 `CODEX_BIN`、`PATH`、`~/.codex/bin/codex` 或 `ChatGPT.app` / `Codex.app` 内置路径探测
  - **Antigravity CLI（`agy`）** — 自动从 `AGY_BIN`、`PATH`、`~/.gemini/antigravity/bin/agy`、`~/.local/bin/agy`、`/opt/homebrew/bin/agy` 或 `/usr/local/bin/agy` 探测

> 你也可以通过环境变量手动指定可执行文件路径：
> ```bash
> export CODEX_BIN=/path/to/codex
> export AGY_BIN=/path/to/agy
> ```

## 快速开始

```bash
# 1. 克隆仓库
git clone https://github.com/shencangsheng/Latch.git
cd Latch

# 2. 安装前端依赖
pnpm install

# 3. 启动开发模式（Vite + Tauri）
pnpm tauri dev
```

### 构建与常用脚本

```bash
# 类型检查并构建前端产物
pnpm build

# 构建桌面端生产安装包
pnpm tauri build

# 重新生成 Codex app-server 的 TypeScript 协议绑定（需本机可用 codex CLI）
pnpm gen:codex-protocol
```

## 项目结构与本地数据

```text
Latch/
├── src/                  # React 19 + TypeScript 前端
│   ├── components/       # Sidebar、ChatTimeline、Composer、DiffDrawer、TerminalPane、弹窗组件
│   ├── engines/          # 引擎适配器（codex/、acp/）
│   ├── lib/              # Tauri IPC 封装与斜杠指令引擎
│   ├── state/            # Zustand 工作台状态管理
│   └── types/            # 共享 TypeScript 类型定义
├── src-tauri/            # Tauri v2 Rust 后端
│   └── src/
│       ├── commands/     # Tauri invoke 命令入口
│       ├── rpc_bridge/   # 引擎进程管理、JSON-RPC 桥接与 CLI 自动探测
│       ├── store/        # SQLite 持久化与接力快照生成
│       ├── vault/        # Codex / Antigravity 原生历史会话扫描
│       ├── accounts/     # 账号与只读配额缓存读取
│       ├── git/          # 分支状态与实时 Diff 采集
│       └── pty/          # 内置伪终端管理
└── scripts/              # 协议生成与辅助脚本
```

所有本地工作区元数据与跨引擎接力快照均保存在 `~/.latch/` 目录下：

- `~/.latch/latch.db` — SQLite 数据库，存储项目、对话线程、分段记录、账号及偏好设置
- `~/.latch/vaults/handoff-snapshots/` — 跨引擎接力时生成的只读上下文快照

## 技术栈

- **桌面端壳与后端**：Tauri v2、Rust、`rusqlite`（内置 SQLite）、`portable-pty`、`tokio`、`reqwest`
- **前端**：React 19、TypeScript、Vite 6、Tailwind CSS v4、Zustand、`react-markdown` + `remark-gfm`、`xterm.js`、`lucide-react`

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
