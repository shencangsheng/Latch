import type {
  ChatCommand,
  CustomChatCommand,
  EngineKind,
} from "../types";

export const BUILTIN_CHAT_COMMANDS: ChatCommand[] = [
  {
    id: "builtin-compact",
    name: "compact",
    description: "压缩当前会话上下文，释放 token 空间",
    source: "builtin",
    engine: "all",
    inputHint: "可选：保留重点说明",
    builtinAction: "compact",
    prompt:
      "请总结并压缩当前对话的关键上下文（包括已完成改动、关键结论、未决事项与下一步计划），输出精炼的结构化摘要以便后续继续工作。",
  },
  {
    id: "builtin-review",
    name: "review",
    description: "审查当前未提交的代码变更或指定内容",
    source: "builtin",
    engine: "all",
    inputHint: "可选：审查范围或重点",
    builtinAction: "review",
    prompt:
      "请审查当前工作区的代码变更，重点指出潜在 Bug、边界条件、安全隐患与可维护性问题，并按严重程度给出修复建议。",
  },
  {
    id: "builtin-new",
    name: "new",
    description: "开启一个新的空白对话",
    source: "builtin",
    engine: "all",
    builtinAction: "new",
  },
  {
    id: "builtin-clear",
    name: "clear",
    description: "清空当前对话视图并重新开始上下文",
    source: "builtin",
    engine: "all",
    builtinAction: "clear",
  },
  {
    id: "builtin-plan",
    name: "plan",
    description: "先制定分步实现方案，不直接修改代码",
    source: "builtin",
    engine: "all",
    inputHint: "任务目标或需求说明",
    builtinAction: "plan",
    prompt:
      "请先分析需求并制定清晰的分步实现方案（包含涉及文件、关键设计决策与验证方式），在得到确认前不要直接修改代码。\n\n需求：{{input}}",
  },
  {
    id: "builtin-explain",
    name: "explain",
    description: "清晰解释代码逻辑、架构或报错原因",
    source: "builtin",
    engine: "all",
    inputHint: "文件路径、函数名或报错信息",
    builtinAction: "explain",
    prompt:
      "请结合代码上下文，清晰、结构化地解释以下内容的工作原理或问题原因：\n\n{{input}}",
  },
  {
    id: "builtin-fix",
    name: "fix",
    description: "定位并修复当前报错或缺陷",
    source: "builtin",
    engine: "all",
    inputHint: "报错信息或问题描述",
    builtinAction: "fix",
    prompt:
      "请定位以下问题的根本原因，实施最小且安全的修复，并验证修复效果：\n\n{{input}}",
  },
];

export function normalizeCommandName(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+/, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function mergeChatCommands(
  engine: EngineKind,
  apiCommands: ChatCommand[],
  customCommands: CustomChatCommand[]
): ChatCommand[] {
  const byName = new Map<string, ChatCommand>();
  const ordered: ChatCommand[] = [];

  const upsert = (cmd: ChatCommand) => {
    const key = normalizeCommandName(cmd.name);
    if (key.length === 0) {
      return;
    }
    const normalized: ChatCommand = { ...cmd, name: key };
    const existingIdx = ordered.findIndex((item) => item.name === key);
    if (existingIdx >= 0) {
      ordered[existingIdx] = normalized;
    } else {
      ordered.push(normalized);
    }
    byName.set(key, normalized);
  };

  // 1. Built-in defaults first (lowest priority if overridden)
  for (const cmd of BUILTIN_CHAT_COMMANDS) {
    if (cmd.engine === "all" || cmd.engine === engine) {
      upsert(cmd);
    }
  }

  // 2. Engine API discovered commands (Codex skills / Antigravity ACP)
  for (const cmd of apiCommands) {
    if (cmd.engine === "all" || cmd.engine === engine) {
      const existing = byName.get(normalizeCommandName(cmd.name));
      // Keep Codex native RPC action if name collides (e.g. compact/review)
      if (existing?.builtinAction !== undefined && engine === "codex") {
        continue;
      }
      upsert(cmd);
    }
  }

  // 3. User custom commands (highest priority)
  for (const custom of customCommands) {
    if (custom.engine === "all" || custom.engine === engine) {
      const name = normalizeCommandName(custom.name);
      if (name.length === 0 || custom.prompt.trim().length === 0) {
        continue;
      }
      upsert({
        id: custom.id,
        name,
        description:
          custom.description.trim().length > 0
            ? custom.description.trim()
            : "自定义指令",
        source: "custom",
        engine: custom.engine,
        inputHint: custom.prompt.includes("{{input}}")
          ? "补充参数或内容"
          : undefined,
        prompt: custom.prompt,
      });
    }
  }

  return ordered;
}

export function parseSlashInput(
  rawText: string
): { name: string; args: string } | null {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }
  const rest = trimmed.slice(1);
  if (rest.length === 0 || /^\s/.test(rest)) {
    return null;
  }
  const match = /^([^\s]+)(?:\s+([\s\S]*))?$/.exec(rest);
  if (match === null) {
    return null;
  }
  const name = normalizeCommandName(match[1]);
  if (name.length === 0) {
    return null;
  }
  return {
    name,
    args: (match[2] ?? "").trim(),
  };
}

export function expandCommandPrompt(template: string, args: string): string {
  const cleanArgs = args.trim();
  if (template.includes("{{input}}")) {
    return template.replace(/\{\{input\}\}/g, cleanArgs).trim();
  }
  if (cleanArgs.length > 0) {
    return `${template.trim()}\n\n补充要求：${cleanArgs}`;
  }
  return template.trim();
}

export function shouldExecuteImmediately(cmd: ChatCommand): boolean {
  if (
    cmd.builtinAction === "compact" ||
    cmd.builtinAction === "new" ||
    cmd.builtinAction === "clear" ||
    cmd.builtinAction === "review"
  ) {
    return true;
  }
  return false;
}
