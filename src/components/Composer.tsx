import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Command,
  Infinity as InfinityIcon,
  RefreshCw,
  Send,
  Square,
} from "lucide-react";
import {
  mergeChatCommands,
  shouldExecuteImmediately,
} from "../lib/chatCommands";
import { computeContextSummary } from "../lib/contextUsage";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type { ChatCommand, EngineKind } from "../types";
import { ContextUsageIndicator } from "./ContextUsageIndicator";

interface EffortMeta {
  title: string;
  shortLabel: string;
  subtitle: string;
  labelColor: string;
  barGradient: string;
  showStars: boolean;
}

const EFFORT_META: Record<string, EffortMeta> = {
  none: {
    title: "None",
    shortLabel: "无",
    subtitle: "关闭额外推理，最快响应",
    labelColor: "text-[#525252]",
    barGradient: "linear-gradient(90deg, #9ca3af 0%, #6b7280 100%)",
    showStars: false,
  },
  minimal: {
    title: "Minimal",
    shortLabel: "极低",
    subtitle: "极轻量推理，适合简单问答",
    labelColor: "text-[#525252]",
    barGradient: "linear-gradient(90deg, #94a3b8 0%, #64748b 100%)",
    showStars: false,
  },
  low: {
    title: "Low",
    shortLabel: "低",
    subtitle: "快速响应，轻量思考",
    labelColor: "text-[#374151]",
    barGradient: "linear-gradient(90deg, #60a5fa 0%, #3b82f6 100%)",
    showStars: false,
  },
  medium: {
    title: "Medium",
    shortLabel: "中",
    subtitle: "大多数编码任务的均衡推理",
    labelColor: "text-[#1d4ed8]",
    barGradient: "linear-gradient(90deg, #3b82f6 0%, #2563eb 100%)",
    showStars: false,
  },
  high: {
    title: "High",
    shortLabel: "高",
    subtitle: "更深度的编码与 Agent 推理",
    labelColor: "text-[#2563eb]",
    barGradient: "linear-gradient(90deg, #2563eb 0%, #4f46e5 100%)",
    showStars: false,
  },
  xhigh: {
    title: "Extra High",
    shortLabel: "超高",
    subtitle: "高难度任务的深度推理",
    labelColor: "text-[#4f46e5]",
    barGradient: "linear-gradient(90deg, #2563eb 0%, #6366f1 65%, #7c3aed 100%)",
    showStars: true,
  },
  max: {
    title: "Max",
    shortLabel: "最大",
    subtitle: "复杂任务的极限推理，额度消耗较快",
    labelColor: "text-[#6d28d9]",
    barGradient: "linear-gradient(90deg, #1d4ed8 0%, #6366f1 55%, #8b5cf6 100%)",
    showStars: true,
  },
  ultra: {
    title: "Ultra",
    shortLabel: "Ultra",
    subtitle: "使用额度消耗更快",
    labelColor: "text-[#7c3aed]",
    barGradient: "linear-gradient(90deg, #1d4ed8 0%, #5b5bf6 50%, #9353ff 100%)",
    showStars: true,
  },
  persistent: {
    title: "Persistent",
    shortLabel: "持久",
    subtitle: "持续推进长耗时任务直至完成",
    labelColor: "text-[#7c3aed]",
    barGradient: "linear-gradient(90deg, #1d4ed8 0%, #5b5bf6 50%, #9353ff 100%)",
    showStars: true,
  },
};

const STAR_SPARKLES = [
  { left: "10%", top: "30%", size: 2.5, opacity: 0.9 },
  { left: "18%", top: "68%", size: 2, opacity: 0.7 },
  { left: "28%", top: "38%", size: 2, opacity: 0.85 },
  { left: "39%", top: "24%", size: 2, opacity: 0.65 },
  { left: "48%", top: "66%", size: 2.5, opacity: 0.85 },
  { left: "60%", top: "32%", size: 2, opacity: 0.75 },
  { left: "70%", top: "62%", size: 2, opacity: 0.7 },
  { left: "80%", top: "28%", size: 2.5, opacity: 0.9 },
];

type OpenMenu = "engine" | "model" | "handoff" | "commands" | null;

const COMMAND_SOURCE_BADGE: Record<
  ChatCommand["source"],
  { label: string; className: string }
