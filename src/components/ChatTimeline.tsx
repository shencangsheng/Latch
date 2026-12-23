import { useEffect, useMemo, useRef } from "react";
import { Check, AlertCircle, ArrowRightLeft, Sparkles } from "lucide-react";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type { EngineKind, TimelineItem } from "../types";
import { MarkdownContent } from "./MarkdownContent";
import { ThoughtChainGroup, type ThoughtItem } from "./ThoughtChainGroup";

interface Props {
  threadId: string | null;
  engine: EngineKind;
  items: TimelineItem[];
  isVaultPreview?: boolean;
  isTurnRunning?: boolean;
}

type TimelineBlock =
  | { type: "thought_group"; id: string; items: ThoughtItem[] }
  | {
      type: "single";
      item: Exclude<
        TimelineItem,
        { kind: "reasoning" | "command" | "file_change" | "plan" }
      >;
    };

function isThoughtItem(item: TimelineItem): item is ThoughtItem {
  return (
    item.kind === "reasoning" ||
    item.kind === "command" ||
    item.kind === "file_change" ||
    item.kind === "plan"
  );
}

function groupTimelineItems(items: TimelineItem[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  for (const item of items) {
    if (isThoughtItem(item)) {
      const prev = blocks[blocks.length - 1];
      if (prev !== undefined && prev.type === "thought_group") {
        prev.items.push(item);
      } else {
        blocks.push({
          type: "thought_group",
          id: `thought-${item.id}`,
          items: [item],
        });
      }
    } else {
      blocks.push({ type: "single", item });
    }
  }
  return blocks;
}

export function ChatTimeline({
  threadId,
  engine,
  items,
  isVaultPreview = false,
  isTurnRunning = false,
}: Props) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const resolveApproval = useWorkbenchStore((s) => s.resolveApproval);

  const blocks = useMemo(() => groupTimelineItems(items), [items]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items.length]);

  if (items.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-10 text-center">
        <div className="max-w-lg space-y-2.5">
          <h2 className="text-lg font-semibold text-[#171717]">
            {isVaultPreview ? "原生历史会话" : "开始新的工程对话"}
          </h2>
          <p className="text-sm text-[#6b7280] leading-relaxed">
            {isVaultPreview
              ? "在下方输入即可接续此原生历史会话，支持原引擎续聊或跨引擎自动交接。"
              : "在下方输入任务，随时在 Codex 与 Antigravity 之间切换；切换引擎时会自动生成只读交接快照。"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 sm:px-8 py-6">
      <div className="mx-auto w-full max-w-[820px] space-y-6 pb-4">
        {blocks.map((block, blockIdx) => {
          if (block.type === "thought_group") {
            const isTrailing = blockIdx === blocks.length - 1;
            return (
              <ThoughtChainGroup
                key={block.id}
                items={block.items}
                isActiveTrailing={isTurnRunning && isTrailing}
              />
            );
          }

          const item = block.item;

          if (item.kind === "user") {
            return (
              <div key={item.id} className="flex justify-end">
                <div className="max-w-[80%] px-4 py-2.5 rounded-2xl border border-[#e5e7eb]/70 bg-[#f4f4f5] text-[15px] text-[#171717] whitespace-pre-wrap break-words leading-7">
                  {item.text}
                </div>
              </div>
            );
          }

          if (item.kind === "agent_text") {
            return (
              <div key={item.id} className="w-full space-y-2">
                <div className="text-xs font-medium text-[#6b7280] flex items-center gap-2">
                  <span className="text-[#171717] font-semibold">
                    {item.engine === "codex" ? "Codex" : "Antigravity"}
                  </span>
                  {item.streaming && (
                    <span className="text-[#2563eb]">输出中...</span>
                  )}
                </div>
                <MarkdownContent content={item.text} />
              </div>
            );
          }

          if (item.kind === "approval") {
            return (
              <div
                key={item.id}
                className="w-full rounded-xl border border-[#bfdbfe] bg-[#eff6ff] p-4 space-y-3 text-sm"
              >
                <div className="font-semibold text-[#1e3a8a]">需要授权确认</div>
                <div className="text-[#1f2937] font-mono text-[13px] whitespace-pre-wrap">
                  {item.prompt}
                </div>
                {item.resolved !== undefined ? (
                  <div className="flex items-center gap-1.5 text-[#16a34a] font-medium">
                    <Check className="w-4 h-4" />
                    <span>已处理：{item.resolved}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {item.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={threadId === null}
                        onClick={() => {
                          if (threadId !== null) {
                            void resolveApproval(
                              threadId,
                              item.id,
                              item.procId,
                              item.rpcId,
                              opt.decision,
                              opt.label,
                              engine
                            );
                          }
                        }}
                        className="px-3.5 py-2 rounded-md border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#171717] font-medium cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          if (item.kind === "handoff") {
            return (
              <div
                key={item.id}
                className="py-2 flex items-center gap-2 text-xs text-[#6b7280]"
              >
                <div className="flex-1 h-px bg-[#e5e7eb]" />
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>
                  已从 {item.fromEngine === "codex" ? "Codex" : "Antigravity"} 切换至{" "}
                  {item.toEngine === "codex" ? "Codex" : "Antigravity"}（
                  {item.mode === "focused" ? "Focused 精选" : "Full 快照"}）
                </span>
                <div className="flex-1 h-px bg-[#e5e7eb]" />
              </div>
            );
          }

          if (item.kind === "notice") {
            return (
              <div
                key={item.id}
                className="py-2 flex items-center gap-2 text-xs text-[#6b7280]"
              >
                <div className="flex-1 h-px bg-[#e5e7eb]" />
                <Sparkles className="w-3.5 h-3.5 text-[#2563eb]" />
                <span>{item.message}</span>
                <div className="flex-1 h-px bg-[#e5e7eb]" />
              </div>
            );
          }

          return (
            <div
              key={item.id}
              className="w-full rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm text-[#991b1b] flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="whitespace-pre-wrap">{item.message}</span>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
