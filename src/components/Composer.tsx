import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Command,
  RefreshCw,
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
}

const EFFORT_META: Record<string, EffortMeta> = {
  none: {
    title: "None",
    shortLabel: "无",
    subtitle: "关闭额外推理，最快响应",
  },
  minimal: {
    title: "Minimal",
    shortLabel: "极低",
    subtitle: "极轻量推理，适合简单问答",
  },
  low: {
    title: "Low",
    shortLabel: "低",
    subtitle: "快速响应，轻量思考",
  },
  medium: {
    title: "Medium",
    shortLabel: "中",
    subtitle: "大多数编码任务的均衡推理",
  },
  high: {
    title: "High",
    shortLabel: "高",
    subtitle: "更深度的编码与 Agent 推理",
  },
  xhigh: {
    title: "Extra High",
    shortLabel: "超高",
    subtitle: "高难度任务的深度推理",
  },
  max: {
    title: "Max",
    shortLabel: "最大",
    subtitle: "复杂任务的极限推理，额度消耗较快",
  },
  ultra: {
    title: "Ultra",
    shortLabel: "Ultra",
    subtitle: "使用额度消耗更快",
  },
  persistent: {
    title: "Persistent",
    shortLabel: "持久",
    subtitle: "持续推进长耗时任务直至完成",
  },
};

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
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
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

  useEffect(() => {
    const el = textareaRef.current;
    if (el === null) {
      return;
    }
    el.style.height = "auto";
    const nextHeight = Math.min(200, Math.max(44, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [composerText]);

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

  const submenuModel =
    availableModels.find((m) => m.id === (hoveredModelId ?? selectedModelId)) ??
    null;

  const engineLabel = selectedEngine === "codex" ? "Codex" : "Antigravity";
  const modelButtonLabel = isModelsLoading
    ? "加载中..."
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
    <div className="px-6 sm:px-8 pt-2 pb-4 bg-white">
      <div
        ref={composerBoxRef}
        className="relative mx-auto w-full max-w-[820px] rounded-2xl border border-[#e5e7eb] focus-within:border-[#d1d5db] shadow-[0_2px_10px_rgba(0,0,0,0.03)] focus-within:shadow-[0_4px_14px_rgba(0,0,0,0.06)] bg-white px-4 pt-3 pb-2.5 space-y-2 transition-all"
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
          rows={2}
          placeholder="输入任务指令，或输入 / 唤起对话指令（Enter 发送，Shift+Enter 换行）..."
          className="w-full min-h-[44px] max-h-[200px] resize-none bg-transparent text-[14.5px] text-[#171717] placeholder:text-[#9ca3af] focus:outline-none leading-6 overflow-y-auto"
        />

        <div className="pt-0.5 flex items-center justify-between gap-2 text-sm">
          <div
            ref={toolbarRef}
            className="flex flex-wrap items-center gap-1 min-w-0"
          >
            {/* Engine selector (custom upward popover) */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((prev) => (prev === "engine" ? null : "engine"))
                }
                title={`选择执行引擎（当前：${engineLabel} · 默认账号）`}
                className="h-7 px-2 rounded-lg hover:bg-[#f3f4f6] text-[#4b5563] hover:text-[#171717] text-[12.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span>{engineLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#9ca3af] transition-transform ${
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

            {/* Model selector with reasoning effort submenu */}
            <div className="relative">
              <button
                type="button"
                disabled={isModelsLoading}
                onClick={() => {
                  setHoveredModelId(selectedModelId);
                  setOpenMenu((prev) => (prev === "model" ? null : "model"));
                }}
                title={
                  currentModel?.description ??
                  currentModelsError ??
                  "选择模型与思考强度"
                }
                className="h-7 px-2 rounded-lg hover:bg-[#f3f4f6] disabled:opacity-60 disabled:cursor-not-allowed text-[#4b5563] hover:text-[#171717] text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors max-w-[230px]"
              >
                <span className="truncate">{modelButtonLabel}</span>
                {!isModelsLoading && effortMeta !== null && (
                  <span className="text-[12px] text-[#9ca3af] font-normal shrink-0">
                    {effortMeta.shortLabel}
                  </span>
                )}
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#9ca3af] shrink-0 transition-transform ${
                    openMenu === "model" ? "rotate-180" : ""
                  }`}
                />
              </button>

              {openMenu === "model" && (
                <div
                  onMouseLeave={() => setHoveredModelId(selectedModelId)}
                  className="absolute bottom-full left-0 mb-2 z-50"
                >
                  <div className="relative">
                    <div className="w-72 max-h-80 overflow-y-auto rounded-xl border border-[#e5e7eb] bg-white shadow-lg py-1.5">
                      {availableModels.length > 0 ? (
                        availableModels.map((m) => {
                          const active = m.id === selectedModelId;
                          const isHovered = m.id === submenuModel?.id;
                          const hasEfforts =
                            m.supportedReasoningEfforts.length > 0;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onMouseEnter={() => setHoveredModelId(m.id)}
                              onFocus={() => setHoveredModelId(m.id)}
                              onClick={() => {
                                setSelectedModel(selectedEngine, m.id);
                                setOpenMenu(null);
                              }}
                              className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                active
                                  ? "bg-[#f3f4f6] text-[#171717]"
                                  : isHovered
                                    ? "bg-[#f9fafb] text-[#171717]"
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
                              <div className="flex items-center gap-1 shrink-0">
                                {active && (
                                  <Check className="w-4 h-4 text-[#2563eb]" />
                                )}
                                {hasEfforts && (
                                  <ChevronRight className="w-3.5 h-3.5 text-[#9ca3af]" />
                                )}
                              </div>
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

                    {/* Reasoning effort secondary submenu */}
                    {submenuModel !== null &&
                      submenuModel.supportedReasoningEfforts.length > 0 && (
                        <div className="absolute bottom-0 left-full pl-1.5 z-50">
                          <div className="w-60 rounded-xl border border-[#e5e7eb] bg-white shadow-lg py-1.5">
                            <div className="px-3 py-1.5 border-b border-[#f3f4f6] text-[11.5px] font-medium text-[#6b7280] flex items-center justify-between gap-2">
                              <span className="truncate">
                                {submenuModel.displayName}
                              </span>
                              <span className="shrink-0 text-[#9ca3af]">
                                思考强度
                              </span>
                            </div>
                            <div className="py-1 max-h-72 overflow-y-auto">
                              {submenuModel.supportedReasoningEfforts.map(
                                (opt) => {
                                  const meta = getEffortMeta(
                                    opt.value,
                                    opt.description
                                  );
                                  const isSelectedEffort =
                                    submenuModel.id === selectedModelId &&
                                    opt.value === selectedEffort;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() => {
                                        if (
                                          submenuModel.id !== selectedModelId
                                        ) {
                                          setSelectedModel(
                                            selectedEngine,
                                            submenuModel.id
                                          );
                                        }
                                        setSelectedEffort(
                                          selectedEngine,
                                          opt.value
                                        );
                                        setOpenMenu(null);
                                      }}
                                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                        isSelectedEffort
                                          ? "bg-[#f3f4f6] text-[#171717]"
                                          : "text-[#374151] hover:bg-[#f9fafb]"
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="text-[13px] font-medium text-[#171717]">
                                            {meta.shortLabel}
                                          </span>
                                          {meta.title.toLowerCase() !==
                                            meta.shortLabel.toLowerCase() && (
                                            <span className="text-[11.5px] text-[#9ca3af]">
                                              {meta.title}
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11.5px] text-[#6b7280] truncate mt-0.5">
                                          {meta.subtitle}
                                        </div>
                                      </div>
                                      {isSelectedEffort && (
                                        <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                                      )}
                                    </button>
                                  );
                                }
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              )}
            </div>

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
                  className="h-7 px-2 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1e40af] text-[12px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>
                    {handoffMode === "focused"
                      ? "续接 · Focused"
                      : "续接 · Full"}
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 text-[#1e40af] transition-transform ${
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

          <div className="flex items-center gap-1 shrink-0">
            {/* Context window circular ring indicator with dark hover tooltip */}
            <ContextUsageIndicator summary={contextSummary} />

            <button
              type="button"
              onClick={() =>
                setOpenMenu((prev) =>
                  prev === "commands" ? null : "commands"
                )
              }
              title="查看或插入对话指令（快捷键 /）"
              aria-label="对话指令"
              className={`h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                openMenu === "commands"
                  ? "bg-[#171717] text-white"
                  : "text-[#6b7280] hover:text-[#171717] hover:bg-[#f3f4f6]"
              }`}
            >
              <Command className="w-3.5 h-3.5" />
            </button>
            {isRunning ? (
              <button
                type="button"
                onClick={() => void interruptActiveTurn()}
                title="停止生成"
                aria-label="停止生成"
                className="h-8 w-8 rounded-full bg-[#171717] hover:bg-[#374151] text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={composerText.trim().length === 0}
                onClick={() => void sendMessage()}
                title="发送（Enter）"
                aria-label="发送"
                className="h-8 w-8 rounded-full bg-[#171717] hover:bg-[#374151] disabled:bg-[#e5e7eb] disabled:text-[#9ca3af] text-white flex items-center justify-center cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.25]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
