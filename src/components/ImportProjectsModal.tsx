import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Folder,
  FolderDown,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { ipc } from "../lib/ipc";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type { EngineKind, NativeProjectCandidate, Project } from "../types";

interface ImportProjectsModalProps {
  open: boolean;
  onClose: () => void;
}

type SourceFilter = "all" | EngineKind;

function normalizePathKey(p: string): string {
  const trimmed = p.trim();
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;
}

function foldersSignature(folders: string[]): string {
  return [...new Set(folders.map(normalizePathKey).filter((s) => s.length > 0))]
    .sort()
    .join("|");
}

function isCandidateImported(
  candidate: NativeProjectCandidate,
  existingProjects: Project[]
): boolean {
  const candSig = foldersSignature(candidate.folders);
  const candName = candidate.name.trim().toLowerCase();
  for (const proj of existingProjects) {
    const projSig = foldersSignature(proj.folders);
    if (candSig.length > 0 && projSig === candSig) {
      return true;
    }
    if (
      candSig.length === 0 &&
      projSig.length === 0 &&
      proj.name.trim().toLowerCase() === candName
    ) {
      return true;
    }
  }
  return false;
}

function candidateKey(c: NativeProjectCandidate): string {
  return `${c.source}:${c.nativeId}`;
}

function formatRelativeTime(tsSec: number): string {
  if (tsSec <= 0) {
    return "";
  }
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec);
  if (diff < 60) {
    return "刚刚";
  }
  if (diff < 3600) {
    return `${Math.floor(diff / 60)} 分钟前`;
  }
  if (diff < 86400) {
    return `${Math.floor(diff / 3600)} 小时前`;
  }
  return `${Math.floor(diff / 86400)} 天前`;
}

