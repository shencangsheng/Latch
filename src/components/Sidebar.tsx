import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
} from "lucide-react";
import { useWorkbenchStore } from "../state/useWorkbenchStore";
import type { EngineKind, ThreadRecord, VaultSession } from "../types";
import { CreateProjectModal } from "./CreateProjectModal";
import { SettingsModal } from "./SettingsModal";
import {
  GROUP_BY_LABELS,
  SidebarViewMenu,
  loadSidebarViewOptions,
  saveSidebarViewOptions,
  type SidebarSortBy,
  type SidebarViewOptions,
} from "./SidebarViewMenu";

type ConversationEntry =
  | { kind: "thread"; thread: ThreadRecord }
  | { kind: "vault"; session: VaultSession };

function formatPct(val: number | null): string {
  if (val === null) {
    return "—";
  }
  return `${Math.round(val)}%`;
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
    return `${Math.floor(diff / 60)}m`;
  }
  if (diff < 86400) {
    return `${Math.floor(diff / 3600)}h`;
  }
  return `${Math.floor(diff / 86400)}d`;
}

function getEntryTitle(entry: ConversationEntry): string {
  return entry.kind === "thread" ? entry.thread.title : entry.session.title;
}

function getEntryUpdatedAt(entry: ConversationEntry): number {
  return entry.kind === "thread"
    ? entry.thread.updatedAt
    : entry.session.updatedAt;
}

function sortEntries(
  entries: ConversationEntry[],
  sortBy: SidebarSortBy
): ConversationEntry[] {
  return [...entries].sort((a, b) => {
    if (sortBy === "title") {
      return getEntryTitle(a).localeCompare(getEntryTitle(b), "zh-CN");
    }
    return getEntryUpdatedAt(b) - getEntryUpdatedAt(a);
  });
}

function sortThreads(
  list: ThreadRecord[],
  sortBy: SidebarSortBy
): ThreadRecord[] {
  return [...list].sort((a, b) => {
    if (sortBy === "title") {
      return a.title.localeCompare(b.title, "zh-CN");
    }
    return b.updatedAt - a.updatedAt;
  });
}

const APP_GROUP_META: { engine: EngineKind; label: string }[] = [
  { engine: "codex", label: "Codex" },
  { engine: "antigravity", label: "Antigravity" },
];

