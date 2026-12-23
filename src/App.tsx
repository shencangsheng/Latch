import { useEffect } from "react";
import { Terminal as TermIcon, GitCompare, X } from "lucide-react";
import { Sidebar } from "./components/Sidebar";
import { ChatTimeline } from "./components/ChatTimeline";
import { Composer } from "./components/Composer";
import { TerminalPane } from "./components/TerminalPane";
import { DiffDrawer } from "./components/DiffDrawer";
import { useWorkbenchStore } from "./state/useWorkbenchStore";

export default function App() {
  const {
    init,
    binaries,
    projects,
    threads,
    selectedProjectId,
    activeThreadId,
    activeVaultSession,
    timelines,
    runningThreads,
    terminalOpen,
    gitDiff,
    statusBanner,
    toggleTerminal,
    setTerminalOpen,
    setDiffDrawerOpen,
    dismissBanner,
  } = useWorkbenchStore();

  useEffect(() => {
    void init();
  }, [init]);

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const isVaultView = activeVaultSession !== null && activeThread === null;
  const activeProjectId =
    activeThread !== null
      ? activeThread.projectId
      : isVaultView
        ? null
        : selectedProjectId;
  const activeProject =
    activeProjectId !== null
      ? (projects.find((p) => p.id === activeProjectId) ?? null)
      : null;

  const projectPrimaryDir =
    activeProject !== null
      ? (activeProject.folders[0] ?? activeProject.rootPath)
      : "";
  const vaultCwd =
    isVaultView &&
    activeVaultSession.cwd !== null &&
    activeVaultSession.cwd.trim().length > 0
      ? activeVaultSession.cwd.trim()
      : "";
  const homeDir = binaries?.homeDir ?? "/";

  const terminalCwd =
    projectPrimaryDir.length > 0
      ? projectPrimaryDir
      : vaultCwd.length > 0
        ? vaultCwd
        : homeDir;

  const terminalScopeKey =
    activeProject !== null && projectPrimaryDir.length > 0
      ? `project:${activeProject.id}`
      : vaultCwd.length > 0
        ? `cwd:${vaultCwd}`
        : "global";

  const timelineKey = isVaultView
    ? `vault:${activeVaultSession.nativeId}`
    : (activeThread?.id ?? "");
  const items = timelineKey.length > 0 ? (timelines[timelineKey] ?? []) : [];

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-white text-[#171717]">
      {/* Left Sidebar */}
      <Sidebar />

      {/* Right Main Workbench */}
      <main className="flex-1 flex flex-col min-w-0 h-full bg-white">
        {/* Top Single-Row Header */}
        <header className="h-14 px-6 border-b border-[#e5e7eb] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 text-sm">
            <span className="text-[#6b7280] shrink-0">
              {isVaultView
                ? activeVaultSession.engine === "codex"
                  ? "Codex 原生历史"
                  : "Antigravity 原生历史"
                : (activeProject?.name ?? "对话")}
            </span>
            <span className="text-[#d1d5db]">/</span>
            <span className="font-semibold text-[#171717] truncate">
              {isVaultView
                ? activeVaultSession.title
                : (activeThread?.title ?? "新建或选择对话")}
            </span>
            {gitDiff?.branch !== null && gitDiff?.branch !== undefined && !isVaultView && (
              <span className="font-mono text-xs text-[#6b7280] px-2 py-0.5 rounded bg-[#f3f4f6]">
                {gitDiff.branch}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0 text-sm">
            {activeProject !== null &&
              activeProject.rootPath.length > 0 &&
              !isVaultView && (
              <button
                type="button"
                onClick={() => setDiffDrawerOpen(true)}
                className="h-9 px-3 rounded-md border border-[#e5e7eb] hover:border-[#d1d5db] bg-white text-[#374151] font-mono text-[13px] flex items-center gap-2 cursor-pointer"
              >
                <GitCompare className="w-4 h-4 text-[#6b7280]" />
                <span>
                  变更 {gitDiff?.files.length ?? 0}
                  {gitDiff !== null && gitDiff.files.length > 0
                    ? ` (+${gitDiff.totalAdded} -${gitDiff.totalRemoved})`
                    : ""}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTerminal}
              className={`h-9 px-3 rounded-md border text-[13.5px] flex items-center gap-2 cursor-pointer transition-colors ${
                terminalOpen
                  ? "border-[#171717] bg-[#171717] text-white"
                  : "border-[#e5e7eb] hover:border-[#d1d5db] bg-white text-[#374151]"
              }`}
            >
              <TermIcon className="w-4 h-4" />
              <span>终端</span>
            </button>
          </div>
        </header>

        {/* Subtle Status Banner */}
        {statusBanner !== null && (
          <div className="px-6 py-2.5 bg-[#fefce8] border-b border-[#fef08a] text-sm text-[#854d0e] flex items-center justify-between gap-2">
            <span>{statusBanner}</span>
            <button
              type="button"
              onClick={dismissBanner}
              className="p-1 rounded hover:bg-[#fef08a] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Chat Stream */}
        <ChatTimeline
          threadId={activeThread?.id ?? null}
          engine={activeThread?.activeEngine ?? activeVaultSession?.engine ?? "codex"}
          items={items}
          isVaultPreview={isVaultView}
          isTurnRunning={
            activeThread !== null && runningThreads[activeThread.id] === true
          }
        />

        {/* Collapsible Terminal Panel (above Composer) */}
        <TerminalPane
          open={terminalOpen}
          scopeKey={terminalScopeKey}
          cwd={terminalCwd}
          homeDir={homeDir}
          projectName={activeProject?.name ?? null}
          onClose={() => setTerminalOpen(false)}
        />

        {/* Composer (also enabled for native history sessions to continue chatting) */}
        <Composer />
      </main>

      {/* Diff Review Drawer */}
      <DiffDrawer />
    </div>
  );
}
