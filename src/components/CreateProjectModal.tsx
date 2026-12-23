import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Check,
  ChevronDown,
  Folder,
  FolderPlus,
  Sparkles,
  X,
} from "lucide-react";
import { ipc } from "../lib/ipc";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type { EngineKind } from "../types";

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
}

interface ModelSelectionValue {
  engine: EngineKind | null;
  modelId: string | null;
}

function getFolderBaseName(folderPath: string): string {
  const cleaned = folderPath.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] ?? cleaned;
}

export function CreateProjectModal({
  open: isOpen,
  onClose,
}: CreateProjectModalProps) {
  const {
    binaries,
    selectedEngine,
    modelsByEngine,
    modelsLoading,
    selectedModelByEngine,
    loadCodexModels,
    createProject,
  } = useWorkbenchStore();

  const [name, setName] = useState("");
  const [folders, setFolders] = useState<string[]>([]);
  const [modelSelection, setModelSelection] = useState<ModelSelectionValue>({
    engine: null,
    modelId: null,
  });
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const modelDropdownRef = useRef<HTMLDivElement | null>(null);
  const nameTouchedRef = useRef(false);

  // Reset form state whenever modal opens
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setName("");
    setFolders([]);
    nameTouchedRef.current = false;
    setModelMenuOpen(false);
    setIsDragOver(false);
    setDropNotice(null);
    setSubmitError(null);
    setSubmitting(false);

    const initialModel = selectedModelByEngine[selectedEngine];
    setModelSelection(
      initialModel.length > 0
        ? { engine: selectedEngine, modelId: initialModel }
        : { engine: null, modelId: null }
    );

    if (
      modelsByEngine.codex.length === 0 &&
      !modelsLoading.codex &&
      binaries?.codexPath !== null
    ) {
      void loadCodexModels();
    }

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Close model dropdown on outside click & handle Escape key
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleMouseDown = (e: MouseEvent) => {
      if (
        modelDropdownRef.current !== null &&
        !modelDropdownRef.current.contains(e.target as Node)
      ) {
        setModelMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (modelMenuOpen) {
          setModelMenuOpen(false);
        } else if (!submitting) {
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
  }, [isOpen, modelMenuOpen, submitting, onClose]);

  const appendFolders = (incoming: string[]) => {
    if (incoming.length === 0) {
      return;
    }
    setFolders((prev) => {
      const next = [...prev];
      for (const p of incoming) {
        if (!next.includes(p)) {
          next.push(p);
        }
      }
      return next;
    });
    if (!nameTouchedRef.current) {
      setName((prevName) =>
        prevName.trim().length === 0
          ? getFolderBaseName(incoming[0] ?? "")
          : prevName
      );
    }
  };

  // Subscribe to Tauri v2 native drag-and-drop events while modal is open
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;

    try {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (cancelled) {
            return;
          }
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDragOver(true);
          } else if (payload.type === "leave") {
            setIsDragOver(false);
          } else if (payload.type === "drop") {
            setIsDragOver(false);
            const droppedPaths = payload.paths;
            if (droppedPaths.length === 0) {
              return;
            }
            void ipc
              .validateDirectories(droppedPaths)
              .then((validDirs) => {
                if (cancelled) {
                  return;
                }
                if (validDirs.length === 0) {
                  setDropNotice("仅支持拖拽文件夹，请拖入本地目录。");
                  return;
                }
                if (validDirs.length < droppedPaths.length) {
                  setDropNotice("已添加拖入的文件夹，非文件夹项已自动忽略。");
                } else {
                  setDropNotice(null);
                }
                appendFolders(validDirs);
              })
              .catch(() => {
                if (!cancelled) {
                  setDropNotice("读取拖入目录失败，请改用「添加」按钮选择。");
                }
              });
          }
        })
        .then((fn) => {
          if (cancelled) {
            fn();
          } else {
            unlistenFn = fn;
          }
        })
        .catch(() => {
          // Ignore when running outside Tauri webview
        });
    } catch {
      // Ignore when running outside Tauri webview
    }

    return () => {
      cancelled = true;
      if (unlistenFn !== null) {
        unlistenFn();
      }
    };
  }, [isOpen]);

  const handlePickFolders = async () => {
    setDropNotice(null);
    try {
      const selected = await open({
        directory: true,
        multiple: true,
        title: "选择项目源文件夹",
      });
      if (selected === null) {
        return;
      }
      const picked = Array.isArray(selected) ? selected : [selected];
      const valid = picked.filter((p) => p.length > 0);
      if (valid.length > 0) {
        appendFolders(valid);
      }
    } catch (err) {
      setSubmitError(
        `选择文件夹失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleRemoveFolder = (target: string) => {
    setFolders((prev) => prev.filter((p) => p !== target));
  };

  const selectedModelLabel = useMemo(() => {
    if (modelSelection.engine === null || modelSelection.modelId === null) {
      return "跟随全局默认";
    }
    const list = modelsByEngine[modelSelection.engine];
    const found = list.find((m) => m.id === modelSelection.modelId);
    const engineName =
      modelSelection.engine === "codex" ? "Codex" : "Antigravity";
    return `${engineName} · ${found?.displayName ?? modelSelection.modelId}`;
  }, [modelSelection, modelsByEngine]);

  const canSubmit =
    !submitting && (name.trim().length > 0 || folders.length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const finalName =
        name.trim().length > 0
          ? name.trim()
          : getFolderBaseName(folders[0] ?? "未命名项目");
      await createProject({
        name: finalName,
        folders,
        defaultEngine: modelSelection.engine,
        defaultModel: modelSelection.modelId,
      });
      onClose();
    } catch (err) {
      setSubmitError(
        `创建项目失败：${err instanceof Error ? err.message : String(err)}`
      );
      setSubmitting(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[540px] rounded-2xl border border-[#e5e7eb] bg-white shadow-xl p-6 space-y-5 select-none">
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 className="text-[19px] font-semibold text-[#171717] tracking-tight">
            创建项目
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#171717] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Project Name */}
        <div className="space-y-2">
          <label
            htmlFor="create-project-name"
            className="block text-[14px] font-medium text-[#171717]"
          >
            项目名称
          </label>
          <div className="flex items-center rounded-xl border border-[#d1d5db] focus-within:border-[#3b82f6] focus-within:ring-2 focus-within:ring-[#3b82f6]/15 bg-white overflow-hidden transition-all">
            <div className="w-11 h-11 flex items-center justify-center border-r border-[#e5e7eb] text-[#4b5563] shrink-0">
              <Folder className="w-[18px] h-[18px]" />
            </div>
            <input
              id="create-project-name"
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => {
                nameTouchedRef.current = true;
                setName(e.target.value);
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  canSubmit
                ) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="输入项目名称"
              className="flex-1 h-11 px-3.5 text-[15px] text-[#171717] placeholder:text-[#9ca3af] bg-transparent focus:outline-none select-text"
            />
          </div>
        </div>

        {/* Source Folders */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-[#171717]">
              源文件夹
            </span>
            {folders.length > 0 && (
              <span className="text-[12.5px] text-[#6b7280]">
                已添加 {folders.length} 个文件夹
              </span>
            )}
          </div>

          <div
            className={`rounded-xl border transition-colors ${
              isDragOver
                ? "border-dashed border-[#3b82f6] bg-[#eff6ff]/70"
                : "border-[#e5e7eb] bg-white"
            }`}
          >
            {folders.length === 0 ? (
              <div className="min-h-[132px] px-4 py-6 flex flex-col items-center justify-center gap-3 text-center">
                <div className="text-[14px] text-[#6b7280]">
                  {isDragOver ? (
                    <span className="font-medium text-[#2563eb]">
                      松开鼠标以添加文件夹
                    </span>
                  ) : (
                    <>
                      在
                      <span className="font-semibold text-[#171717] mx-0.5">
                        此电脑
                      </span>
                      上添加或拖拽文件夹
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickFolders()}
                  className="h-9 px-4 rounded-full bg-[#f3f4f6] hover:bg-[#e5e7eb] text-[14px] font-medium text-[#171717] flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <FolderPlus className="w-4 h-4 text-[#374151]" />
                  <span>添加</span>
                </button>
              </div>
            ) : (
              <div>
                <div className="max-h-[168px] overflow-y-auto divide-y divide-[#f3f4f6]">
                  {folders.map((folderPath) => (
                    <div
                      key={folderPath}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#f9fafb]"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-2.5">
                        <Folder className="w-4 h-4 text-[#6b7280] shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-medium text-[#171717] truncate">
                            {getFolderBaseName(folderPath)}
                          </div>
                          <div
                            title={folderPath}
                            className="text-[12px] text-[#6b7280] font-mono truncate"
                          >
                            {folderPath}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFolder(folderPath)}
                        title="移除文件夹"
                        className="p-1 rounded-md text-[#9ca3af] hover:bg-[#fee2e2] hover:text-[#dc2626] cursor-pointer transition-colors shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="px-3.5 py-2.5 border-t border-[#f3f4f6] bg-[#fafafa] rounded-b-xl flex items-center justify-between gap-2">
                  <span className="text-[12.5px] text-[#6b7280]">
                    {isDragOver
                      ? "松开鼠标以追加文件夹"
                      : "支持继续拖拽一个或多个文件夹"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePickFolders()}
                    className="h-8 px-3.5 rounded-full bg-[#eef0f2] hover:bg-[#e5e7eb] text-[13px] font-medium text-[#171717] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-[#374151]" />
                    <span>添加</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {dropNotice !== null && (
            <p className="text-[12.5px] text-[#b45309] pt-0.5">{dropNotice}</p>
          )}
        </div>

        {/* Default Model Selector */}
        <div className="space-y-2">
          <span className="block text-[14px] font-medium text-[#171717]">
            默认模型
          </span>
          <div ref={modelDropdownRef} className="relative">
            <button
              type="button"
              onClick={() => setModelMenuOpen((prev) => !prev)}
              className="w-full h-11 px-3.5 rounded-xl border border-[#d1d5db] hover:border-[#9ca3af] bg-white flex items-center justify-between gap-2 text-[14px] text-[#171717] cursor-pointer transition-colors"
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-[#6b7280] shrink-0" />
                <span className="truncate font-medium">
                  {selectedModelLabel}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#6b7280] shrink-0 transition-transform ${
                  modelMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {modelMenuOpen && (
              <div className="absolute left-0 right-0 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-[#e5e7eb] bg-white shadow-lg py-1.5 z-50">
                {/* Global Default Option */}
                <button
                  type="button"
                  onClick={() => {
                    setModelSelection({ engine: null, modelId: null });
                    setModelMenuOpen(false);
                  }}
                  className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    modelSelection.engine === null
                      ? "bg-[#f3f4f6] text-[#171717]"
                      : "text-[#374151] hover:bg-[#f9fafb]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium">跟随全局默认</div>
                    <div className="text-[12px] text-[#6b7280]">
                      新建对话时保持当前选择的引擎与模型
                    </div>
                  </div>
                  {modelSelection.engine === null && (
                    <Check className="w-4 h-4 text-[#2563eb] shrink-0" />
                  )}
                </button>

                {/* Codex Group */}
                <div className="px-3.5 pt-2.5 pb-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#9ca3af]">
                  Codex
                </div>
                {modelsLoading.codex ? (
                  <div className="px-3.5 py-2 text-[13px] text-[#9ca3af]">
                    加载 Codex 模型中...
                  </div>
                ) : modelsByEngine.codex.length === 0 ? (
                  <div className="px-3.5 py-2 text-[13px] text-[#9ca3af]">
                    未检测到可用 Codex 模型
                  </div>
                ) : (
                  modelsByEngine.codex.map((m) => {
                    const active =
                      modelSelection.engine === "codex" &&
                      modelSelection.modelId === m.id;
                    return (
                      <button
                        key={`codex:${m.id}`}
                        type="button"
                        onClick={() => {
                          setModelSelection({
                            engine: "codex",
                            modelId: m.id,
                          });
                          setModelMenuOpen(false);
                        }}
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

                {/* Antigravity Group */}
                <div className="px-3.5 pt-2.5 pb-1 text-[11.5px] font-semibold uppercase tracking-wide text-[#9ca3af]">
                  Antigravity
                </div>
                {modelsByEngine.antigravity.map((m) => {
                  const active =
                    modelSelection.engine === "antigravity" &&
                    modelSelection.modelId === m.id;
                  return (
                    <button
                      key={`antigravity:${m.id}`}
                      type="button"
                      onClick={() => {
                        setModelSelection({
                          engine: "antigravity",
                          modelId: m.id,
                        });
                        setModelMenuOpen(false);
                      }}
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

        {submitError !== null && (
          <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] rounded-lg px-3 py-2">
            {submitError}
          </div>
        )}

        {/* Footer */}
        <div className="pt-1 flex items-center justify-end">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            className="h-10 px-6 rounded-full bg-[#171717] hover:bg-[#2f2f2f] disabled:opacity-40 text-white text-[14px] font-medium cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            {submitting ? "创建中..." : "创建项目"}
          </button>
        </div>
      </div>
    </div>
  );
}