export function Sidebar() {
  const {
    projects,
    threads,
    vaultSessions,
    quotas,
    binaries,
    activeThreadId,
    activeVaultSession,
    selectThread,
    openVaultSession,
    createNewThread,
    deleteThread,
    refreshQuotas,
    refreshVault,
  } = useWorkbenchStore();

  const [viewOptions, setViewOptions] = useState<SidebarViewOptions>(() =>
    loadSidebarViewOptions()
  );
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const handleViewOptionsChange = (next: SidebarViewOptions) => {
    setViewOptions(next);
    saveSidebarViewOptions(next);
  };

  const toggleGroup = (groupKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupKey]: prev[groupKey] !== true,
    }));
  };

  const projectNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) {
      map[p.id] = p.name;
    }
    return map;
  }, [projects]);

  const filteredThreads = useMemo(
    () =>
      threads.filter(
        (t) =>
          viewOptions.engineFilter === "all" ||
          t.activeEngine === viewOptions.engineFilter
      ),
    [threads, viewOptions.engineFilter]
  );

  const filteredVaults = useMemo(
    () =>
      viewOptions.showVaultSessions
        ? vaultSessions.filter(
            (s) =>
              viewOptions.engineFilter === "all" ||
              s.engine === viewOptions.engineFilter
          )
        : [],
    [vaultSessions, viewOptions.engineFilter, viewOptions.showVaultSessions]
  );

  const allEntries = useMemo<ConversationEntry[]>(() => {
    const combined: ConversationEntry[] = [
      ...filteredThreads.map((thread) => ({ kind: "thread" as const, thread })),
      ...filteredVaults.map((session) => ({ kind: "vault" as const, session })),
    ];
    return sortEntries(combined, viewOptions.sortBy);
  }, [filteredThreads, filteredVaults, viewOptions.sortBy]);

  const standaloneEntries = useMemo<ConversationEntry[]>(() => {
    const combined: ConversationEntry[] = [
      ...filteredThreads
        .filter((t) => t.projectId === null)
        .map((thread) => ({ kind: "thread" as const, thread })),
      ...filteredVaults.map((session) => ({ kind: "vault" as const, session })),
    ];
    return sortEntries(combined, viewOptions.sortBy);
  }, [filteredThreads, filteredVaults, viewOptions.sortBy]);

  const renderThreadRow = (t: ThreadRecord, showProjectHint = false) => {
    const active = activeThreadId === t.id;
    const projName =
      showProjectHint && t.projectId !== null
        ? projectNameMap[t.projectId]
        : undefined;
    return (
      <div
        key={t.id}
        onClick={() => selectThread(t.id)}
        title={
          projName !== undefined
            ? `${t.title} · ${projName}`
            : `${t.title} (${t.activeEngine === "codex" ? "Codex" : "Antigravity"})`
        }
        className={`group px-2.5 py-2 rounded-md text-[13.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
          active
            ? "bg-white border border-[#d1d5db] text-[#171717] font-medium"
            : "border border-transparent text-[#374151] hover:bg-[#eef0f2]"
        }`}
      >
        <div className="min-w-0 flex-1 flex items-center gap-1.5">
          <span className="truncate">{t.title}</span>
          {projName !== undefined && (
            <span className="text-[11.5px] text-[#9ca3af] shrink-0 truncate max-w-[76px]">
              {projName}
            </span>
          )}
        </div>
        <span className="text-xs text-[#9ca3af] shrink-0 group-hover:hidden">
          {formatRelativeTime(t.updatedAt)}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDeleteId(t.id);
          }}
          title="删除对话"
          className="hidden group-hover:block p-1 rounded text-[#9ca3af] hover:text-[#dc2626] cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const renderVaultRow = (sess: VaultSession) => {
    const isSelected =
      activeVaultSession !== null &&
      activeVaultSession.nativeId === sess.nativeId;
    return (
      <button
        key={`${sess.engine}-${sess.nativeId}`}
        type="button"
        onClick={() => void openVaultSession(sess)}
        title={`${sess.title} (${sess.engine === "codex" ? "Codex 原生" : "Antigravity 原生"})`}
        className={`w-full text-left px-2.5 py-2 rounded-md text-[13.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
          isSelected
            ? "bg-white border border-[#d1d5db] text-[#171717] font-medium"
            : "border border-transparent text-[#374151] hover:bg-[#eef0f2]"
        }`}
      >
        <span className="truncate flex-1">{sess.title}</span>
        <span className="text-xs text-[#9ca3af] shrink-0 font-mono">
          {formatRelativeTime(sess.updatedAt)}
        </span>
      </button>
    );
  };

  const renderEntryRow = (entry: ConversationEntry, showProjectHint = false) =>
    entry.kind === "thread"
      ? renderThreadRow(entry.thread, showProjectHint)
      : renderVaultRow(entry.session);

  return (
    <aside className="w-80 shrink-0 h-full bg-[#f8f9fa] border-r border-[#e5e7eb] flex flex-col select-none">
      {/* Top Brand + Primary New Conversation Action */}
      <div className="px-4 pt-3.5 pb-3 border-b border-[#e5e7eb] space-y-3">
        <div className="px-0.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <svg
              className="w-5 h-5 text-[#171717] shrink-0"
              viewBox="0 0 24 24"
              fill="none"
            >
              <path
                d="M4.5 3.5H6.5A1 1 0 0 1 7.5 4.5V16.9H11.7V13.9A1 1 0 0 1 12.7 12.9H14.5A1 1 0 0 1 15.5 13.9V19.5A1 1 0 0 1 14.5 20.5H4.5A1 1 0 0 1 3.5 19.5V4.5A1 1 0 0 1 4.5 3.5Z"
                fill="currentColor"
              />
              <path
                d="M19.5 20.5H17.5A1 1 0 0 1 16.5 19.5V7.1H12.3V10.1A1 1 0 0 1 11.3 11.1H9.5A1 1 0 0 1 8.5 10.1V4.5A1 1 0 0 1 9.5 3.5H19.5A1 1 0 0 1 20.5 4.5V19.5A1 1 0 0 1 19.5 20.5Z"
                fill="currentColor"
                opacity="0.45"
              />
            </svg>
            <span className="text-[16px] font-semibold tracking-tight text-[#171717]">
              Latch
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setCreateProjectOpen(true)}
              title="创建项目"
              className="p-1.5 rounded hover:bg-[#e5e7eb] text-[#4b5563] hover:text-[#171717] cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
            <SidebarViewMenu
              options={viewOptions}
              onChange={handleViewOptionsChange}
            />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="设置"
              className="p-1.5 rounded hover:bg-[#e5e7eb] text-[#4b5563] hover:text-[#171717] cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void createNewThread(null)}
          className="w-full h-10 px-3.5 rounded-md border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-[#171717] text-sm font-medium flex items-center gap-2.5 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4 text-[#4b5563]" />
          <span>新对话</span>
        </button>
      </div>

      {/* Unified Full-Height Scrollable Area */}
      <div className="flex-1 overflow-y-auto px-3 py-3.5 space-y-5">
        {/* Mode 1: Group By Project (Default) */}
        {viewOptions.groupBy === "project" && (
          <>
            {/* Projects Section (Collapsible Folders) */}
            <div className="space-y-1.5">
              <div className="px-2 py-0.5 flex items-center justify-between text-xs font-medium text-[#6b7280]">
                <span>项目</span>
                <button
                  type="button"
                  onClick={() => setCreateProjectOpen(true)}
                  title="创建项目"
                  className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {projects.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setCreateProjectOpen(true)}
                  className="w-full px-2.5 py-2 rounded-md text-left text-[13.5px] text-[#6b7280] hover:bg-[#eef0f2] hover:text-[#171717] flex items-center gap-2.5 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4 shrink-0" />
                  <span>创建项目...</span>
                </button>
              ) : (
                <div className="space-y-0.5">
                  {projects.map((proj) => {
                    const projThreads = sortThreads(
                      filteredThreads.filter((t) => t.projectId === proj.id),
                      viewOptions.sortBy
                    );
                    const groupKey = `proj:${proj.id}`;
                    const isCollapsed = collapsedGroups[groupKey] === true;
                    return (
                      <div key={proj.id} className="space-y-0.5">
                        <div
                          title={[
                            proj.folders.length > 0
                              ? `文件夹 (${proj.folders.length})：${proj.folders.join("、")}`
                              : "未绑定本地文件夹",
                            proj.defaultModel !== null
                              ? `默认模型：${proj.defaultEngine === "antigravity" ? "Antigravity" : "Codex"} · ${proj.defaultModel}`
                              : null,
                          ]
                            .filter((part): part is string => part !== null)
                            .join("\n")}
                          className="group flex items-center justify-between px-2.5 py-2 rounded-md hover:bg-[#eef0f2] text-sm text-[#374151]"
                        >
                          <button
                            type="button"
                            onClick={() => toggleGroup(groupKey)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {isCollapsed ? (
                              <Folder className="w-4 h-4 text-[#6b7280] shrink-0" />
                            ) : (
                              <FolderOpen className="w-4 h-4 text-[#6b7280] shrink-0" />
                            )}
                            <span className="truncate font-medium text-[#171717]">
                              {proj.name}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void createNewThread(proj.id)}
                            title={`在 ${proj.name} 中新建对话`}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        {!isCollapsed && projThreads.length > 0 && (
                          <div className="pl-6 space-y-0.5">
                            {projThreads.map((t) => renderThreadRow(t, false))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Standalone Conversations + Native History */}
            <div className="space-y-1.5">
              <div className="px-2 py-0.5 flex items-center justify-between text-xs font-medium text-[#6b7280]">
                <span>对话</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void refreshVault()}
                    title="重新扫描原生历史"
                    className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void createNewThread(null)}
                    title="新建独立对话"
                    className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-0.5">
                {standaloneEntries.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-[#9ca3af]">
                    暂无符合条件的对话
                  </div>
                ) : (
                  standaloneEntries.map((entry) => renderEntryRow(entry, false))
                )}
              </div>
            </div>
          </>
        )}

        {/* Mode 2: Group By APP (Codex / Antigravity) */}
        {viewOptions.groupBy === "app" && (
          <div className="space-y-2">
            <div className="px-2 py-0.5 flex items-center justify-between text-xs font-medium text-[#6b7280]">
              <span>按 {GROUP_BY_LABELS.app} 分组</span>
              <button
                type="button"
                onClick={() => void refreshVault()}
                title="重新扫描原生历史"
                className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {APP_GROUP_META.filter(
              (g) =>
                viewOptions.engineFilter === "all" ||
                viewOptions.engineFilter === g.engine
            ).map((group) => {
              const groupKey = `app:${group.engine}`;
              const isCollapsed = collapsedGroups[groupKey] === true;
              const items = allEntries.filter((entry) =>
                entry.kind === "thread"
                  ? entry.thread.activeEngine === group.engine
                  : entry.session.engine === group.engine
              );
              return (
                <div key={group.engine} className="space-y-0.5">
                  <div className="group flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-[#eef0f2] text-sm text-[#374151]">
                    <button
                      type="button"
                      onClick={() => toggleGroup(groupKey)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-[#6b7280] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#6b7280] shrink-0" />
                      )}
                      <span className="font-medium text-[#171717] truncate">
                        {group.label}
                      </span>
                      <span className="text-xs font-mono text-[#9ca3af] shrink-0">
                        {items.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void createNewThread(null, group.engine);
                      }}
                      title={`使用 ${group.label} 新建对话`}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  {!isCollapsed && (
                    <div className="pl-3 space-y-0.5">
                      {items.length === 0 ? (
                        <div className="px-2.5 py-1.5 text-xs text-[#9ca3af]">
                          暂无对话
                        </div>
                      ) : (
                        items.map((entry) => renderEntryRow(entry, true))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Mode 3: Group By Source (Latch Threads vs Native Vault History) */}
        {viewOptions.groupBy === "source" && (
          <div className="space-y-2">
            <div className="px-2 py-0.5 flex items-center justify-between text-xs font-medium text-[#6b7280]">
              <span>按{GROUP_BY_LABELS.source}分组</span>
              <button
                type="button"
                onClick={() => void refreshVault()}
                title="重新扫描原生历史"
                className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {(
              [
                {
                  key: "source:latch",
                  label: "Latch 对话",
                  items: sortEntries(
                    filteredThreads.map((thread) => ({
                      kind: "thread" as const,
                      thread,
                    })),
                    viewOptions.sortBy
                  ),
                },
                ...(viewOptions.showVaultSessions
                  ? [
                      {
                        key: "source:vault",
                        label: "原生历史",
                        items: sortEntries(
                          filteredVaults.map((session) => ({
                            kind: "vault" as const,
                            session,
                          })),
                          viewOptions.sortBy
                        ),
                      },
                    ]
                  : []),
              ] as { key: string; label: string; items: ConversationEntry[] }[]
            ).map((group) => {
              const isCollapsed = collapsedGroups[group.key] === true;
              return (
                <div key={group.key} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-[#eef0f2] text-sm text-[#374151] text-left cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-[#6b7280] shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#6b7280] shrink-0" />
                    )}
                    <span className="font-medium text-[#171717] truncate">
                      {group.label}
                    </span>
                    <span className="text-xs font-mono text-[#9ca3af] shrink-0">
                      {group.items.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="pl-3 space-y-0.5">
                      {group.items.length === 0 ? (
                        <div className="px-2.5 py-1.5 text-xs text-[#9ca3af]">
                          暂无对话
                        </div>
                      ) : (
                        group.items.map((entry) => renderEntryRow(entry, true))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Mode 4: Flat / No Grouping */}
        {viewOptions.groupBy === "none" && (
          <div className="space-y-1.5">
            <div className="px-2 py-0.5 flex items-center justify-between text-xs font-medium text-[#6b7280]">
              <span>全部对话 ({allEntries.length})</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void refreshVault()}
                  title="重新扫描原生历史"
                  className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void createNewThread(null)}
                  title="新建对话"
                  className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-0.5">
              {allEntries.length === 0 ? (
                <div className="px-2.5 py-2 text-xs text-[#9ca3af]">
                  暂无符合条件的对话
                </div>
              ) : (
                allEntries.map((entry) => renderEntryRow(entry, true))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Quotas Panel */}
      <div className="p-4 border-t border-[#e5e7eb] bg-[#f8f9fa] space-y-2.5 text-[13px]">
        <div className="flex items-center justify-between text-[#374151]">
          <span className="font-semibold">账号余量</span>
          <button
            type="button"
            onClick={() => void refreshQuotas()}
            title="刷新余量缓存"
            className="p-1 rounded hover:bg-[#e5e7eb] text-[#6b7280] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-3 rounded-md border border-[#e5e7eb] bg-white space-y-2.5">
          {quotas.length === 0 ? (
            <div className="text-xs text-[#6b7280]">
              暂未读取到缓存配额（只读 Codex Tools 缓存）
            </div>
          ) : (
            quotas.map((q) => {
              const firstGroup = q.groups[0];
              const w5h = firstGroup?.windows[0];
              const wWeek = firstGroup?.windows[1];
              return (
                <div
                  key={q.id}
                  className="flex items-center justify-between gap-2.5 text-[13px]"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-[#171717] font-medium truncate"
                      title={q.label}
                    >
                      {q.label}
                    </div>
                    <div className="text-xs text-[#6b7280]">
                      {q.engine === "codex" ? "Codex" : "Antigravity"}
                    </div>
                  </div>
                  <span className="font-mono text-[13px] font-medium text-[#171717] shrink-0">
                    {w5h !== undefined
                      ? `${formatPct(w5h.remainingPercent)}${wWeek !== undefined ? ` / ${formatPct(wWeek.remainingPercent)}` : ""}`
                      : (q.note ?? "按量")}
                  </span>
                </div>
              );
            })
          )}
        </div>

        {binaries !== null && (
          <div className="flex items-center justify-between text-xs text-[#6b7280] px-0.5">
            <span>Codex: {binaries.codexPath !== null ? "就绪" : "未找到"}</span>
            <span>
              Antigravity:{" "}
              {binaries.agyPath !== null
                ? "ACP 就绪"
                : binaries.antigravityHubAvailable
                  ? "Hub 就绪"
                  : "未运行"}
            </span>
          </div>
        )}
      </div>

      {/* Create Project Modal */}
      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
      />

      {/* Global Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />

      {/* In-app Delete Confirmation Modal */}
      {confirmDeleteId !== null && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-[#e5e7eb] bg-white p-6 space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-[#171717]">删除对话</h3>
              <p className="text-sm text-[#6b7280] leading-relaxed">
                仅从 Latch 列表移除该对话记录，不会删除原生 Codex 或 Antigravity
                中的历史文件。
              </p>
            </div>
            <div className="pt-4 border-t border-[#e5e7eb] flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 rounded-md border border-[#d1d5db] bg-white hover:bg-[#f3f4f6] text-sm text-[#374151] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  void deleteThread(id);
                }}
                className="px-4 py-2 rounded-md bg-[#dc2626] hover:bg-[#b91c1c] text-sm font-medium text-white cursor-pointer"
              >
                确定删除
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
