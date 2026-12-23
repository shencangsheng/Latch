import { useMemo, useState } from "react";
import {
  ChevronRight,
  FileEdit,
  FileText,
  FolderOpen,
  GitBranch,
  ListChecks,
  Loader2,
  Search,
  Sparkles,
  Terminal as TermIcon,
} from "lucide-react";
import type { TimelineItem } from "../types";
import { MarkdownContent } from "./MarkdownContent";

export type ThoughtItem = Extract<
  TimelineItem,
  { kind: "reasoning" | "command" | "file_change" | "plan" }
>;

type CommandCategory = "read" | "search" | "list" | "git" | "run";

interface ParsedCommand {
  category: CommandCategory;
  verb: string;
  target: string;
  unwrapped: string;
}

function unwrapShellCommand(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(?:\/bin\/(?:zsh|bash|sh)|zsh|bash|sh)\s+-(?:lc|c)\s+([\s\S]+)$/.exec(
    trimmed
  );
  if (match === null) {
    return trimmed;
  }
  const inner = match[1].trim();
  if (
    (inner.startsWith("'") && inner.endsWith("'")) ||
    (inner.startsWith('"') && inner.endsWith('"'))
  ) {
    return inner.slice(1, -1).trim();
  }
  return inner;
}

function extractBasename(pathStr: string): string {
  const cleaned = pathStr.replace(/^['"]|['"]$/g, "").replace(/\/+$/, "");
  if (cleaned.length === 0) {
    return pathStr;
  }
  const parts = cleaned.split("/");
  return parts[parts.length - 1] ?? cleaned;
}

function extractFirstPathToken(cmd: string): string | null {
  const tokens = cmd.match(/(?:'[^']*'|"[^"]*"|\S+)/g) ?? [];
  for (let i = tokens.length - 1; i >= 1; i -= 1) {
    const t = tokens[i].replace(/^['"]|['"]$/g, "");
    if (
      t.startsWith("-") ||
      t === "|" ||
      t === "&&" ||
      t === ";" ||
      /^\d+$/.test(t)
    ) {
      continue;
    }
    if (t.includes("/") || t.includes(".")) {
      return t;
    }
  }
  return null;
}

function parseCommand(rawCmd: string): ParsedCommand {
  const unwrapped = unwrapShellCommand(rawCmd);
  const firstSegment = unwrapped.split(/\s*\|\s*/)[0]?.trim() ?? unwrapped;
  const bin = firstSegment.split(/\s+/)[0] ?? "";

  if (bin === "nl" || bin === "cat" || bin === "head" || bin === "tail" || bin === "bat") {
    const pathToken = extractFirstPathToken(firstSegment);
    const sedRange = /\bsed\s+-n\s+['"]?([^'"]+)['"]?/.exec(unwrapped);
    const base = pathToken !== null ? extractBasename(pathToken) : firstSegment;
    const target =
      sedRange !== null && pathToken !== null ? `${base} (${sedRange[1]})` : base;
    return { category: "read", verb: "读取", target, unwrapped };
  }

  if (bin === "sed" && /\s-n\s/.test(firstSegment)) {
    const pathToken = extractFirstPathToken(firstSegment);
    return {
      category: "read",
      verb: "读取",
      target: pathToken !== null ? extractBasename(pathToken) : firstSegment,
      unwrapped,
    };
  }

  if (bin === "rg" || bin === "grep" || bin === "ag" || bin === "ack" || bin === "fd" || bin === "find") {
    const quotedPattern = /(?:-e\s+)?(['"])([^'"]{1,48})\1/.exec(firstSegment);
    const pathToken = extractFirstPathToken(firstSegment);
    const patternPart = quotedPattern !== null ? quotedPattern[2] : "";
    const pathPart = pathToken !== null ? extractBasename(pathToken) : "";
    const target =
      patternPart.length > 0 && pathPart.length > 0
        ? `${patternPart} · ${pathPart}`
        : patternPart.length > 0
          ? patternPart
          : pathPart.length > 0
            ? pathPart
            : unwrapped;
    return { category: "search", verb: "搜索", target, unwrapped };
  }

  if (bin === "ls" || bin === "tree") {
    const pathToken = extractFirstPathToken(firstSegment);
    return {
      category: "list",
      verb: "列出",
      target: pathToken !== null ? extractBasename(pathToken) : ".",
      unwrapped,
    };
  }

  if (bin === "git") {
    const rest = unwrapped.replace(/^git\s+/, "");
    return { category: "git", verb: "Git", target: rest, unwrapped };
  }

  return { category: "run", verb: "运行", target: unwrapped, unwrapped };
}

function CommandCategoryIcon({
  category,
  running,
}: {
  category: CommandCategory;
  running: boolean;
}) {
  if (running) {
    return <Loader2 className="w-3.5 h-3.5 text-[#2563eb] animate-spin shrink-0" />;
  }
  switch (category) {
    case "read":
      return <FileText className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />;
    case "search":
      return <Search className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />;
    case "list":
      return <FolderOpen className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />;
    case "git":
      return <GitBranch className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />;
    default:
      return <TermIcon className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />;
  }
}

function CommandRow({
  item,
}: {
  item: Extract<TimelineItem, { kind: "command" }>;
}) {
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parseCommand(item.cmd), [item.cmd]);
  const isRunning = item.status === "running";
  const isError = item.status === "error";
  const hasOutput = item.output.trim().length > 0;

  return (
    <div className="group">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={parsed.unwrapped}
        className="w-full flex items-center gap-2 py-1 px-1.5 -mx-1.5 rounded-md hover:bg-[#f3f4f6]/80 text-left transition-colors cursor-pointer"
      >
        <CommandCategoryIcon category={parsed.category} running={isRunning} />
        <span className="text-[13px] text-[#6b7280] shrink-0">{parsed.verb}</span>
        <span className="text-[13px] font-mono text-[#374151] truncate min-w-0 flex-1">
          {parsed.target}
        </span>

        {isRunning && (
          <span className="text-[11.5px] text-[#2563eb] shrink-0">运行中</span>
        )}
        {isError && (
          <span className="text-[11.5px] font-mono text-[#dc2626] bg-[#fef2f2] px-1.5 py-0.5 rounded shrink-0">
            exit {item.exitCode ?? 1}
          </span>
        )}
        <ChevronRight
          className={`w-3.5 h-3.5 text-[#9ca3af] shrink-0 transition-transform ${
            open ? "rotate-90 text-[#4b5563]" : "opacity-0 group-hover:opacity-100"
          }`}
        />
      </button>

      {open && (
        <div className="mt-1 mb-2 ml-5 rounded-md border border-[#e5e7eb] bg-[#f8f9fa] overflow-hidden">
          <div className="px-3 py-1.5 text-[12px] font-mono text-[#4b5563] border-b border-[#e5e7eb] bg-[#f3f4f6]/60 break-all">
            $ {parsed.unwrapped}
          </div>
          {hasOutput ? (
            <pre className="px-3 py-2 text-[12px] font-mono text-[#374151] max-h-64 overflow-auto whitespace-pre-wrap m-0 leading-5">
              {item.output}
            </pre>
          ) : (
            <div className="px-3 py-2 text-[12px] text-[#9ca3af]">
              {isRunning ? "等待输出..." : "无输出"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ThoughtChainGroupProps {
  items: ThoughtItem[];
  isActiveTrailing: boolean;
}

export function ThoughtChainGroup({
  items,
  isActiveTrailing,
}: ThoughtChainGroupProps) {
  const hasRunning = items.some(
    (item) =>
      (item.kind === "command" || item.kind === "file_change") &&
      item.status === "running"
  );
  const isLive = hasRunning || isActiveTrailing;

  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const expanded = manualOpen !== null ? manualOpen : isLive;

  const summary = useMemo(() => {
    let readCount = 0;
    let searchCount = 0;
    let listCount = 0;
    let otherCmdCount = 0;
    let errorCount = 0;
    let fileChangeCount = 0;
    let reasoningCount = 0;
    let activeVerb: string | null = null;

    for (const item of items) {
      if (item.kind === "reasoning") {
        reasoningCount += 1;
      } else if (item.kind === "file_change") {
        fileChangeCount += Math.max(1, item.files.length);
        if (item.status === "running") {
          activeVerb = "正在修改文件…";
        }
      } else if (item.kind === "command") {
        const parsed = parseCommand(item.cmd);
        if (item.status === "running") {
          activeVerb = `正在${parsed.verb} ${parsed.target}`;
        }
        if (item.status === "error") {
          errorCount += 1;
        }
        if (parsed.category === "read") {
          readCount += 1;
        } else if (parsed.category === "search") {
          searchCount += 1;
        } else if (parsed.category === "list") {
          listCount += 1;
        } else {
          otherCmdCount += 1;
        }
      }
    }

    if (isLive) {
      return {
        label: activeVerb ?? (reasoningCount > 0 ? "正在思考…" : "正在探索…"),
        errorCount,
      };
    }

    const parts: string[] = [];
    if (readCount > 0) {
      parts.push(`读取 ${readCount} 个文件`);
    }
    if (searchCount > 0) {
      parts.push(`搜索 ${searchCount} 次`);
    }
    if (listCount > 0) {
      parts.push(`列出 ${listCount} 个目录`);
    }
    if (otherCmdCount > 0) {
      parts.push(`运行 ${otherCmdCount} 条命令`);
    }
    if (fileChangeCount > 0) {
      parts.push(`修改 ${fileChangeCount} 个文件`);
    }

    if (parts.length > 0) {
      const prefix = reasoningCount > 0 ? "已思考并探索" : "已探索";
      return {
        label: `${prefix} · ${parts.join("、")}`,
        errorCount,
      };
    }

    if (reasoningCount > 0) {
      return { label: "思考过程", errorCount };
    }

    return { label: "执行计划", errorCount };
  }, [items, isLive]);

  return (
    <div className="max-w-4xl">
      <button
        type="button"
        onClick={() => setManualOpen(!expanded)}
        className="inline-flex items-center gap-1.5 py-1 text-[13.5px] text-[#6b7280] hover:text-[#171717] transition-colors cursor-pointer select-none max-w-full"
      >
        {isLive ? (
          <Loader2 className="w-3.5 h-3.5 text-[#2563eb] animate-spin shrink-0" />
        ) : (
          <ChevronRight
            className={`w-3.5 h-3.5 text-[#9ca3af] shrink-0 transition-transform ${
              expanded ? "rotate-90" : ""
            }`}
          />
        )}
        <span className="truncate font-medium">{summary.label}</span>
        {isLive && (
          <ChevronRight
            className={`w-3.5 h-3.5 text-[#9ca3af] shrink-0 transition-transform ${
              expanded ? "rotate-90" : ""
            }`}
          />
        )}
        {summary.errorCount > 0 && (
          <span className="text-[12px] text-[#dc2626] shrink-0">
            · {summary.errorCount} 项失败
          </span>
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 ml-1.5 pl-4 border-l border-[#e5e7eb] space-y-2">
          {items.map((item) => {
            if (item.kind === "reasoning") {
              return (
                <div key={item.id} className="flex items-start gap-2 py-0.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#9ca3af] shrink-0 mt-1" />
                  <div className="min-w-0 flex-1">
                    <MarkdownContent content={item.summary} variant="compact" />
                  </div>
                </div>
              );
            }

            if (item.kind === "command") {
              return <CommandRow key={item.id} item={item} />;
            }

            if (item.kind === "file_change") {
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 py-1 text-[13px] text-[#4b5563]"
                >
                  {item.status === "running" ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#2563eb] animate-spin shrink-0" />
                  ) : (
                    <FileEdit className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />
                  )}
                  <span className="text-[#6b7280] shrink-0">修改</span>
                  <span className="font-mono text-[#374151] truncate">
                    {item.files.length > 0
                      ? item.files.map((f) => extractBasename(f.path)).join(", ")
                      : "正在修改文件..."}
                  </span>
                </div>
              );
            }

            return (
              <div key={item.id} className="py-1 space-y-1 text-[13px]">
                <div className="flex items-center gap-1.5 text-[#6b7280] font-medium">
                  <ListChecks className="w-3.5 h-3.5 text-[#9ca3af] shrink-0" />
                  <span>执行计划</span>
                </div>
                <div className="pl-5 space-y-1">
                  {item.steps.map((step, i) => (
                    <div key={i} className="flex items-center gap-2 text-[#4b5563]">
                      <span
                        className={
                          step.status === "done"
                            ? "text-[#16a34a]"
                            : step.status === "in_progress"
                              ? "text-[#2563eb]"
                              : "text-[#9ca3af]"
                        }
                      >
                        {step.status === "done"
                          ? "✓"
                          : step.status === "in_progress"
                            ? "●"
                            : "○"}
                      </span>
                      <span>{step.title}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