> = {
  api: {
    label: "接口",
    className: "bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]",
  },
  custom: {
    label: "自定义",
    className: "bg-[#f5f3ff] text-[#6d28d9] border-[#ddd6fe]",
  },
  builtin: {
    label: "默认",
    className: "bg-[#f3f4f6] text-[#4b5563] border-[#e5e7eb]",
  },
};

function getEffortMeta(value: string, fallbackDesc?: string): EffortMeta {
  const found = EFFORT_META[value];
  if (found !== undefined) {
    return found;
  }
  return {
    title: value,
    shortLabel: value,
    subtitle: fallbackDesc ?? "调节思考强度",
    labelColor: "text-[#171717]",
    barGradient: "linear-gradient(90deg, #3b82f6 0%, #2563eb 100%)",
    showStars: false,
  };
}

export function Composer() {
  const {
    composerText,
    selectedEngine,
    handoffMode,
    appSettings,
    apiCommandsByEngine,
    modelsByEngine,
    modelsLoading,
    modelsError,
    selectedModelByEngine,
    selectedEffortByEngine,
    activeThreadId,
    activeVaultSession,
    threads,
    timelines,
    contextUsageByThread,
    runningThreads,
    setComposerText,
    setSelectedEngine,
    setSelectedModel,
    setSelectedEffort,
    loadCodexModels,
    loadAntigravityModels,
    setHandoffMode,
    sendMessage,
    interruptActiveTurn,
  } = useWorkbenchStore();

  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [slashDismissedText, setSlashDismissedText] = useState<string | null>(
    null
  );
  const [activeCommandIdx, setActiveCommandIdx] = useState(0);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const composerBoxRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const allCommands = useMemo(
    () =>
      mergeChatCommands(
        selectedEngine,
        apiCommandsByEngine[selectedEngine],
        appSettings.customCommands
      ),
    [selectedEngine, apiCommandsByEngine, appSettings.customCommands]
  );

  // Detect active "/query" prefix at start of composer (no whitespace after '/')
  const slashQuery = useMemo(() => {
    if (!composerText.startsWith("/")) {
      return null;
    }
    const rest = composerText.slice(1);
    if (/\s/.test(rest)) {
      return null;
    }
    return rest.toLowerCase();
  }, [composerText]);

  const slashAutoOpen =
    slashQuery !== null && slashDismissedText !== composerText;
  const isCommandMenuOpen = openMenu === "commands" || slashAutoOpen;

  const filteredCommands = useMemo(() => {
    const query =
      openMenu === "commands" && slashQuery === null ? "" : (slashQuery ?? "");
    if (query.length === 0) {
      return allCommands;
    }
    return allCommands.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(query) ||
        cmd.description.toLowerCase().includes(query)
    );
  }, [allCommands, openMenu, slashQuery]);

  useEffect(() => {
    setActiveCommandIdx(0);
  }, [slashQuery, openMenu, selectedEngine]);

  useEffect(() => {
    if (openMenu === null && !slashAutoOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        openMenu !== null &&
        openMenu !== "commands" &&
        toolbarRef.current !== null &&
        !toolbarRef.current.contains(target)
      ) {
        setOpenMenu(null);
      }
      if (
        isCommandMenuOpen &&
        composerBoxRef.current !== null &&
        !composerBoxRef.current.contains(target)
      ) {
        setOpenMenu(null);
        if (slashAutoOpen) {
          setSlashDismissedText(composerText);
        }
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
        if (slashAutoOpen) {
          setSlashDismissedText(composerText);
        }
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu, slashAutoOpen, isCommandMenuOpen, composerText]);

  const activeThread = threads.find((t) => t.id === activeThreadId);
  const isVaultView = activeVaultSession !== null && activeThread === undefined;
  const isRunning =
    activeThreadId !== null && runningThreads[activeThreadId] === true;
  const vaultItemsCount =
    isVaultView && activeVaultSession !== null
      ? (timelines[`vault:${activeVaultSession.nativeId}`]?.length ?? 0)
      : 0;
  const hasHistory =
    (activeThreadId !== null && (timelines[activeThreadId]?.length ?? 0) > 0) ||
    vaultItemsCount > 0;
  const willHandoff = isVaultView
    ? hasHistory &&
      activeVaultSession !== null &&
      !(activeVaultSession.engine === "codex" && selectedEngine === "codex")
    : hasHistory &&
      activeThread !== undefined &&
      activeThread.activeEngine !== selectedEngine;

  const availableModels = modelsByEngine[selectedEngine];
  const isModelsLoading = modelsLoading[selectedEngine];
  const currentModelsError = modelsError[selectedEngine];
  const selectedModelId = selectedModelByEngine[selectedEngine];
  const selectedEffort = selectedEffortByEngine[selectedEngine];
  const currentModel = availableModels.find((m) => m.id === selectedModelId);
  const availableEfforts = currentModel?.supportedReasoningEfforts ?? [];

  const activeTimelineKey =
    activeThreadId !== null
      ? activeThreadId
      : activeVaultSession !== null
        ? `vault:${activeVaultSession.nativeId}`
        : null;
  const activeTimelineItems =
    activeTimelineKey !== null ? (timelines[activeTimelineKey] ?? []) : [];
  const activeLiveContextUsage =
    activeThreadId !== null ? contextUsageByThread[activeThreadId] : undefined;
  const contextSummary = useMemo(
    () =>
      computeContextSummary(
        selectedEngine,
        selectedModelId,
        activeLiveContextUsage,
        activeTimelineItems
      ),
    [selectedEngine, selectedModelId, activeLiveContextUsage, activeTimelineItems]
  );

  const persistentOption = availableEfforts.find(
    (e) => e.value === "persistent"
  );
  const sliderEfforts =
    persistentOption !== undefined
      ? availableEfforts.filter((e) => e.value !== "persistent")
      : availableEfforts;
  const isPersistentActive =
    persistentOption !== undefined && selectedEffort === "persistent";

  const rawSliderIndex = sliderEfforts.findIndex(
    (e) => e.value === selectedEffort
  );
  const sliderIndex = isPersistentActive
    ? Math.max(0, sliderEfforts.length - 1)
    : rawSliderIndex >= 0
      ? rawSliderIndex
      : 0;

  const currentEffortOption =
    availableEfforts.find((e) => e.value === selectedEffort) ??
    availableEfforts[0];
  const effortMeta =
    currentEffortOption !== undefined
      ? getEffortMeta(
          currentEffortOption.value,
          currentEffortOption.description
        )
      : null;

  const sliderFraction =
    sliderEfforts.length > 1
      ? sliderIndex / (sliderEfforts.length - 1)
      : 1;
  const effectiveFraction = isPersistentActive ? 1 : sliderFraction;
  const capsuleWidth = `calc(26px + (100% - 26px) * ${effectiveFraction})`;
  const thumbLeft = `calc(1px + (100% - 26px) * ${effectiveFraction})`;

  const engineLabel =
    selectedEngine === "codex" ? "Codex · 默认账号" : "Antigravity · 默认账号";
  const modelButtonLabel = isModelsLoading
    ? "加载模型中..."
    : (currentModel?.displayName ?? "默认模型");

  const handleSelectCommand = (cmd: ChatCommand, mode: "fill" | "auto") => {
    setOpenMenu(null);
    setSlashDismissedText(null);
    if (mode === "auto" && shouldExecuteImmediately(cmd) && !isRunning) {
      void sendMessage(`/${cmd.name}`);
      return;
    }
    const nextText = `/${cmd.name} `;
    setComposerText(nextText);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  return (
    <div className="px-6 py-4 border-t border-[#e5e7eb] bg-white">
      <div
        ref={composerBoxRef}
        className="relative rounded-lg border border-[#d1d5db] focus-within:border-[#2563eb] bg-white p-3.5 space-y-3 transition-colors"
      >
        {/* Slash Commands Popover */}
        {isCommandMenuOpen && (
          <div className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-[#e5e7eb] bg-white shadow-lg overflow-hidden z-50">
            <div className="px-3.5 py-2 border-b border-[#f3f4f6] flex items-center justify-between text-[12px] text-[#6b7280] bg-[#fafafa]">
              <span className="font-medium text-[#374151]">
                对话指令（{selectedEngine === "codex" ? "Codex" : "Antigravity"}）
              </span>
              <span>↑↓ 选择 · Tab 补全 · Enter 执行</span>
            </div>
            <div className="max-h-64 overflow-y-auto py-1">
              {filteredCommands.length > 0 ? (
                filteredCommands.map((cmd, idx) => {
                  const active = idx === activeCommandIdx;
                  const badge = COMMAND_SOURCE_BADGE[cmd.source];
                  return (
                    <button
                      key={`${cmd.source}-${cmd.id}`}
                      type="button"
                      onMouseEnter={() => setActiveCommandIdx(idx)}
                      onClick={() => handleSelectCommand(cmd, "auto")}
                      className={`w-full px-3.5 py-2 text-left flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                        active
                          ? "bg-[#f3f4f6] text-[#171717]"
                          : "text-[#374151] hover:bg-[#f9fafb]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[13.5px] font-semibold text-[#171717]">
                            /{cmd.name}
                          </span>
                          <span
                            className={`text-[11px] px-1.5 py-0.5 rounded border font-medium leading-none ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {cmd.inputHint !== undefined && (
                            <span className="text-[12px] text-[#9ca3af] truncate">
                              {cmd.inputHint}
                            </span>
                          )}
                        </div>
                        <div className="text-[12.5px] text-[#6b7280] truncate mt-0.5">
                          {cmd.description}
                        </div>
                      </div>
                      {shouldExecuteImmediately(cmd) && (
                        <span className="text-[11.5px] text-[#9ca3af] shrink-0 mt-0.5">
                          立即执行
                        </span>
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="px-3.5 py-4 text-[13px] text-[#6b7280] text-center">
                  未找到匹配的指令，可在「设置 → 对话指令」中添加自定义指令
                </div>
              )}
            </div>
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={composerText}
          onChange={(e) => {
            setComposerText(e.target.value);
            if (slashDismissedText !== null) {
              setSlashDismissedText(null);
            }
          }}
          onKeyDown={(e) => {
            if (isCommandMenuOpen && filteredCommands.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveCommandIdx(
                  (prev) => (prev + 1) % filteredCommands.length
                );
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveCommandIdx(
                  (prev) =>
                    (prev - 1 + filteredCommands.length) %
                    filteredCommands.length
                );
                return;
              }
              if (e.key === "Tab") {
                e.preventDefault();
                const selected = filteredCommands[activeCommandIdx];
                if (selected !== undefined) {
                  handleSelectCommand(selected, "fill");
                }
                return;
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                const selected = filteredCommands[activeCommandIdx];
                if (selected !== undefined) {
                  handleSelectCommand(selected, "auto");
                }
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!isRunning) {
                void sendMessage();
              }
            }
          }}
          rows={4}
          placeholder="输入任务指令，或输入 / 唤起对话指令（Enter 发送，Shift+Enter 换行）..."
          className="w-full min-h-[104px] resize-none bg-transparent text-[15px] text-[#171717] placeholder:text-[#9ca3af] focus:outline-none leading-relaxed"
        />

        <div className="pt-2.5 border-t border-[#f3f4f6] flex flex-wrap items-center justify-between gap-2.5 text-sm">
          <div
            ref={toolbarRef}
            className="flex flex-wrap items-center gap-2.5"
          >
            {/* Engine selector (custom upward popover) */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((prev) => (prev === "engine" ? null : "engine"))
                }
                title="选择执行引擎"
                className="h-9 px-3 rounded-md border border-[#d1d5db] bg-[#f8f9fa] hover:bg-[#f3f4f6] text-[#171717] text-[13.5px] font-medium flex items-center gap-2 cursor-pointer transition-colors"
              >
                <span>{engineLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#6b7280] transition-transform ${
                    openMenu === "engine" ? "rotate-180" : ""
                  }`}
                />
              </button>

              {openMenu === "engine" && (
                <div className="absolute bottom-full left-0 mb-2 w-56 rounded-lg border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                  {(
                    [
                      {
                        id: "codex" as EngineKind,
                        label: "Codex · 默认账号",
                        desc: "本地 Codex App-Server",
                      },
                      {
                        id: "antigravity" as EngineKind,
                        label: "Antigravity · 默认账号",
                        desc: "Antigravity Hub / ACP",
                      },
                    ] as const
                  ).map((item) => {
                    const active = selectedEngine === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedEngine(item.id);
                          setOpenMenu(null);
                        }}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          active
                            ? "bg-[#f3f4f6] text-[#171717]"
                            : "text-[#374151] hover:bg-[#f9fafb]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-medium truncate">
                            {item.label}
                          </div>
                          <div className="text-[12px] text-[#6b7280] truncate">
                            {item.desc}
                          </div>
                        </div>
                        {active && (
                          <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Standalone Model selector (custom upward popover) */}
            <div className="relative">
              <button
                type="button"
                disabled={isModelsLoading}
                onClick={() =>
                  setOpenMenu((prev) => (prev === "model" ? null : "model"))
                }
                title={
                  currentModel?.description ??
                  currentModelsError ??
                  "选择模型"
                }
                className="h-9 px-3 rounded-md border border-[#d1d5db] bg-[#f8f9fa] hover:bg-[#f3f4f6] disabled:opacity-60 disabled:cursor-not-allowed text-[#171717] text-[13.5px] font-medium flex items-center gap-2 cursor-pointer transition-colors max-w-[240px]"
              >
                <span className="truncate">{modelButtonLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#6b7280] shrink-0 transition-transform ${
                    openMenu === "model" ? "rotate-180" : ""
                  }`}
                />
              </button>

              {openMenu === "model" && (
                <div className="absolute bottom-full left-0 mb-2 w-72 max-h-80 overflow-y-auto rounded-lg border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                  {availableModels.length > 0 ? (
                    availableModels.map((m) => {
                      const active = m.id === selectedModelId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedModel(selectedEngine, m.id);
                            setOpenMenu(null);
                          }}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            active
                              ? "bg-[#f3f4f6] text-[#171717]"
                              : "text-[#374151] hover:bg-[#f9fafb]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium truncate">
                              {m.displayName}
                            </div>
                            {m.description !== undefined &&
                              m.description.length > 0 && (
                                <div className="text-[12px] text-[#6b7280] truncate mt-0.5">
                                  {m.description}
                                </div>
                              )}
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                          )}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-3.5 py-3 space-y-2.5">
                      <div className="text-[13px] text-[#6b7280] leading-relaxed">
                        {currentModelsError !== null
                          ? `加载模型列表失败：${currentModelsError}`
                          : "当前未获取到可用模型列表"}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedEngine === "codex") {
                            void loadCodexModels();
                          } else {
                            void loadAntigravityModels();
                          }
                        }}
                        className="h-8 px-3 rounded-md border border-[#d1d5db] bg-[#f8f9fa] hover:bg-[#f3f4f6] text-[13px] font-medium text-[#171717] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>重新加载模型</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Codex-style inline reasoning effort pill slider + optional ∞ persistent toggle */}
            {availableEfforts.length > 0 && effortMeta !== null && (
              <div
                title={`思考强度：${effortMeta.title} — ${effortMeta.subtitle}`}
                className="h-9 pl-3 pr-1.5 rounded-md border border-[#d1d5db] bg-[#f8f9fa] flex items-center gap-2.5 select-none"
              >
                <span className="text-[13px] text-[#6b7280] shrink-0">
                  思考
                </span>

                {/* Chunky Codex-style gradient pill slider */}
                <div className="relative w-36 h-7 rounded-full bg-[#eef0f3] border border-[#e2e5ea] flex items-center">
                  {/* Filled gradient capsule */}
                  <div
                    className="relative h-full rounded-full overflow-hidden transition-[width] duration-100"
                    style={{
                      width: capsuleWidth,
                      background: effortMeta.barGradient,
                    }}
                  >
                    {effortMeta.showStars &&
                      STAR_SPARKLES.map((star, idx) => (
                        <span
                          key={idx}
                          className="pointer-events-none absolute rounded-full bg-white"
                          style={{
                            left: star.left,
                            top: star.top,
                            width: `${star.size}px`,
                            height: `${star.size}px`,
                            opacity: star.opacity,
                            boxShadow: "0 0 3px rgba(255,255,255,0.9)",
                          }}
                        />
                      ))}
                  </div>

                  {/* Subtle step dots on unfilled portion */}
                  {sliderEfforts.length > 1 && (
                    <div className="pointer-events-none absolute inset-x-[11px] flex items-center justify-between">
                      {sliderEfforts.map((opt, idx) => (
                        <span
                          key={opt.value}
                          className={`w-1 h-1 rounded-full ${
                            isPersistentActive || idx <= sliderIndex
                              ? "bg-transparent"
                              : "bg-[#cbd5e1]"
                          }`}
                        />
                      ))}
                    </div>
                  )}

                  {/* Crisp white circular thumb */}
                  <div
                    className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white border border-black/10 shadow-[0_1px_5px_rgba(0,0,0,0.18)] transition-[left] duration-100"
                    style={{
                      left: thumbLeft,
                    }}
                  />

                  {/* Native accessible range overlay for smooth drag & click */}
                  <input
                    type="range"
                    aria-label="思考强度"
                    min={0}
                    max={Math.max(0, sliderEfforts.length - 1)}
                    step={1}
                    value={sliderIndex}
                    onChange={(e) => {
                      const nextIdx = Number(e.target.value);
                      const nextOpt = sliderEfforts[nextIdx];
                      if (nextOpt !== undefined) {
                        setSelectedEffort(selectedEngine, nextOpt.value);
                      }
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize m-0"
                  />
                </div>

                {persistentOption !== undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isPersistentActive) {
                        const fallback =
                          sliderEfforts[sliderEfforts.length - 1]?.value ??
                          currentModel?.defaultReasoningEffort ??
                          "";
                        if (fallback.length > 0) {
                          setSelectedEffort(selectedEngine, fallback);
                        }
                      } else {
                        setSelectedEffort(
                          selectedEngine,
                          persistentOption.value
                        );
                      }
                    }}
                    title="持久模式（Persistent）：持续执行长耗时任务"
                    className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                      isPersistentActive
                        ? "border-[#7c3aed] bg-[#f5f3ff] text-[#7c3aed] shadow-xs"
                        : "border-[#d1d5db] bg-white text-[#6b7280] hover:text-[#171717] hover:bg-[#f3f4f6]"
                    }`}
                  >
                    <InfinityIcon className="w-3.5 h-3.5" />
                  </button>
                )}

                <span
                  className={`text-[13px] font-semibold min-w-[34px] text-center tabular-nums shrink-0 ${effortMeta.labelColor}`}
                >
                  {effortMeta.shortLabel}
                </span>
              </div>
            )}

            {/* Context window circular ring indicator with dark hover tooltip */}
            <ContextUsageIndicator summary={contextSummary} />

            {/* Handoff mode selector (custom upward popover) */}
            {willHandoff && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((prev) =>
                      prev === "handoff" ? null : "handoff"
                    )
                  }
                  title="跨引擎续接时附带的上下文模式"
                  className="h-9 px-3 rounded-md border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1e40af] text-[13.5px] font-medium flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <span>
                    {handoffMode === "focused"
                      ? "续接：Focused 精选摘要"
                      : "续接：Full 附只读快照"}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#1e40af] transition-transform ${
                      openMenu === "handoff" ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {openMenu === "handoff" && (
                  <div className="absolute bottom-full left-0 mb-2 w-64 rounded-lg border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                    {(
                      [
                        {
                          id: "focused" as const,
                          label: "Focused 精选摘要",
                          desc: "仅携带关键上下文摘要",
                        },
                        {
                          id: "full" as const,
                          label: "Full 附只读快照路径",
                          desc: "附加完整对话只读快照文件",
                        },
                      ] as const
                    ).map((item) => {
                      const active = handoffMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setHandoffMode(item.id);
                            setOpenMenu(null);
                          }}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            active
                              ? "bg-[#eff6ff] text-[#1e40af]"
                              : "text-[#374151] hover:bg-[#f9fafb]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-medium truncate">
                              {item.label}
                            </div>
                            <div className="text-[12px] text-[#6b7280] truncate">
                              {item.desc}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setOpenMenu((prev) =>
                  prev === "commands" ? null : "commands"
                )
              }
              title="查看或插入对话指令（快捷键 /）"
              className={`h-9 px-2.5 rounded-md border text-[13px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                openMenu === "commands"
                  ? "border-[#171717] bg-[#171717] text-white"
                  : "border-[#d1d5db] bg-[#f8f9fa] hover:bg-[#f3f4f6] text-[#374151]"
              }`}
            >
              <Command className="w-3.5 h-3.5" />
              <span>指令</span>
            </button>
            {isRunning ? (
              <button
                type="button"
                onClick={() => void interruptActiveTurn()}
                className="h-9 px-4 rounded-md border border-[#dc2626] bg-[#fef2f2] hover:bg-[#fee2e2] text-[#b91c1c] text-sm font-medium flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={composerText.trim().length === 0}
                onClick={() => void sendMessage()}
                className="h-9 px-4 rounded-md bg-[#171717] hover:bg-[#374151] disabled:opacity-40 text-white text-sm font-medium flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                <Send className="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
