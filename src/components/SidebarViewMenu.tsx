import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, SlidersHorizontal } from "lucide-react";

export type SidebarGroupBy = "project" | "app" | "source" | "none";
export type SidebarSortBy = "updated" | "title";
export type SidebarEngineFilter = "all" | "codex" | "antigravity";

export interface SidebarViewOptions {
  groupBy: SidebarGroupBy;
  sortBy: SidebarSortBy;
  engineFilter: SidebarEngineFilter;
  showVaultSessions: boolean;
}

export const DEFAULT_SIDEBAR_VIEW_OPTIONS: SidebarViewOptions = {
  groupBy: "project",
  sortBy: "updated",
  engineFilter: "all",
  showVaultSessions: true,
};

const STORAGE_KEY = "latch.sidebar.viewOptions.v1";
const LEGACY_STORAGE_KEY = "anyide.sidebar.viewOptions.v1";

export function loadSidebarViewOptions(): SidebarViewOptions {
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw === null) {
      return DEFAULT_SIDEBAR_VIEW_OPTIONS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_SIDEBAR_VIEW_OPTIONS;
    }
    const obj = parsed as Record<string, unknown>;
    const groupBy: SidebarGroupBy =
      obj.groupBy === "project" ||
      obj.groupBy === "app" ||
      obj.groupBy === "source" ||
      obj.groupBy === "none"
        ? obj.groupBy
        : DEFAULT_SIDEBAR_VIEW_OPTIONS.groupBy;
    const sortBy: SidebarSortBy =
      obj.sortBy === "updated" || obj.sortBy === "title"
        ? obj.sortBy
        : DEFAULT_SIDEBAR_VIEW_OPTIONS.sortBy;
    const engineFilter: SidebarEngineFilter =
      obj.engineFilter === "all" ||
      obj.engineFilter === "codex" ||
      obj.engineFilter === "antigravity"
        ? obj.engineFilter
        : DEFAULT_SIDEBAR_VIEW_OPTIONS.engineFilter;
    const showVaultSessions =
      typeof obj.showVaultSessions === "boolean"
        ? obj.showVaultSessions
        : DEFAULT_SIDEBAR_VIEW_OPTIONS.showVaultSessions;
    return { groupBy, sortBy, engineFilter, showVaultSessions };
  } catch {
    return DEFAULT_SIDEBAR_VIEW_OPTIONS;
  }
}

export function saveSidebarViewOptions(options: SidebarViewOptions): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export const GROUP_BY_LABELS: Record<SidebarGroupBy, string> = {
  project: "项目",
  app: "APP",
  source: "来源",
  none: "不分组",
};

const SORT_BY_LABELS: Record<SidebarSortBy, string> = {
  updated: "最近更新",
  title: "标题名称",
};

const ENGINE_FILTER_LABELS: Record<SidebarEngineFilter, string> = {
  all: "全部",
  codex: "Codex",
  antigravity: "Antigravity",
};

type SubmenuKey = "groupBy" | "sortBy" | "engineFilter" | null;

interface SidebarViewMenuProps {
  options: SidebarViewOptions;
  onChange: (next: SidebarViewOptions) => void;
}

