import type { ContextUsage, EngineKind, TimelineItem } from "../types";

export interface ContextSummary {
  usedTokens: number;
  contextWindow: number;
  percent: number;
  isEstimated: boolean;
}

export function getDefaultContextWindow(
  engine: EngineKind,
  modelId: string | null | undefined
): number {
  const normalized = (modelId ?? "").toLowerCase();

  if (normalized.includes("1m")) {
    return 1_000_000;
  }
  if (normalized.includes("400k")) {
    return 400_000;
  }
  if (normalized.includes("200k")) {
    return 200_000;
  }
  if (normalized.includes("128k")) {
    return 128_000;
  }

  if (engine === "antigravity") {
    if (normalized.includes("claude")) {
      return 200_000;
    }
    return 1_000_000;
  }

  // Codex default effective context window
  return 258_000;
}

function estimateTextTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    }
  }
  const otherCount = text.length - cjkCount;
  return Math.ceil(cjkCount * 0.7 + otherCount / 4);
}

export function estimateTimelineTokens(items: TimelineItem[]): number {
  if (items.length === 0) {
    return 0;
  }
  let total = 0;
  for (const item of items) {
    if (item.kind === "user") {
      total += estimateTextTokens(item.text) + 8;
    } else if (item.kind === "agent_text") {
      total += estimateTextTokens(item.text) + 8;
    } else if (item.kind === "reasoning") {
      total += estimateTextTokens(item.summary);
    } else if (item.kind === "command") {
      total += estimateTextTokens(item.cmd) + estimateTextTokens(item.output);
    } else if (item.kind === "file_change" && item.patch !== undefined) {
      total += estimateTextTokens(item.patch);
    }
  }
  return total;
}

export function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe < 1000) {
    return String(safe);
  }
  if (safe >= 1_000_000) {
    const millions = safe / 1_000_000;
    const formatted =
      millions >= 10 ? Math.round(millions).toString() : millions.toFixed(1).replace(/\.0$/, "");
    return `${formatted}M`;
  }
  if (safe >= 10_000) {
    return `${Math.round(safe / 1000)}k`;
  }
  const thousands = (safe / 1000).toFixed(1).replace(/\.0$/, "");
  return `${thousands}k`;
}

export function computeContextSummary(
  engine: EngineKind,
  modelId: string | null | undefined,
  liveUsage: ContextUsage | undefined,
  timelineItems: TimelineItem[]
): ContextSummary {
  const fallbackWindow = getDefaultContextWindow(engine, modelId);
  const contextWindow =
    liveUsage !== undefined && liveUsage.contextWindow > 0
      ? liveUsage.contextWindow
      : fallbackWindow;

  if (liveUsage !== undefined) {
    const usedTokens = Math.max(0, liveUsage.usedTokens);
    const percent =
      contextWindow > 0
        ? Math.min(100, Math.max(0, Math.round((usedTokens / contextWindow) * 100)))
        : 0;
    return {
      usedTokens,
      contextWindow,
      percent,
      isEstimated: liveUsage.source === "estimated",
    };
  }

  const estimatedTokens = estimateTimelineTokens(timelineItems);
  const percent =
    contextWindow > 0
      ? Math.min(100, Math.max(0, Math.round((estimatedTokens / contextWindow) * 100)))
      : 0;
  return {
    usedTokens: estimatedTokens,
    contextWindow,
    percent,
    isEstimated: estimatedTokens > 0,
  };
}
