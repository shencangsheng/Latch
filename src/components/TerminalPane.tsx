import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ChevronDown, Plus, Terminal as TermIcon, X } from "lucide-react";
import { ipc } from "../lib/ipc";

interface Props {
  open: boolean;
  scopeKey: string;
  cwd: string;
  homeDir: string;
  projectName: string | null;
  onClose: () => void;
}

interface TerminalSession {
  id: string;
  scopeKey: string;
  title: string;
  cwd: string;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatCwd(cwd: string, homeDir: string): string {
  if (homeDir.length > 1 && cwd === homeDir) {
    return "~";
  }
  if (homeDir.length > 1 && cwd.startsWith(`${homeDir}/`)) {
    return `~${cwd.slice(homeDir.length)}`;
  }
  return cwd;
}

interface TerminalInstanceProps {
  sessionId: string;
  cwd: string;
  visible: boolean;
  onExit: (sessionId: string) => void;
}

function TerminalInstance({
  sessionId,
  cwd,
  visible,
  onExit,
}: TerminalInstanceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    const el = containerRef.current;
    if (el === null) {
      return;
    }

    const term = new Terminal({
      fontSize: 13,
      fontFamily:
        "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      theme: {
        background: "#fafafa",
        foreground: "#171717",
        cursor: "#171717",
        selectionBackground: "#dbeafe",
      },
      cursorBlink: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    if (el.clientWidth > 0 && el.clientHeight > 0) {
      fit.fit();
    }
    termRef.current = term;
    fitRef.current = fit;

    let disposed = false;
    let unlistenData: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const start = async () => {
      try {
        const cols = term.cols > 0 ? term.cols : 80;
        const rows = term.rows > 0 ? term.rows : 14;
        const id = await ipc.ptyOpen(cwd, cols, rows);
        if (disposed) {
          void ipc.ptyClose(id);
          return;
        }
        ptyIdRef.current = id;
        unlistenData = await ipc.onPtyData(id, (ev) => {
          term.write(decodeBase64ToBytes(ev.dataBase64));
        });
        unlistenExit = await ipc.onPtyExit(id, () => {
          if (!disposed) {
            ptyIdRef.current = null;
            onExitRef.current(sessionId);
          }
        });
        term.onData((data) => {
          if (ptyIdRef.current !== null) {
            void ipc.ptyWrite(ptyIdRef.current, data);
          }
        });
      } catch (err) {
        term.writeln(
          `终端启动失败：${err instanceof Error ? err.message : String(err)}`
        );
      }
    };

    void start();

    const resizeObserver = new ResizeObserver(() => {
      if (el.clientWidth <= 0 || el.clientHeight <= 0) {
        return;
      }
      fit.fit();
      if (ptyIdRef.current !== null) {
        void ipc.ptyResize(ptyIdRef.current, term.cols, term.rows);
      }
    });
    resizeObserver.observe(el);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      if (unlistenData !== null) {
        unlistenData();
      }
      if (unlistenExit !== null) {
        unlistenExit();
      }
      if (ptyIdRef.current !== null) {
        void ipc.ptyClose(ptyIdRef.current);
        ptyIdRef.current = null;
      }
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, [cwd, sessionId]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const raf = requestAnimationFrame(() => {
      const el = containerRef.current;
      const fit = fitRef.current;
      const term = termRef.current;
      if (
        el === null ||
        fit === null ||
        term === null ||
        el.clientWidth <= 0 ||
        el.clientHeight <= 0
      ) {
        return;
      }
      fit.fit();
      if (ptyIdRef.current !== null) {
        void ipc.ptyResize(ptyIdRef.current, term.cols, term.rows);
      }
      term.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  return (
    <div
      ref={containerRef}
      className={visible ? "w-full h-full p-2.5 overflow-hidden" : "hidden"}
    />
  );
}

const DEFAULT_HEIGHT = 280;
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 560;

export function TerminalPane({
  open,
  scopeKey,
  cwd,
  homeDir,
  projectName,
  onClose,
}: Props) {
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [activeIdByScope, setActiveIdByScope] = useState<
    Record<string, string>
  >({});
  const [height, setHeight] = useState<number>(DEFAULT_HEIGHT);
  const sessionsRef = useRef<TerminalSession[]>(sessions);
  sessionsRef.current = sessions;
  const counterByScopeRef = useRef<Record<string, number>>({});
  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(
    null
  );

  const scopeSessions = sessions.filter((s) => s.scopeKey === scopeKey);
  const activeSessionId =
    activeIdByScope[scopeKey] !== undefined &&
    scopeSessions.some((s) => s.id === activeIdByScope[scopeKey])
      ? activeIdByScope[scopeKey]
      : (scopeSessions[0]?.id ?? null);
  const activeSession =
    scopeSessions.find((s) => s.id === activeSessionId) ?? null;

  const createSession = useCallback(
    (targetScopeKey: string, targetCwd: string) => {
      const nextNum = (counterByScopeRef.current[targetScopeKey] ?? 0) + 1;
      counterByScopeRef.current[targetScopeKey] = nextNum;
      const newSession: TerminalSession = {
        id: `term-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        scopeKey: targetScopeKey,
        title: `终端 ${nextNum}`,
        cwd: targetCwd,
      };
      setSessions((prev) => [...prev, newSession]);
      setActiveIdByScope((prev) => ({
        ...prev,
        [targetScopeKey]: newSession.id,
      }));
    },
    []
  );

  const closeSession = useCallback(
    (sessionId: string) => {
      const current = sessionsRef.current;
      const target = current.find((s) => s.id === sessionId);
      if (target === undefined) {
        return;
      }

      const nextAll = current.filter((s) => s.id !== sessionId);
      const remainingInScope = nextAll.filter(
        (s) => s.scopeKey === target.scopeKey
      );
      const oldScopeList = current.filter(
        (s) => s.scopeKey === target.scopeKey
      );
      const oldIdx = oldScopeList.findIndex((s) => s.id === sessionId);

      setSessions(nextAll);

      if (remainingInScope.length === 0) {
        counterByScopeRef.current[target.scopeKey] = 0;
        setActiveIdByScope((activePrev) => {
          const copy = { ...activePrev };
          delete copy[target.scopeKey];
          return copy;
        });
        if (target.scopeKey === scopeKey) {
          onClose();
        }
      } else {
        const fallback =
          remainingInScope[Math.min(oldIdx, remainingInScope.length - 1)] ??
          remainingInScope[0];
        setActiveIdByScope((activePrev) => {
          if (activePrev[target.scopeKey] !== sessionId) {
            return activePrev;
          }
          return {
            ...activePrev,
            [target.scopeKey]: fallback.id,
          };
        });
      }
    },
    [onClose, scopeKey]
  );

  // Auto-create a terminal in the active scope's directory when opened and none exists
  useEffect(() => {
    if (!open) {
      return;
    }
    if (scopeSessions.length === 0 && cwd.length > 0) {
      createSession(scopeKey, cwd);
    }
  }, [open, scopeKey, cwd, scopeSessions.length, createSession]);

  // Vertical drag-to-resize handler
  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const drag = dragStateRef.current;
      if (drag === null) {
        return;
      }
      const delta = drag.startY - event.clientY;
      const nextHeight = Math.min(
        MAX_HEIGHT,
        Math.max(MIN_HEIGHT, drag.startHeight + delta)
      );
      setHeight(nextHeight);
    };
    const handleMouseUp = () => {
      if (dragStateRef.current !== null) {
        dragStateRef.current = null;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  if (!open && sessions.length === 0) {
    return null;
  }

  const displayCwd = activeSession?.cwd ?? cwd;

  return (
    <div
      style={open ? { height: `${height}px` } : undefined}
      className={
        open
          ? "shrink-0 border-t border-[#e5e7eb] bg-[#fafafa] flex flex-col"
          : "hidden"
      }
    >
      {/* Top Resize Handle */}
      <div
        onMouseDown={(e) => {
          dragStateRef.current = {
            startY: e.clientY,
            startHeight: height,
          };
          document.body.style.cursor = "row-resize";
          document.body.style.userSelect = "none";
        }}
        title="拖拽调整终端高度"
        className="h-1.5 -mt-0.5 cursor-row-resize hover:bg-[#2563eb]/20 active:bg-[#2563eb]/35 transition-colors shrink-0"
      />

      {/* Multi-terminal Tab Bar */}
      <div className="h-10 px-3 border-b border-[#e5e7eb] bg-[#f8f9fa] flex items-center justify-between gap-3 shrink-0 select-none">
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          {scopeSessions.map((session) => {
            const isActive = session.id === activeSessionId;
            return (
              <div
                key={session.id}
                onClick={() =>
                  setActiveIdByScope((prev) => ({
                    ...prev,
                    [scopeKey]: session.id,
                  }))
                }
                title={`${session.title} · ${session.cwd}`}
                className={`group h-7 pl-2.5 pr-1.5 rounded-md text-[13px] flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  isActive
                    ? "bg-white border border-[#d1d5db] text-[#171717] font-medium"
                    : "border border-transparent text-[#6b7280] hover:text-[#171717] hover:bg-[#eef0f2]"
                }`}
              >
                <TermIcon className="w-3.5 h-3.5 shrink-0 text-[#6b7280]" />
                <span>{session.title}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeSession(session.id);
                  }}
                  title={`关闭 ${session.title}`}
                  className={`p-0.5 rounded hover:bg-[#e5e7eb] text-[#9ca3af] hover:text-[#171717] cursor-pointer transition-opacity ${
                    isActive
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => createSession(scopeKey, cwd)}
            title={`新建终端 (${displayCwd})`}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[#6b7280] hover:text-[#171717] hover:bg-[#e5e7eb] shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div
            className="flex items-center gap-1.5 min-w-0 max-w-[360px]"
            title={displayCwd}
          >
            {projectName !== null && (
              <span className="text-xs font-medium text-[#374151] shrink-0">
                {projectName}
              </span>
            )}
            <span className="font-mono text-xs text-[#6b7280] truncate">
              {formatCwd(displayCwd, homeDir)}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="收起终端（保留运行中的终端）"
            className="p-1.5 rounded hover:bg-[#e5e7eb] text-[#6b7280] hover:text-[#171717] cursor-pointer shrink-0 transition-colors"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Persistent Terminal Instances */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {sessions.map((session) => (
          <TerminalInstance
            key={session.id}
            sessionId={session.id}
            cwd={session.cwd}
            visible={open && session.id === activeSessionId}
            onExit={closeSession}
          />
        ))}
      </div>
    </div>
  );
}
