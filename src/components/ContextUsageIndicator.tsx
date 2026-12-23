import { formatTokenCount, type ContextSummary } from "../lib/contextUsage";

interface Props {
  summary: ContextSummary;
}

const RING_SIZE = 18;
const STROKE_WIDTH = 2.4;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function getProgressStroke(percent: number): string {
  if (percent >= 95) {
    return "#dc2626";
  }
  if (percent >= 85) {
    return "#d97706";
  }
  return "#6b7280";
}

export function ContextUsageIndicator({ summary }: Props) {
  const { usedTokens, contextWindow, percent, isEstimated } = summary;
  const clampedPercent = Math.min(100, Math.max(0, percent));
  const visualPercent =
    usedTokens > 0 && clampedPercent === 0 ? 1 : clampedPercent;
  const dashOffset = CIRCUMFERENCE * (1 - visualPercent / 100);
  const progressColor = getProgressStroke(clampedPercent);

  const usedText = formatTokenCount(usedTokens);
  const totalText = formatTokenCount(contextWindow);
  const usageLine = isEstimated
    ? `约已用 ${usedText} 标记，共 ${totalText}`
    : `已用 ${usedText} 标记，共 ${totalText}`;

  return (
    <div className="relative group inline-flex items-center">
      <button
        type="button"
        aria-label={`上下文窗口：${clampedPercent}% 已用，${usageLine}`}
        className="h-9 w-9 rounded-md border border-transparent hover:border-[#e5e7eb] hover:bg-[#f3f4f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]/40 flex items-center justify-center cursor-default transition-colors"
      >
        <svg
          width={RING_SIZE}
          height={RING_SIZE}
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          className="shrink-0 overflow-visible"
          aria-hidden="true"
        >
          <circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke="#d1d5db"
            strokeWidth={STROKE_WIDTH}
          />
          {visualPercent > 0 && (
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={progressColor}
              strokeWidth={STROKE_WIDTH}
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
              className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
            />
          )}
        </svg>
      </button>

      {/* Dark hover popover matching Codex context window tooltip */}
      <div
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 z-50 rounded-2xl bg-[#1c1c1e] text-white px-4 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.22)] text-center whitespace-nowrap opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150"
      >
        <div className="text-[12.5px] text-[#9ca3af] leading-snug">
          上下文窗口：
        </div>
        <div className="text-[13px] text-[#d1d5db] font-medium tabular-nums mt-0.5 leading-snug">
          {clampedPercent}% 已用
        </div>
        <div className="text-[13.5px] text-white font-medium tabular-nums mt-0.5 leading-snug">
          {usageLine}
        </div>
      </div>
    </div>
  );
}
