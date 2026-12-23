import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Command,
  Infinity as InfinityIcon,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  BUILTIN_CHAT_COMMANDS,
  normalizeCommandName,
} from "../lib/chatCommands";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type {
  AppSettings,
  ChatCommandEngineScope,
  CustomChatCommand,
  EngineKind,
  ModelOption,
} from "../types";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

type OpenDropdown = "codexModel" | "agyModel" | null;

const EFFORT_SHORT_LABELS: Record<string, string> = {
  none: "无",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
  ultra: "Ultra",
  persistent: "持久",
};

function getEffortShortLabel(value: string): string {
  return EFFORT_SHORT_LABELS[value] ?? value;
}

export function SettingsModal({ open: isOpen, onClose }: SettingsModalProps) {
  const {
    appSettings,
    binaries,
    codexConfigDefault,
    antigravityConfigDefault,
    modelsByEngine,
    modelsLoading,
    modelsError,
    apiCommandsByEngine,
    commandsLoading,
    loadCodexModels,
    loadCodexCommands,
    loadAntigravityModels,
    saveAppSettings,
  } = useWorkbenchStore();

  const [draft, setDraft] = useState<AppSettings>(appSettings);
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Custom command editor state
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [cmdFormOpen, setCmdFormOpen] = useState(false);
  const [cmdName, setCmdName] = useState("");
  const [cmdDesc, setCmdDesc] = useState("");
  const [cmdPrompt, setCmdPrompt] = useState("");
  const [cmdEngine, setCmdEngine] = useState<ChatCommandEngineScope>("all");
  const [cmdFormError, setCmdFormError] = useState<string | null>(null);

  const codexDropdownRef = useRef<HTMLDivElement | null>(null);
  const agyDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setDraft(appSettings);
    setOpenDropdown(null);
    setSaving(false);
    setSaveError(null);
    setCmdFormOpen(false);
    setEditingCmdId(null);
    setCmdFormError(null);

    if (
      modelsByEngine.codex.length === 0 &&
      !modelsLoading.codex &&
      binaries?.codexPath !== null
    ) {
      void loadCodexModels();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        openDropdown === "codexModel" &&
        codexDropdownRef.current !== null &&
        !codexDropdownRef.current.contains(target)
      ) {
        setOpenDropdown(null);
      }
      if (
        openDropdown === "agyModel" &&
        agyDropdownRef.current !== null &&
        !agyDropdownRef.current.contains(target)
      ) {
        setOpenDropdown(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (openDropdown !== null) {
          setOpenDropdown(null);
        } else if (!saving) {
          onClose();
        }
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, openDropdown, saving, onClose]);

  const codexModels = modelsByEngine.codex;
  const agyModels = modelsByEngine.antigravity;

  const effectiveCodexModel: ModelOption | undefined = useMemo(() => {
    if (draft.codexDefaultModel !== null) {
      return codexModels.find((m) => m.id === draft.codexDefaultModel);
    }
    if (codexConfigDefault.model !== null) {
      const fromCfg = codexModels.find(
        (m) => m.id === codexConfigDefault.model
      );
      if (fromCfg !== undefined) {
        return fromCfg;
      }
    }
    return codexModels.find((m) => m.isDefault === true) ?? codexModels[0];
  }, [draft.codexDefaultModel, codexModels, codexConfigDefault.model]);

  const effectiveAgyModel: ModelOption | undefined = useMemo(() => {
    if (draft.antigravityDefaultModel !== null) {
      return agyModels.find((m) => m.id === draft.antigravityDefaultModel);
    }
    if (antigravityConfigDefault.model !== null) {
      const fromCfg = agyModels.find(
        (m) => m.id === antigravityConfigDefault.model
      );
      if (fromCfg !== undefined) {
        return fromCfg;
      }
    }
    return agyModels.find((m) => m.isDefault === true) ?? agyModels[0];
  }, [
    draft.antigravityDefaultModel,
    agyModels,
    antigravityConfigDefault.model,
  ]);

  const codexEfforts = effectiveCodexModel?.supportedReasoningEfforts ?? [];
  const agyEfforts = effectiveAgyModel?.supportedReasoningEfforts ?? [];

  const codexModelLabel = useMemo(() => {
    if (draft.codexDefaultModel === null) {
      const hint =
        codexConfigDefault.model ??
        codexModels.find((m) => m.isDefault === true)?.displayName;
      return hint !== undefined && hint !== null
        ? `跟随 Codex 默认 (${hint})`
        : "跟随 Codex 默认";
    }
    const found = codexModels.find((m) => m.id === draft.codexDefaultModel);
    return found?.displayName ?? draft.codexDefaultModel;
  }, [draft.codexDefaultModel, codexModels, codexConfigDefault.model]);

  const agyDefaultDisplayName = useMemo(() => {
    if (antigravityConfigDefault.model !== null) {
      const fromCfg = agyModels.find(
        (m) => m.id === antigravityConfigDefault.model
      );
      if (fromCfg !== undefined) {
        return fromCfg.displayName;
      }
    }
    return (
      agyModels.find((m) => m.isDefault === true)?.displayName ??
      agyModels[0]?.displayName ??
      "Gemini Neon"
    );
  }, [agyModels, antigravityConfigDefault.model]);

  const agyModelLabel = useMemo(() => {
    if (draft.antigravityDefaultModel === null) {
      return `跟随默认 (${agyDefaultDisplayName})`;
    }
    const found = agyModels.find(
      (m) => m.id === draft.antigravityDefaultModel
    );
    return found?.displayName ?? draft.antigravityDefaultModel;
  }, [draft.antigravityDefaultModel, agyModels, agyDefaultDisplayName]);

  const handleSelectCodexModel = (modelId: string | null) => {
    setDraft((prev) => {
      const targetModel =
        modelId !== null
          ? codexModels.find((m) => m.id === modelId)
          : (codexModels.find((m) => m.id === codexConfigDefault.model) ??
            codexModels.find((m) => m.isDefault === true) ??
            codexModels[0]);
      const efforts = targetModel?.supportedReasoningEfforts ?? [];
      const keepEffort =
        prev.codexDefaultEffort !== null &&
        efforts.some((e) => e.value === prev.codexDefaultEffort);
      return {
        ...prev,
        codexDefaultModel: modelId,
        codexDefaultEffort: keepEffort ? prev.codexDefaultEffort : null,
      };
    });
    setOpenDropdown(null);
  };

  const handleSelectAgyModel = (modelId: string | null) => {
    setDraft((prev) => {
      const targetModel =
        modelId !== null
          ? agyModels.find((m) => m.id === modelId)
          : (agyModels.find((m) => m.isDefault === true) ?? agyModels[0]);
      const efforts = targetModel?.supportedReasoningEfforts ?? [];
      const keepEffort =
        prev.antigravityDefaultEffort !== null &&
        efforts.some((e) => e.value === prev.antigravityDefaultEffort);
      return {
        ...prev,
        antigravityDefaultModel: modelId,
        antigravityDefaultEffort: keepEffort
          ? prev.antigravityDefaultEffort
          : null,
      };
    });
    setOpenDropdown(null);
  };

  const openAddCommandForm = () => {
    setEditingCmdId(null);
    setCmdName("");
    setCmdDesc("");
    setCmdPrompt("");
    setCmdEngine("all");
    setCmdFormError(null);
    setCmdFormOpen(true);
  };

  const openEditCommandForm = (cmd: CustomChatCommand) => {
    setEditingCmdId(cmd.id);
    setCmdName(cmd.name);
    setCmdDesc(cmd.description);
    setCmdPrompt(cmd.prompt);
    setCmdEngine(cmd.engine);
    setCmdFormError(null);
    setCmdFormOpen(true);
  };

  const handleConfirmCommandForm = () => {
    const cleanName = normalizeCommandName(cmdName);
    const cleanPrompt = cmdPrompt.trim();
    if (cleanName.length === 0) {
      setCmdFormError("请输入有效的指令名称（例如 translate 或 test）");
      return;
    }
    if (cleanPrompt.length === 0) {
      setCmdFormError("请输入指令对应的提示词内容");
      return;
    }
    const nextItem: CustomChatCommand = {
      id: editingCmdId ?? `custom-${Date.now()}`,
      name: cleanName,
      description: cmdDesc.trim() || `自定义 /${cleanName} 指令`,
      prompt: cleanPrompt,
      engine: cmdEngine,
    };
    setDraft((prev) => {
      const exists = prev.customCommands.some(
        (c) =>
          c.id === nextItem.id ||
          (c.name === nextItem.name && c.engine === nextItem.engine)
      );
      const nextList = exists
        ? prev.customCommands.map((c) =>
            c.id === nextItem.id ||
            (c.name === nextItem.name && c.engine === nextItem.engine)
              ? nextItem
              : c
          )
        : [...prev.customCommands, nextItem];
      return { ...prev, customCommands: nextList };
    });
    setCmdFormOpen(false);
    setEditingCmdId(null);
    setCmdFormError(null);
  };

  const handleDeleteCustomCommand = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      customCommands: prev.customCommands.filter((c) => c.id !== id),
    }));
    if (editingCmdId === id) {
      setCmdFormOpen(false);
      setEditingCmdId(null);
    }
  };

  const handleSave = async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await saveAppSettings(draft);
      onClose();
    } catch (err) {
      setSaveError(
        `保存设置失败：${err instanceof Error ? err.message : String(err)}`
      );
      setSaving(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[600px] max-h-[88vh] flex flex-col rounded-2xl border border-[#e5e7eb] bg-white shadow-xl select-none">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#e5e7eb] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-[19px] font-semibold text-[#171717] tracking-tight">
              设置
            </h2>
            <p className="text-[13px] text-[#6b7280] mt-0.5">
              配置新建会话时的默认引擎、模型与思考强度（项目单独配置优先）
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#171717] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Default Engine */}
          <section className="space-y-2.5">
            <div className="text-[14px] font-semibold text-[#171717]">
              新会话默认引擎
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: "codex" as EngineKind,
                    label: "Codex",
                    desc: "本地 Codex App-Server",
                  },
                  {
                    id: "antigravity" as EngineKind,
                    label: "Antigravity",
                    desc: "Antigravity Hub / ACP",
                  },
                ] as const
              ).map((item) => {
                const active = draft.defaultEngine === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        defaultEngine: item.id,
                      }))
                    }
                    className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? "border-[#171717] bg-[#f8f9fa] text-[#171717]"
                        : "border-[#e5e7eb] bg-white hover:border-[#d1d5db] text-[#374151]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium">{item.label}</div>
                      <div className="text-[12px] text-[#6b7280] truncate mt-0.5">
                        {item.desc}
                      </div>
                    </div>
                    {active && (
                      <Check className="w-4 h-4 text-[#171717] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Codex Defaults */}
          <section className="pt-5 border-t border-[#f3f4f6] space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="text-[14px] font-semibold text-[#171717]">
                Codex 新会话默认
              </div>
              <button
                type="button"
                disabled={modelsLoading.codex || binaries?.codexPath === null}
                onClick={() => void loadCodexModels()}
                className="h-7 px-2.5 rounded-md border border-[#e5e7eb] hover:bg-[#f3f4f6] disabled:opacity-40 text-[12.5px] text-[#4b5563] inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    modelsLoading.codex ? "animate-spin" : ""
                  }`}
                />
                <span>刷新模型</span>
              </button>
            </div>

            {/* Codex Default Model */}
            <div className="space-y-1.5">
              <span className="block text-[13.5px] font-medium text-[#374151]">
                默认模型
              </span>
              <div ref={codexDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenDropdown((prev) =>
                      prev === "codexModel" ? null : "codexModel"
                    )
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-[#d1d5db] hover:border-[#9ca3af] bg-white flex items-center justify-between gap-2 text-[14px] text-[#171717] cursor-pointer transition-colors"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <Sparkles className="w-4 h-4 text-[#6b7280] shrink-0" />
                    <span className="truncate font-medium">
                      {modelsLoading.codex
                        ? "加载 Codex 模型中..."
                        : codexModelLabel}
                    </span>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[#6b7280] shrink-0 transition-transform ${
                      openDropdown === "codexModel" ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {openDropdown === "codexModel" && (
                  <div className="absolute left-0 right-0 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                    <button
                      type="button"
                      onClick={() => handleSelectCodexModel(null)}
                      className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        draft.codexDefaultModel === null
                          ? "bg-[#f3f4f6] text-[#171717]"
                          : "text-[#374151] hover:bg-[#f9fafb]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium">
                          跟随 Codex 默认
                        </div>
                        <div className="text-[12px] text-[#6b7280] truncate">
                          读取 ~/.codex/config.toml 或服务端默认模型
                        </div>
                      </div>
                      {draft.codexDefaultModel === null && (
                        <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                      )}
                    </button>

                    {codexModels.length === 0 ? (
                      <div className="px-3.5 py-2.5 text-[13px] text-[#6b7280]">
                        {modelsError.codex !== null
                          ? `加载失败：${modelsError.codex}`
                          : binaries?.codexPath === null
                            ? "未检测到本机 Codex CLI"
                            : "暂无可用模型，请点击上方「刷新模型」"}
                      </div>
                    ) : (
                      codexModels.map((m) => {
                        const active = draft.codexDefaultModel === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleSelectCodexModel(m.id)}
                            className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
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
                                  <div className="text-[12px] text-[#6b7280] truncate">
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
                    )}
                  </div>
                )}
              </div>
              {modelsError.codex !== null && (
                <p className="text-[12.5px] text-[#b45309] pt-0.5">
                  Codex 模型读取提示：{modelsError.codex}
                </p>
              )}
            </div>

            {/* Codex Default Effort */}
            <div className="space-y-2">
              <span className="block text-[13.5px] font-medium text-[#374151]">
                默认思考强度
              </span>
              {codexEfforts.length === 0 ? (
                <div className="text-[13px] text-[#9ca3af]">
                  当前所选模型未返回思考强度档位
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        codexDefaultEffort: null,
                      }))
                    }
                    className={`h-9 px-3 rounded-lg border text-[13px] font-medium cursor-pointer transition-colors ${
                      draft.codexDefaultEffort === null
                        ? "border-[#171717] bg-[#171717] text-white"
                        : "border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#374151]"
                    }`}
                  >
                    跟随默认
                  </button>
                  {codexEfforts.map((opt) => {
                    const active = draft.codexDefaultEffort === opt.value;
                    const isPersistent = opt.value === "persistent";
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        title={opt.description ?? opt.label}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            codexDefaultEffort: opt.value,
                          }))
                        }
                        className={`h-9 px-3 rounded-lg border text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          active
                            ? isPersistent
                              ? "border-[#7c3aed] bg-[#7c3aed] text-white"
                              : "border-[#171717] bg-[#171717] text-white"
                            : "border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#374151]"
                        }`}
                      >
                        {isPersistent && (
                          <InfinityIcon className="w-3.5 h-3.5" />
                        )}
                        <span>{getEffortShortLabel(opt.value)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Antigravity Defaults */}
          <section className="pt-5 border-t border-[#f3f4f6] space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[14px] font-semibold text-[#171717]">
                Antigravity 新会话默认
              </div>
              <button
                type="button"
                disabled={modelsLoading.antigravity}
                onClick={() => void loadAntigravityModels()}
                className="h-7 px-2.5 rounded-md border border-[#d1d5db] bg-[#f8f9fa] hover:bg-[#f3f4f6] disabled:opacity-50 text-[12px] font-medium text-[#374151] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${
                    modelsLoading.antigravity ? "animate-spin" : ""
                  }`}
                />
                <span>刷新模型</span>
              </button>
            </div>

            {/* Antigravity Default Model */}
            <div className="space-y-1.5">
              <span className="block text-[13.5px] font-medium text-[#374151]">
                默认模型
              </span>
              <div ref={agyDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenDropdown((prev) =>
                      prev === "agyModel" ? null : "agyModel"
                    )
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-[#d1d5db] hover:border-[#9ca3af] bg-white flex items-center justify-between gap-2 text-[14px] text-[#171717] cursor-pointer transition-colors"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <Sparkles className="w-4 h-4 text-[#6b7280] shrink-0" />
                    <span className="truncate font-medium">
                      {agyModelLabel}
                    </span>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[#6b7280] shrink-0 transition-transform ${
                      openDropdown === "agyModel" ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {openDropdown === "agyModel" && (
                  <div className="absolute left-0 right-0 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                    <button
                      type="button"
                      onClick={() => handleSelectAgyModel(null)}
                      className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        draft.antigravityDefaultModel === null
                          ? "bg-[#f3f4f6] text-[#171717]"
                          : "text-[#374151] hover:bg-[#f9fafb]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium">
                          跟随默认 ({agyDefaultDisplayName})
                        </div>
                        <div className="text-[12px] text-[#6b7280]">
                          使用推荐默认模型
                        </div>
                      </div>
                      {draft.antigravityDefaultModel === null && (
                        <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                      )}
                    </button>

                    {agyModels.map((m) => {
                      const active = draft.antigravityDefaultModel === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleSelectAgyModel(m.id)}
                          className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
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
                                <div className="text-[12px] text-[#6b7280] truncate">
                                  {m.description}
                                </div>
                              )}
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
            </div>

            {/* Antigravity Default Effort */}
            <div className="space-y-2">
              <span className="block text-[13.5px] font-medium text-[#374151]">
                默认思考强度
              </span>
              {agyEfforts.length === 0 ? (
                <div className="text-[12.5px] text-[#6b7280]">
                  当前所选模型（如 Orchestrator）无需单独设置思考强度
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        antigravityDefaultEffort: null,
                      }))
                    }
                    className={`h-9 px-3 rounded-lg border text-[13px] font-medium cursor-pointer transition-colors ${
                      draft.antigravityDefaultEffort === null
                        ? "border-[#171717] bg-[#171717] text-white"
                        : "border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#374151]"
                    }`}
                  >
                    跟随默认
                  </button>
                  {agyEfforts.map((opt) => {
                    const active = draft.antigravityDefaultEffort === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        title={opt.description ?? opt.label}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            antigravityDefaultEffort: opt.value,
                          }))
                        }
                        className={`h-9 px-3 rounded-lg border text-[13px] font-medium cursor-pointer transition-colors ${
                          active
                            ? "border-[#171717] bg-[#171717] text-white"
                            : "border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#374151]"
                        }`}
                      >
                        {getEffortShortLabel(opt.value)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Default Handoff Mode */}
          <section className="pt-5 border-t border-[#f3f4f6] space-y-2.5">
            <div className="text-[14px] font-semibold text-[#171717]">
              跨引擎续接默认模式
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: "focused" as const,
                    label: "Focused 精选摘要",
                    desc: "仅携带关键上下文摘要",
                  },
                  {
                    id: "full" as const,
                    label: "Full 附只读快照",
                    desc: "附加完整对话只读快照路径",
                  },
                ] as const
              ).map((item) => {
                const active = draft.defaultHandoffMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        defaultHandoffMode: item.id,
                      }))
                    }
                    className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? "border-[#171717] bg-[#f8f9fa] text-[#171717]"
                        : "border-[#e5e7eb] bg-white hover:border-[#d1d5db] text-[#374151]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium">
                        {item.label}
                      </div>
                      <div className="text-[12px] text-[#6b7280] truncate mt-0.5">
                        {item.desc}
                      </div>
                    </div>
                    {active && (
                      <Check className="w-4 h-4 text-[#171717] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Chat Slash Commands */}
          <section className="pt-5 border-t border-[#f3f4f6] space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[14px] font-semibold text-[#171717] flex items-center gap-1.5">
                  <Command className="w-4 h-4 text-[#4b5563]" />
                  <span>对话指令（/）</span>
                </div>
                <p className="text-[12px] text-[#6b7280] mt-0.5">
                  自动合并引擎接口指令（Codex Skills / Antigravity ACP）、内置默认指令与下方自定义指令
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {binaries?.codexPath !== null && (
                  <button
                    type="button"
                    disabled={commandsLoading.codex}
                    onClick={() => void loadCodexCommands()}
                    className="h-7 px-2.5 rounded-md border border-[#e5e7eb] hover:bg-[#f3f4f6] disabled:opacity-40 text-[12px] text-[#4b5563] inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        commandsLoading.codex ? "animate-spin" : ""
                      }`}
                    />
                    <span>刷新接口</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={openAddCommandForm}
                  className="h-7 px-2.5 rounded-md border border-[#171717] bg-[#171717] hover:bg-[#2f2f2f] text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>添加指令</span>
                </button>
              </div>
            </div>

            {/* Built-in + API summary pills */}
            <div className="rounded-xl border border-[#e5e7eb] bg-[#fafafa] px-3.5 py-2.5 space-y-2">
              <div className="text-[12px] text-[#6b7280] flex items-center justify-between">
                <span>
                  内置默认（{BUILTIN_CHAT_COMMANDS.length}）· 接口发现（Codex{" "}
                  {apiCommandsByEngine.codex.length} / Antigravity{" "}
                  {apiCommandsByEngine.antigravity.length}）
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BUILTIN_CHAT_COMMANDS.map((cmd) => (
                  <span
                    key={cmd.id}
                    title={cmd.description}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#e5e7eb] bg-white font-mono text-[12px] text-[#374151]"
                  >
                    /{cmd.name}
                  </span>
                ))}
                {apiCommandsByEngine.codex.slice(0, 6).map((cmd) => (
                  <span
                    key={cmd.id}
                    title={`Codex Skill：${cmd.description}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#bfdbfe] bg-[#eff6ff] font-mono text-[12px] text-[#1d4ed8]"
                  >
                    /{cmd.name}
                  </span>
                ))}
                {apiCommandsByEngine.codex.length > 6 && (
                  <span className="text-[12px] text-[#6b7280] px-1 py-0.5">
                    +{apiCommandsByEngine.codex.length - 6} 项接口指令
                  </span>
                )}
              </div>
            </div>

            {/* Add / Edit Custom Command Form */}
            {cmdFormOpen && (
              <div className="rounded-xl border border-[#d1d5db] bg-[#f9fafb] p-3.5 space-y-3">
                <div className="text-[13px] font-semibold text-[#171717]">
                  {editingCmdId !== null ? "编辑自定义指令" : "新增自定义指令"}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[12px] font-medium text-[#374151]">
                      指令名（触发词）
                    </label>
                    <div className="flex items-center h-9 rounded-lg border border-[#d1d5db] bg-white px-2.5 focus-within:border-[#171717]">
                      <span className="font-mono text-[13px] text-[#9ca3af] mr-1">
                        /
                      </span>
                      <input
                        type="text"
                        value={cmdName}
                        onChange={(e) => setCmdName(e.target.value)}
                        placeholder="如 translate、commit"
                        className="w-full bg-transparent text-[13px] font-mono text-[#171717] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[12px] font-medium text-[#374151]">
                      适用引擎
                    </label>
                    <select
                      value={cmdEngine}
                      onChange={(e) =>
                        setCmdEngine(e.target.value as ChatCommandEngineScope)
                      }
                      className="w-full h-9 rounded-lg border border-[#d1d5db] bg-white px-2.5 text-[13px] text-[#171717] focus:outline-none focus:border-[#171717]"
                    >
                      <option value="all">全部引擎</option>
                      <option value="codex">仅 Codex</option>
                      <option value="antigravity">仅 Antigravity</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[12px] font-medium text-[#374151]">
                    简介说明
                  </label>
                  <input
                    type="text"
                    value={cmdDesc}
                    onChange={(e) => setCmdDesc(e.target.value)}
                    placeholder="显示在 / 指令列表中的简短说明"
                    className="w-full h-9 rounded-lg border border-[#d1d5db] bg-white px-2.5 text-[13px] text-[#171717] focus:outline-none focus:border-[#171717]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[12px] font-medium text-[#374151]">
                    提示词模板（可用{" "}
                    <code className="font-mono text-[11.5px] bg-[#e5e7eb] px-1 rounded">
                      {"{{input}}"}
                    </code>{" "}
                    表示指令后的输入内容）
                  </label>
                  <textarea
                    rows={3}
                    value={cmdPrompt}
                    onChange={(e) => setCmdPrompt(e.target.value)}
                    placeholder="例如：请将以下内容翻译为自然流畅的技术中文：\n\n{{input}}"
                    className="w-full rounded-lg border border-[#d1d5db] bg-white p-2.5 text-[13px] text-[#171717] focus:outline-none focus:border-[#171717] resize-y"
                  />
                </div>

                {cmdFormError !== null && (
                  <div className="text-[12px] text-[#dc2626]">{cmdFormError}</div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCmdFormOpen(false);
                      setEditingCmdId(null);
                      setCmdFormError(null);
                    }}
                    className="h-8 px-3 rounded-lg border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[12.5px] text-[#374151] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmCommandForm}
                    className="h-8 px-3.5 rounded-lg bg-[#171717] hover:bg-[#2f2f2f] text-white text-[12.5px] font-medium cursor-pointer"
                  >
                    {editingCmdId !== null ? "更新到列表" : "添加到列表"}
                  </button>
                </div>
              </div>
            )}

            {/* Custom Commands List */}
            {draft.customCommands.length === 0 ? (
              <div className="text-[12.5px] text-[#9ca3af] py-1">
                尚未添加自定义指令，点击右上角「添加指令」即可创建专属 / 快捷指令。
              </div>
            ) : (
              <div className="space-y-2">
                {draft.customCommands.map((cmd) => (
                  <div
                    key={cmd.id}
                    className="rounded-xl border border-[#e5e7eb] bg-white px-3.5 py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[13px] font-semibold text-[#171717]">
                          /{cmd.name}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#f3f4f6] text-[#4b5563]">
                          {cmd.engine === "all"
                            ? "全部引擎"
                            : cmd.engine === "codex"
                              ? "Codex"
                              : "Antigravity"}
                        </span>
                      </div>
                      <div className="text-[12.5px] text-[#4b5563] truncate mt-0.5">
                        {cmd.description}
                      </div>
                      <div className="text-[11.5px] text-[#9ca3af] truncate mt-0.5 font-mono">
                        {cmd.prompt}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditCommandForm(cmd)}
                        title="编辑指令"
                        className="p-1.5 rounded-md text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#171717] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomCommand(cmd.id)}
                        title="删除指令"
                        className="p-1.5 rounded-md text-[#6b7280] hover:bg-[#fef2f2] hover:text-[#dc2626] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {saveError !== null && (
            <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] rounded-lg px-3.5 py-2.5">
              {saveError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#e5e7eb] flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-10 px-5 rounded-full border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] disabled:opacity-40 text-[14px] font-medium text-[#374151] cursor-pointer transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-10 px-6 rounded-full bg-[#171717] hover:bg-[#2f2f2f] disabled:opacity-40 text-white text-[14px] font-medium cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {saving ? "保存中..." : "保存设置"}
          </button>
        </div>
      </div>
    </div>
  );
}