export function ImportProjectsModal({
  open: isOpen,
  onClose,
}: ImportProjectsModalProps) {
  const { projects, importProjects } = useWorkbenchStore();

  const [candidates, setCandidates] = useState<NativeProjectCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const scan = useCallback(async () => {
    setLoading(true);
    setScanError(null);
    try {
      const list = await ipc.vaultScanProjects();
      setCandidates(list);
    } catch (err) {
      setScanError(
        `扫描本机项目失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setSourceFilter("all");
    setQuery("");
    setSelectedKeys(new Set());
    setSubmitError(null);
    setSubmitting(false);
    void scan();
  }, [isOpen, scan]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, submitting, onClose]);

  const importedKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const c of candidates) {
      if (isCandidateImported(c, projects)) {
        set.add(candidateKey(c));
      }
    }
    return set;
  }, [candidates, projects]);

  const counts = useMemo(() => {
    let codex = 0;
    let antigravity = 0;
    for (const c of candidates) {
      if (c.source === "codex") {
        codex += 1;
      } else {
        antigravity += 1;
      }
    }
    return { all: candidates.length, codex, antigravity };
  }, [candidates]);

  const visibleCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter((c) => {
      if (sourceFilter !== "all" && c.source !== sourceFilter) {
        return false;
      }
      if (q.length === 0) {
        return true;
      }
      if (c.name.toLowerCase().includes(q)) {
        return true;
      }
      return c.folders.some((f) => f.toLowerCase().includes(q));
    });
  }, [candidates, sourceFilter, query]);

  const selectableVisible = useMemo(
    () =>
      visibleCandidates.filter((c) => !importedKeySet.has(candidateKey(c))),
    [visibleCandidates, importedKeySet]
  );

  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((c) => selectedKeys.has(candidateKey(c)));

  const toggleCandidate = (c: NativeProjectCandidate) => {
    const key = candidateKey(c);
    if (importedKeySet.has(key)) {
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of selectableVisible) {
          next.delete(candidateKey(c));
        }
      } else {
        for (const c of selectableVisible) {
          next.add(candidateKey(c));
        }
      }
      return next;
    });
  };

  const handleImport = async () => {
    if (submitting || selectedKeys.size === 0) {
      return;
    }
    const chosen = candidates.filter(
      (c) =>
        selectedKeys.has(candidateKey(c)) &&
        !importedKeySet.has(candidateKey(c))
    );
    if (chosen.length === 0) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      await importProjects(
        chosen.map((c) => ({
          name: c.name,
          folders: c.folders,
          defaultEngine: null,
          defaultModel: null,
        }))
      );
      onClose();
    } catch (err) {
      setSubmitError(
        `导入项目失败：${err instanceof Error ? err.message : String(err)}`
      );
      setSubmitting(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  const filterTabs: { id: SourceFilter; label: string; count: number }[] = [
    { id: "all", label: "全部", count: counts.all },
    { id: "codex", label: "Codex", count: counts.codex },
    { id: "antigravity", label: "Antigravity", count: counts.antigravity },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[600px] rounded-2xl border border-[#e5e7eb] bg-white shadow-xl p-6 space-y-4 select-none">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[19px] font-semibold text-[#171717] tracking-tight">
              导入项目
            </h2>
            <p className="text-[13px] text-[#6b7280]">
              从本机 Codex / Antigravity 导入已有项目与源文件夹
            </p>
          </div>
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

        {/* Source Filter + Refresh */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f3f4f6]">
            {filterTabs.map((tab) => {
              const active = sourceFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? "bg-white text-[#171717] shadow-xs"
                      : "text-[#6b7280] hover:text-[#171717]"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="text-[11.5px] font-mono text-[#9ca3af]">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void scan()}
            title="重新扫描本机项目"
            className="h-8 px-2.5 rounded-lg border border-[#e5e7eb] bg-white hover:bg-[#f9fafb] text-[12.5px] text-[#4b5563] hover:text-[#171717] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
            <span>刷新</span>
          </button>
        </div>

        {/* Search + Select All */}
        <div className="flex items-center gap-2.5">
          <div className="flex-1 flex items-center gap-2 h-9 px-3 rounded-xl border border-[#d1d5db] focus-within:border-[#3b82f6] focus-within:ring-2 focus-within:ring-[#3b82f6]/15 bg-white transition-all">
            <Search className="w-4 h-4 text-[#9ca3af] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目名称或路径..."
              className="flex-1 text-[13.5px] text-[#171717] placeholder:text-[#9ca3af] bg-transparent focus:outline-none select-text"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="text-[#9ca3af] hover:text-[#4b5563] cursor-pointer"
                aria-label="清空搜索"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={selectableVisible.length === 0}
            onClick={handleToggleSelectAllVisible}
            className="h-9 px-3 rounded-xl border border-[#e5e7eb] bg-white hover:bg-[#f9fafb] disabled:opacity-40 text-[13px] font-medium text-[#374151] cursor-pointer disabled:cursor-not-allowed transition-colors shrink-0"
          >
            {allVisibleSelected ? "取消全选" : "全选未导入"}
          </button>
        </div>

        {scanError !== null && (
          <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] rounded-lg px-3 py-2">
            {scanError}
          </div>
        )}

        {/* Candidate List */}
        <div className="rounded-xl border border-[#e5e7eb] bg-white overflow-hidden">
          {loading ? (
            <div className="py-12 text-center text-[13.5px] text-[#6b7280]">
              正在扫描本机 Codex 与 Antigravity 项目...
            </div>
          ) : visibleCandidates.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-1.5">
              <div className="flex justify-center text-[#9ca3af]">
                <FolderDown className="w-6 h-6" />
              </div>
              <div className="text-[14px] font-medium text-[#374151]">
                {candidates.length === 0
                  ? "未检测到可导入的本地项目"
                  : "没有匹配的项目"}
              </div>
              <p className="text-[12.5px] text-[#9ca3af]">
                {candidates.length === 0
                  ? "支持自动读取本机 ~/.codex 与 ~/.gemini/antigravity 中的项目记录"
                  : "尝试切换来源筛选或更换搜索关键词"}
              </p>
            </div>
          ) : (
            <div className="max-h-[340px] overflow-y-auto divide-y divide-[#f3f4f6]">
              {visibleCandidates.map((c) => {
                const key = candidateKey(c);
                const alreadyImported = importedKeySet.has(key);
                const checked = alreadyImported || selectedKeys.has(key);
                const folderSummary =
                  c.folders.length > 0
                    ? c.folders.join(" · ")
                    : "未关联本地文件夹";

                return (
                  <div
                    key={key}
                    role="checkbox"
                    aria-checked={checked}
                    aria-disabled={alreadyImported}
                    tabIndex={alreadyImported ? -1 : 0}
                    onClick={() => toggleCandidate(c)}
                    onKeyDown={(e) => {
                      if (e.key === " " || e.key === "Enter") {
                        e.preventDefault();
                        toggleCandidate(c);
                      }
                    }}
                    className={`px-3.5 py-3 flex items-start gap-3 transition-colors ${
                      alreadyImported
                        ? "bg-[#fafafa] cursor-default"
                        : checked
                          ? "bg-[#f8fafc] hover:bg-[#f1f5f9] cursor-pointer"
                          : "hover:bg-[#f9fafb] cursor-pointer"
                    }`}
                  >
                    <div
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        alreadyImported
                          ? "bg-[#e5e7eb] border-[#d1d5db] text-[#9ca3af]"
                          : checked
                            ? "bg-[#171717] border-[#171717] text-white"
                            : "bg-white border-[#d1d5db]"
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <Folder
                          className={`w-4 h-4 shrink-0 ${
                            alreadyImported
                              ? "text-[#9ca3af]"
                              : "text-[#6b7280]"
                          }`}
                        />
                        <span
                          className={`text-[14px] font-medium truncate ${
                            alreadyImported
                              ? "text-[#9ca3af]"
                              : "text-[#171717]"
                          }`}
                        >
                          {c.name}
                        </span>
                        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#f3f4f6] text-[#4b5563] shrink-0">
                          {c.source === "codex" ? "Codex" : "Antigravity"}
                        </span>
                        {c.folders.length > 1 && (
                          <span className="text-[11px] text-[#6b7280] shrink-0">
                            {c.folders.length} 个目录
                          </span>
                        )}
                        {alreadyImported && (
                          <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#ecfdf5] text-[#059669] shrink-0">
                            已导入
                          </span>
                        )}
                      </div>

                      <div
                        title={c.folders.join("\n")}
                        className={`text-[12px] font-mono truncate ${
                          alreadyImported ? "text-[#9ca3af]" : "text-[#6b7280]"
                        }`}
                      >
                        {folderSummary}
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-0.5">
                      {c.updatedAt > 0 && (
                        <div className="text-[11.5px] text-[#9ca3af]">
                          {formatRelativeTime(c.updatedAt)}
                        </div>
                      )}
                      {c.conversationCount > 0 && (
                        <div className="text-[11.5px] text-[#9ca3af]">
                          {c.conversationCount} 条对话
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {submitError !== null && (
          <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] rounded-lg px-3 py-2">
            {submitError}
          </div>
        )}

        {/* Footer */}
        <div className="pt-3 border-t border-[#e5e7eb] flex items-center justify-between gap-3">
          <span className="text-[13px] text-[#6b7280]">
            {selectedKeys.size > 0
              ? `已选 ${selectedKeys.size} 个项目`
              : "点击列表项勾选要导入的项目"}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-9 px-4 rounded-full border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[13.5px] font-medium text-[#374151] disabled:opacity-40 cursor-pointer transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting || selectedKeys.size === 0}
              onClick={() => void handleImport()}
              className="h-9 px-5 rounded-full bg-[#171717] hover:bg-[#2f2f2f] disabled:opacity-40 text-white text-[13.5px] font-medium cursor-pointer disabled:cursor-not-allowed transition-colors"
            >
              {submitting
                ? "导入中..."
                : selectedKeys.size > 0
                  ? `导入 ${selectedKeys.size} 个项目`
                  : "导入项目"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