export function SidebarViewMenu({ options, onChange }: SidebarViewMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuKey>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const hasCustomFilter =
    options.engineFilter !== "all" || !options.showVaultSessions;

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current !== null &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setActiveSubmenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setActiveSubmenu(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const update = (patch: Partial<SidebarViewOptions>) => {
    onChange({ ...options, ...patch });
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          setActiveSubmenu(null);
        }}
        title="分组、排序与筛选"
        aria-expanded={open}
        aria-haspopup="menu"
        className={`relative p-1.5 rounded transition-colors cursor-pointer ${
          open
            ? "bg-[#e5e7eb] text-[#171717]"
            : "hover:bg-[#e5e7eb] text-[#4b5563] hover:text-[#171717]"
        }`}
      >
        <SlidersHorizontal className="w-4 h-4" />
        {hasCustomFilter && (
          <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#171717]" />
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1.5 z-40 w-60"
        >
          {/* Main Menu */}
          <div className="w-full rounded-lg border border-[#e5e7eb] bg-white p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.08)] text-[13.5px] text-[#171717]">
            {/* Group By */}
            <button
              type="button"
              onMouseEnter={() => setActiveSubmenu("groupBy")}
              onClick={() =>
                setActiveSubmenu((prev) =>
                  prev === "groupBy" ? null : "groupBy"
                )
              }
              className={`w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeSubmenu === "groupBy"
                  ? "bg-[#f3f4f6]"
                  : "hover:bg-[#f3f4f6]"
              }`}
            >
              <span className="font-medium">分组方式</span>
              <span className="flex items-center gap-1 text-[#6b7280] text-[13px]">
                <span>{GROUP_BY_LABELS[options.groupBy]}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </button>

            {/* Sort By */}
            <button
              type="button"
              onMouseEnter={() => setActiveSubmenu("sortBy")}
              onClick={() =>
                setActiveSubmenu((prev) =>
                  prev === "sortBy" ? null : "sortBy"
                )
              }
              className={`w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeSubmenu === "sortBy"
                  ? "bg-[#f3f4f6]"
                  : "hover:bg-[#f3f4f6]"
              }`}
            >
              <span className="font-medium">排序方式</span>
              <span className="flex items-center gap-1 text-[#6b7280] text-[13px]">
                <span>{SORT_BY_LABELS[options.sortBy]}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </button>

            {/* Engine / APP Filter */}
            <button
              type="button"
              onMouseEnter={() => setActiveSubmenu("engineFilter")}
              onClick={() =>
                setActiveSubmenu((prev) =>
                  prev === "engineFilter" ? null : "engineFilter"
                )
              }
              className={`w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                activeSubmenu === "engineFilter"
                  ? "bg-[#f3f4f6]"
                  : "hover:bg-[#f3f4f6]"
              }`}
            >
              <span className="font-medium">筛选 APP</span>
              <span className="flex items-center gap-1 text-[#6b7280] text-[13px]">
                <span>{ENGINE_FILTER_LABELS[options.engineFilter]}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </button>

            <div className="my-1.5 border-t border-[#e5e7eb]" />

            {/* Show Native History Toggle */}
            <div
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() =>
                update({ showVaultSessions: !options.showVaultSessions })
              }
              role="menuitemcheckbox"
              aria-checked={options.showVaultSessions}
              className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-3 hover:bg-[#f3f4f6] transition-colors cursor-pointer"
            >
              <span className="font-medium">显示原生历史</span>
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  options.showVaultSessions ? "bg-[#171717]" : "bg-[#d1d5db]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                    options.showVaultSessions
                      ? "translate-x-[18px]"
                      : "translate-x-[3px]"
                  }`}
                />
              </span>
            </div>
          </div>

          {/* Cascading Submenu Panel (Opens to the right over main pane) */}
          {activeSubmenu !== null && (
            <div className="absolute left-full top-0 ml-1.5 w-44 rounded-lg border border-[#e5e7eb] bg-white p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.08)] text-[13.5px] text-[#171717]">
              {activeSubmenu === "groupBy" &&
                (["project", "app", "source", "none"] as SidebarGroupBy[]).map(
                  (key) => {
                    const selected = options.groupBy === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          update({ groupBy: key });
                          setOpen(false);
                          setActiveSubmenu(null);
                        }}
                        className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 hover:bg-[#f3f4f6] transition-colors cursor-pointer text-left"
                      >
                        <span className={selected ? "font-medium" : ""}>
                          {GROUP_BY_LABELS[key]}
                        </span>
                        {selected && (
                          <Check className="w-4 h-4 text-[#171717] shrink-0" />
                        )}
                      </button>
                    );
                  }
                )}

              {activeSubmenu === "sortBy" &&
                (["updated", "title"] as SidebarSortBy[]).map((key) => {
                  const selected = options.sortBy === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        update({ sortBy: key });
                        setOpen(false);
                        setActiveSubmenu(null);
                      }}
                      className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 hover:bg-[#f3f4f6] transition-colors cursor-pointer text-left"
                    >
                      <span className={selected ? "font-medium" : ""}>
                        {SORT_BY_LABELS[key]}
                      </span>
                      {selected && (
                        <Check className="w-4 h-4 text-[#171717] shrink-0" />
                      )}
                    </button>
                  );
                })}

              {activeSubmenu === "engineFilter" &&
                (["all", "codex", "antigravity"] as SidebarEngineFilter[]).map(
                  (key) => {
                    const selected = options.engineFilter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          update({ engineFilter: key });
                          setOpen(false);
                          setActiveSubmenu(null);
                        }}
                        className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 hover:bg-[#f3f4f6] transition-colors cursor-pointer text-left"
                      >
                        <span className={selected ? "font-medium" : ""}>
                          {ENGINE_FILTER_LABELS[key]}
                        </span>
                        {selected && (
                          <Check className="w-4 h-4 text-[#171717] shrink-0" />
                        )}
                      </button>
                    );
                  }
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
