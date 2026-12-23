import { useState } from "react";
import { X } from "lucide-react";
import { useWorkbenchStore } from "../state/useWorkbenchStore";

export function DiffDrawer() {
  const {
    diffDrawerOpen,
    gitDiff,
    setDiffDrawerOpen,
    setComposerText,
    composerText,
  } = useWorkbenchStore();

  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [note, setNote] = useState("");

  if (!diffDrawerOpen) {
    return null;
  }

  const files = gitDiff?.files ?? [];
  const activeFile = files[selectedFileIdx] ?? files[0];

  const handleInsertNote = () => {
    if (activeFile === undefined || note.trim().length === 0) {
      return;
    }
    const citation = `针对 \`${activeFile.path}\`：\n${note.trim()}`;
    const next =
      composerText.trim().length > 0
        ? `${composerText.trim()}\n\n${citation}`
        : citation;
    setComposerText(next);
    setNote("");
    setDiffDrawerOpen(false);
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl h-[78vh] rounded border border-[#e5e7eb] bg-white flex flex-col overflow-hidden">
        <div className="h-11 px-4 border-b border-[#e5e7eb] flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[#171717]">
              工作区变更审阅
            </span>
            {gitDiff !== null && (
              <span className="font-mono text-[#6b7280]">
                {files.length} 文件 (+{gitDiff.totalAdded} -{gitDiff.totalRemoved})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDiffDrawerOpen(false)}
            className="p-1 rounded hover:bg-[#f3f4f6] text-[#6b7280] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {files.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-xs text-[#6b7280]">
            当前 Git 工作区没有未提交的改动
          </div>
        ) : (
          <div className="flex-1 flex min-h-0">
            <div className="w-56 border-r border-[#e5e7eb] bg-[#f8f9fa] overflow-y-auto p-2 space-y-1 text-xs">
              {files.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFileIdx(idx)}
                  className={`w-full text-left px-2.5 py-1.5 rounded font-mono truncate cursor-pointer ${
                    idx === selectedFileIdx
                      ? "bg-white border border-[#d1d5db] text-[#171717]"
                      : "text-[#4b5563] hover:bg-[#eef0f2]"
                  }`}
                >
                  <div className="truncate">{f.path}</div>
                  <div className="text-[11px] text-[#6b7280]">
                    +{f.added} -{f.removed}
                  </div>
                </button>
              ))}
            </div>

            <div className="flex-1 flex flex-col min-w-0">
              <pre className="flex-1 p-4 overflow-auto text-xs font-mono leading-relaxed text-[#1f2937] bg-white m-0">
                {activeFile?.patch ?? ""}
              </pre>
              <div className="p-3 border-t border-[#e5e7eb] bg-[#f8f9fa] flex items-center gap-2">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="写一句批注，将带文件路径填入对话框（不自动发送）..."
                  className="flex-1 h-8 px-2.5 rounded border border-[#d1d5db] bg-white text-xs text-[#171717] focus:outline-none focus:border-[#2563eb]"
                />
                <button
                  type="button"
                  disabled={note.trim().length === 0}
                  onClick={handleInsertNote}
                  className="h-8 px-3 rounded bg-[#171717] hover:bg-[#374151] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
                >
                  填入对话框
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
