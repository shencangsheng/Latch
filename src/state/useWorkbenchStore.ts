import { create } from "zustand";
import { acpAdapter } from "../engines/acp/adapter";
import { codexAdapter } from "../engines/codex/adapter";
import {
  expandCommandPrompt,
  mergeChatCommands,
  parseSlashInput,
} from "../lib/chatCommands";
import { ipc } from "../lib/ipc";
import type {
  AccountQuotaView,
  AccountRecord,
  AppSettings,
  BinaryStatus,
  ChatCommand,
  ContextUsage,
  EngineKind,
  GitStatusSummary,
  ModelOption,
  Project,
  ReasoningEffortOption,
  ThreadRecord,
  TimelineItem,
  TranscriptMessage,
  VaultSession,
} from "../types";

const DEFAULT_APP_SETTINGS: AppSettings = {
  defaultEngine: "codex",
  codexDefaultModel: null,
  codexDefaultEffort: null,
  antigravityDefaultModel: null,
  antigravityDefaultEffort: null,
  defaultHandoffMode: "focused",
  customCommands: [],
};

const ANTIGRAVITY_GEMINI_FOUR_EFFORTS: ReasoningEffortOption[] = [
  { value: "low", label: "低 (Low)", description: "快速响应，轻量思考" },
  { value: "medium", label: "中 (Medium)", description: "大多数编码任务的均衡推理" },
  { value: "high", label: "高 (High)", description: "更深度的编码与 Agent 推理" },
  { value: "xhigh", label: "超高 (Extra High)", description: "高难度任务的深度推理" },
];

const ANTIGRAVITY_GEMINI_THREE_EFFORTS: ReasoningEffortOption[] = [
  { value: "low", label: "低 (Low)", description: "快速响应，轻量思考" },
  { value: "medium", label: "中 (Medium)", description: "大多数编码任务的均衡推理" },
  { value: "high", label: "高 (High)", description: "更深度的编码与 Agent 推理" },
];

const ANTIGRAVITY_CLAUDE_EFFORTS: ReasoningEffortOption[] = [
  { value: "low", label: "低 (Low)", description: "快速响应，轻量思考" },
  { value: "medium", label: "中 (Medium)", description: "大多数编码任务的均衡推理" },
  { value: "high", label: "高 (High)", description: "更深度的编码与 Agent 推理" },
  { value: "max", label: "最大 (Max)", description: "复杂任务的极限推理，额度消耗较快" },
];

const ANTIGRAVITY_DEFAULT_MODELS: ModelOption[] = [
  {
    id: "gemini-4-neon",
    displayName: "Gemini Neon",
    description: "旗舰均衡主力模型，适合综合开发与复杂推理",
    isDefault: true,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_GEMINI_FOUR_EFFORTS,
  },
  {
    id: "gemini-4-carbon",
    displayName: "Gemini Carbon",
    description: "深度复杂推理模型，适合架构设计与高难度调试",
    isDefault: false,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_GEMINI_THREE_EFFORTS,
  },
  {
    id: "gemini-helium",
    displayName: "Gemini Helium",
    description: "高速高效率模型，适合高频开发与并行任务",
    isDefault: false,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_GEMINI_FOUR_EFFORTS,
  },
  {
    id: "gemini-4-hydrogen",
    displayName: "Gemini Hydrogen",
    description: "轻量高速模型，适合日常编码与快速迭代",
    isDefault: false,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_GEMINI_FOUR_EFFORTS,
  },
  {
    id: "gemini-pro-orchestrator-neon",
    displayName: "Orchestrator",
    description: "双模型协作：规划模型 + 高速执行模型",
    isDefault: false,
    defaultReasoningEffort: null,
    supportedReasoningEfforts: [],
  },
  {
    id: "claude-opus-5-5",
    displayName: "Claude Opus 5.5",
    description: "Anthropic 旗舰思考模型（需付费计划或额度）",
    isDefault: false,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_CLAUDE_EFFORTS,
  },
  {
    id: "claude-sonnet-5-5",
    displayName: "Claude Sonnet 5.5",
    description: "Anthropic 高效编码思考模型（需付费计划或额度）",
    isDefault: false,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ANTIGRAVITY_CLAUDE_EFFORTS,
  },
];

function resolveAntigravityModelSlug(
  models: ModelOption[],
  modelId: string | null,
  effort: string | null
): string | null {
  if (modelId === null || modelId.length === 0) {
    return null;
  }
  const matched = models.find((m) => m.id === modelId);
  if (
    effort !== null &&
    effort.length > 0 &&
    matched !== undefined &&
    matched.supportedReasoningEfforts.length > 0 &&
    !modelId.endsWith(`-${effort}`)
  ) {
    return `${modelId}-${effort}`;
  }
  return modelId;
}

function resolveModelAndEffort(
  models: ModelOption[],
  preferredModel: string | null,
  preferredEffort: string | null,
  fallbackModel: string | null,
  fallbackEffort: string | null
): { modelId: string; effort: string } {
  const chosenModelId =
    preferredModel !== null &&
    preferredModel.length > 0 &&
    models.some((m) => m.id === preferredModel)
      ? preferredModel
      : fallbackModel !== null &&
          fallbackModel.length > 0 &&
          models.some((m) => m.id === fallbackModel)
        ? fallbackModel
        : (models.find((m) => m.isDefault === true)?.id ?? models[0]?.id ?? "");

  const chosenModel = models.find((m) => m.id === chosenModelId);
  const efforts = chosenModel?.supportedReasoningEfforts ?? [];

  let chosenEffort = "";
  if (efforts.length > 0) {
    if (
      preferredEffort !== null &&
      preferredEffort.length > 0 &&
      efforts.some((e) => e.value === preferredEffort)
    ) {
      chosenEffort = preferredEffort;
    } else if (
      fallbackEffort !== null &&
      fallbackEffort.length > 0 &&
      efforts.some((e) => e.value === fallbackEffort)
    ) {
      chosenEffort = fallbackEffort;
    } else {
      chosenEffort =
        chosenModel?.defaultReasoningEffort ?? efforts[0]?.value ?? "";
    }
  }

  return { modelId: chosenModelId, effort: chosenEffort };
}

interface WorkbenchState {
  binaries: BinaryStatus | null;
  projects: Project[];
  threads: ThreadRecord[];
  vaultSessions: VaultSession[];
  accounts: AccountRecord[];
  quotas: AccountQuotaView[];

  selectedProjectId: string | null;
  activeThreadId: string | null;
  activeVaultSession: VaultSession | null;

  composerText: string;
  selectedEngine: EngineKind;
  selectedAccountId: string;
  handoffMode: "focused" | "full";
  appSettings: AppSettings;
  codexConfigDefault: { model: string | null; effort: string | null };
  antigravityConfigDefault: { model: string | null; effort: string | null };
  modelsByEngine: Record<EngineKind, ModelOption[]>;
  modelsLoading: Record<EngineKind, boolean>;
  modelsError: Record<EngineKind, string | null>;
  selectedModelByEngine: Record<EngineKind, string>;
  selectedEffortByEngine: Record<EngineKind, string>;
  apiCommandsByEngine: Record<EngineKind, ChatCommand[]>;
  commandsLoading: Record<EngineKind, boolean>;

  timelines: Record<string, TimelineItem[]>;
  contextUsageByThread: Record<string, ContextUsage>;
  nativeToThread: Record<string, string>;
  runningThreads: Record<string, boolean>;

  terminalOpen: boolean;
  diffDrawerOpen: boolean;
  gitDiff: GitStatusSummary | null;
  statusBanner: string | null;

  init: () => Promise<void>;
  refreshQuotas: () => Promise<void>;
  refreshVault: () => Promise<void>;
  refreshGitDiff: () => Promise<void>;

  createProject: (input: {
    name: string;
    folders: string[];
    defaultEngine: EngineKind | null;
    defaultModel: string | null;
  }) => Promise<Project>;
  importProjects: (
    items: {
      name: string;
      folders: string[];
      defaultEngine?: EngineKind | null;
      defaultModel?: string | null;
    }[]
  ) => Promise<Project[]>;
  selectProject: (projectId: string) => void;
  selectThread: (threadId: string) => void;
  openVaultSession: (session: VaultSession) => Promise<void>;
  createNewThread: (
    projectId?: string | null,
    engineOverride?: EngineKind
  ) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;

  setComposerText: (text: string) => void;
  setSelectedEngine: (engine: EngineKind) => void;
  setSelectedModel: (engine: EngineKind, modelId: string) => void;
  setSelectedEffort: (engine: EngineKind, effort: string) => void;
  loadCodexModels: () => Promise<void>;
  loadCodexCommands: () => Promise<void>;
  loadAntigravityModels: () => Promise<void>;
  saveAppSettings: (settings: AppSettings) => Promise<void>;
  setHandoffMode: (mode: "focused" | "full") => void;
  toggleTerminal: () => void;
  setTerminalOpen: (open: boolean) => void;
  setDiffDrawerOpen: (open: boolean) => void;
  dismissBanner: () => void;

  sendMessage: (overrideText?: string) => Promise<void>;
  interruptActiveTurn: () => Promise<void>;
  resolveApproval: (
    threadId: string,
    itemId: string,
    procId: string,
    rpcId: unknown,
    decision: unknown,
    label: string,
    engine: EngineKind
  ) => Promise<void>;
}

function timelineToTranscript(items: TimelineItem[]): TranscriptMessage[] {
  const out: TranscriptMessage[] = [];
  for (const item of items) {
    if (item.kind === "user") {
      out.push({ role: "user", text: item.text, timestamp: null });
    } else if (item.kind === "agent_text") {
      out.push({ role: "assistant", text: item.text, timestamp: null });
    }
  }
  return out;
}

function transcriptToTimeline(
  msgs: TranscriptMessage[],
  engine: EngineKind,
  idPrefix: string
): TimelineItem[] {
  return msgs.map((m, idx) => {
    const parsedTs =
      m.timestamp !== null ? Date.parse(m.timestamp) : Number.NaN;
    const ts = Number.isFinite(parsedTs) ? parsedTs : idx;
    return m.role === "user"
      ? { kind: "user", id: `${idPrefix}-u-${idx}`, text: m.text, ts }
      : {
          kind: "agent_text",
          id: `${idPrefix}-a-${idx}`,
          engine,
          text: m.text,
          streaming: false,
          ts,
        };
  });
}

function normalizeLoadedTimeline(items: TimelineItem[]): TimelineItem[] {
  return items.map((item) => {
    if (item.kind === "agent_text" && item.streaming) {
      return { ...item, streaming: false };
    }
    if (
      (item.kind === "command" || item.kind === "file_change") &&
      item.status === "running"
    ) {
      return { ...item, status: "done" };
    }
    if (item.kind === "approval" && item.resolved === undefined) {
      return { ...item, resolved: "会话已重启（已失效）" };
    }
    return item;
  });
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => {
  const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const loadedTimelineIds = new Set<string>();
  const loadingTimelineIds = new Set<string>();

  const persistTimelineNow = (threadId: string) => {
    const existingTimer = persistTimers.get(threadId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      persistTimers.delete(threadId);
    }
    const items = get().timelines[threadId] ?? [];
    void ipc.threadsSaveTimeline(threadId, items).catch(() => {
      // Ignore persistence errors (e.g. thread deleted concurrently)
    });
  };

  const schedulePersistTimeline = (threadId: string, immediate = false) => {
    if (immediate) {
      persistTimelineNow(threadId);
      return;
    }
    const existingTimer = persistTimers.get(threadId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      persistTimers.delete(threadId);
      persistTimelineNow(threadId);
    }, 400);
    persistTimers.set(threadId, timer);
  };

  const loadThreadTimeline = async (threadId: string) => {
    if (loadedTimelineIds.has(threadId) || loadingTimelineIds.has(threadId)) {
      return;
    }
    if ((get().timelines[threadId]?.length ?? 0) > 0) {
      loadedTimelineIds.add(threadId);
      return;
    }
    loadingTimelineIds.add(threadId);
    try {
      const saved = await ipc.threadsGetTimeline(threadId);
      if (saved.length > 0) {
        const normalized = normalizeLoadedTimeline(saved);
        set((s) => {
          if ((s.timelines[threadId]?.length ?? 0) > 0) {
            return s;
          }
          return {
            timelines: {
              ...s.timelines,
              [threadId]: normalized,
            },
          };
        });
        loadedTimelineIds.add(threadId);
        return;
      }

      // Fallback for legacy threads created before timeline persistence:
      // hydrate from the native engine transcript on disk if available.
      const thread = get().threads.find((t) => t.id === threadId);
      if (thread !== undefined && thread.activeNativeId !== null) {
        const msgs =
          thread.activeEngine === "codex"
            ? await ipc.vaultReadCodexTranscript(thread.activeNativeId)
            : await ipc.vaultReadAgyTranscript(thread.activeNativeId);
        if (msgs.length > 0) {
          const hydrated = transcriptToTimeline(
            msgs,
            thread.activeEngine,
            "h"
          );
          set((s) => {
            if ((s.timelines[threadId]?.length ?? 0) > 0) {
              return s;
            }
            return {
              timelines: {
                ...s.timelines,
                [threadId]: hydrated,
              },
            };
          });
          void ipc.threadsSaveTimeline(threadId, hydrated).catch(() => {});
        }
      }
      loadedTimelineIds.add(threadId);
    } catch {
      // Allow retry on next selection if transient read fails
    } finally {
      loadingTimelineIds.delete(threadId);
    }
  };

  const patchByNative = (
    nativeId: string,
    updater: (prev: TimelineItem[]) => TimelineItem[]
  ) => {
    const state = get();
    const threadId = state.nativeToThread[nativeId] ?? state.activeThreadId;
    if (threadId === null) {
      return;
    }
    loadedTimelineIds.add(threadId);
    set((s) => ({
      timelines: {
        ...s.timelines,
        [threadId]: updater(s.timelines[threadId] ?? []),
      },
    }));
    schedulePersistTimeline(threadId, false);
  };

  const finishByNative = (nativeId: string) => {
    const state = get();
    const threadId = state.nativeToThread[nativeId] ?? state.activeThreadId;
    if (threadId === null) {
      return;
    }
    set((s) => ({
      runningThreads: { ...s.runningThreads, [threadId]: false },
    }));
    schedulePersistTimeline(threadId, true);
    void get().refreshGitDiff();
  };

  const errorByNative = (nativeId: string, message: string) => {
    patchByNative(nativeId, (prev) => [
      ...prev,
      { kind: "error", id: `err-${Date.now()}`, message, ts: Date.now() },
    ]);
    finishByNative(nativeId);
  };

  const updateContextByNative = (nativeId: string, usage: ContextUsage) => {
    const state = get();
    const threadId = state.nativeToThread[nativeId] ?? state.activeThreadId;
    if (threadId === null) {
      return;
    }
    set((s) => {
      const prev = s.contextUsageByThread[threadId];
      const resolvedWindow =
        usage.contextWindow > 0
          ? usage.contextWindow
          : (prev?.contextWindow ?? 0);
      return {
        contextUsageByThread: {
          ...s.contextUsageByThread,
          [threadId]: {
            ...usage,
            contextWindow: resolvedWindow,
          },
        },
      };
    });
  };

  codexAdapter.setCallbacks({
    onTimelinePatch: patchByNative,
    onTurnFinished: finishByNative,
    onError: errorByNative,
    onContextUsage: updateContextByNative,
    onCommandsChanged: () => {
      void get().loadCodexCommands();
    },
  });

  acpAdapter.setCallbacks({
    onTimelinePatch: patchByNative,
    onTurnFinished: finishByNative,
    onError: errorByNative,
    onContextUsage: updateContextByNative,
    onCommandsDiscovered: (discoveredCommands) => {
      set((s) => ({
        apiCommandsByEngine: {
          ...s.apiCommandsByEngine,
          antigravity: discoveredCommands,
        },
      }));
    },
    onModelsDiscovered: (discoveredModels) => {
      if (discoveredModels.length === 0) {
        return;
      }
      const latest = get();
      const resolved = resolveModelAndEffort(
        discoveredModels,
        latest.selectedModelByEngine.antigravity ||
          latest.appSettings.antigravityDefaultModel,
        latest.selectedEffortByEngine.antigravity ||
          latest.appSettings.antigravityDefaultEffort,
        latest.antigravityConfigDefault.model,
        latest.antigravityConfigDefault.effort
      );
      set((s) => ({
        modelsByEngine: {
          ...s.modelsByEngine,
          antigravity: discoveredModels,
        },
        modelsError: { ...s.modelsError, antigravity: null },
        selectedModelByEngine: {
          ...s.selectedModelByEngine,
          antigravity: resolved.modelId,
        },
        selectedEffortByEngine: {
          ...s.selectedEffortByEngine,
          antigravity: resolved.effort,
        },
      }));
    },
  });

  return {
    binaries: null,
    projects: [],
    threads: [],
    vaultSessions: [],
    accounts: [],
    quotas: [],

    selectedProjectId: null,
    activeThreadId: null,
    activeVaultSession: null,

    composerText: "",
    selectedEngine: "codex",
    selectedAccountId: "codex-default",
    handoffMode: "focused",
    appSettings: DEFAULT_APP_SETTINGS,
    codexConfigDefault: { model: null, effort: null },
    antigravityConfigDefault: { model: null, effort: null },
    modelsByEngine: {
      codex: [],
      antigravity: ANTIGRAVITY_DEFAULT_MODELS,
    },
    modelsLoading: {
      codex: false,
      antigravity: false,
    },
    modelsError: {
      codex: null,
      antigravity: null,
    },
    selectedModelByEngine: {
      codex: "",
      antigravity: "gemini-4-neon",
    },
    selectedEffortByEngine: {
      codex: "",
      antigravity: "medium",
    },
    apiCommandsByEngine: {
      codex: [],
      antigravity: [],
    },
    commandsLoading: {
      codex: false,
      antigravity: false,
    },

    timelines: {},
    contextUsageByThread: {},
    nativeToThread: {},
    runningThreads: {},

    terminalOpen: false,
    diffDrawerOpen: false,
    gitDiff: null,
    statusBanner: null,

    init: async () => {
      try {
        const [
          binaries,
          projects,
          threads,
          accounts,
          quotas,
          vaultSessions,
          appSettings,
        ] = await Promise.all([
          ipc.systemBinaries(),
          ipc.projectsList(),
          ipc.threadsList(),
          ipc.accountsList(),
          ipc.quotasReadCached(),
          ipc.vaultScan(120),
          ipc.settingsGet().catch(() => DEFAULT_APP_SETTINGS),
        ]);

        const normalizedSettings: AppSettings = {
          ...DEFAULT_APP_SETTINGS,
          ...appSettings,
          customCommands: Array.isArray(appSettings.customCommands)
            ? appSettings.customCommands
            : [],
        };

        const nativeToThread: Record<string, string> = {};
        for (const t of threads) {
          if (t.activeNativeId !== null) {
            nativeToThread[t.activeNativeId] = t.id;
          }
        }

        const firstProject = projects[0] ?? null;
        const firstThread = threads[0] ?? null;
        const initialEngine: EngineKind =
          firstThread?.activeEngine ?? normalizedSettings.defaultEngine;
        const initialAccountId =
          firstThread?.activeAccountId ??
          (initialEngine === "codex" ? "codex-default" : "antigravity-default");

        const agyResolved = resolveModelAndEffort(
          ANTIGRAVITY_DEFAULT_MODELS,
          normalizedSettings.antigravityDefaultModel,
          normalizedSettings.antigravityDefaultEffort,
          "gemini-4-neon",
          "medium"
        );

        set((s) => ({
          binaries,
          projects,
          threads,
          accounts,
          quotas,
          vaultSessions,
          appSettings: normalizedSettings,
          handoffMode: normalizedSettings.defaultHandoffMode,
          nativeToThread,
          selectedProjectId: firstThread?.projectId ?? firstProject?.id ?? null,
          activeThreadId: firstThread?.id ?? null,
          selectedEngine: initialEngine,
          selectedAccountId: initialAccountId,
          selectedModelByEngine: {
            ...s.selectedModelByEngine,
            antigravity: agyResolved.modelId,
          },
          selectedEffortByEngine: {
            ...s.selectedEffortByEngine,
            antigravity: agyResolved.effort,
          },
        }));

        if (firstThread !== null) {
          void loadThreadTimeline(firstThread.id);
        }
        if (firstProject !== null) {
          void get().refreshGitDiff();
        }
        if (binaries.codexPath !== null) {
          void get().loadCodexModels();
          void get().loadCodexCommands();
        }
        void get().loadAntigravityModels();
      } catch (err) {
        set({
          statusBanner: `初始化失败：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },

    refreshQuotas: async () => {
      try {
        const quotas = await ipc.quotasReadCached();
        set({ quotas });
      } catch {
        // Keep previous cached quotas on transient failure
      }
    },

    refreshVault: async () => {
      try {
        const vaultSessions = await ipc.vaultScan(120);
        set({ vaultSessions });
      } catch {
        // Keep existing vault list on failure
      }
    },

    refreshGitDiff: async () => {
      const state = get();
      const activeThread = state.threads.find(
        (t) => t.id === state.activeThreadId
      );
      const projId = activeThread?.projectId ?? state.selectedProjectId;
      const project = state.projects.find((p) => p.id === projId);
      if (project === undefined || project.rootPath.length === 0) {
        set({ gitDiff: null });
        return;
      }
      try {
        const gitDiff = await ipc.gitDiff(project.rootPath);
        set({ gitDiff });
      } catch {
        set({ gitDiff: null });
      }
    },

    createProject: async (input) => {
      const project = await ipc.projectsAdd({
        name: input.name,
        folders: input.folders,
        defaultEngine: input.defaultEngine,
        defaultModel: input.defaultModel,
      });
      const projects = await ipc.projectsList();
      set({ projects, selectedProjectId: project.id });
      if (project.defaultEngine !== null) {
        get().setSelectedEngine(project.defaultEngine);
        if (project.defaultModel !== null) {
          get().setSelectedModel(project.defaultEngine, project.defaultModel);
        }
      }
      await get().createNewThread(project.id);
      return project;
    },

    importProjects: async (items) => {
      if (items.length === 0) {
        return [];
      }
      const created: Project[] = [];
      for (const item of items) {
        const project = await ipc.projectsAdd({
          name: item.name,
          folders: item.folders,
          defaultEngine: item.defaultEngine ?? null,
          defaultModel: item.defaultModel ?? null,
        });
        created.push(project);
      }
      const projects = await ipc.projectsList();
      set((s) => ({
        projects,
        selectedProjectId:
          s.selectedProjectId ?? created[0]?.id ?? null,
      }));
      void get().refreshVault();
      return created;
    },

    selectProject: (projectId) => {
      const state = get();
      const project = state.projects.find((p) => p.id === projectId);
      const firstInProj = state.threads.find((t) => t.projectId === projectId);
      set({
        selectedProjectId: projectId,
        activeThreadId: firstInProj?.id ?? null,
        activeVaultSession: null,
      });
      if (firstInProj !== undefined) {
        void loadThreadTimeline(firstInProj.id);
      } else if (project?.defaultEngine !== null && project?.defaultEngine !== undefined) {
        get().setSelectedEngine(project.defaultEngine);
        if (project.defaultModel !== null) {
          get().setSelectedModel(project.defaultEngine, project.defaultModel);
        }
      }
      void get().refreshGitDiff();
      if (get().binaries?.codexPath !== null) {
        void get().loadCodexCommands();
      }
    },

    selectThread: (threadId) => {
      const state = get();
      const thread = state.threads.find((t) => t.id === threadId);
      if (thread === undefined) {
        return;
      }
      set({
        activeThreadId: thread.id,
        selectedProjectId: thread.projectId,
        activeVaultSession: null,
        selectedEngine: thread.activeEngine,
        selectedAccountId: thread.activeAccountId,
      });
      void loadThreadTimeline(thread.id);
      void get().refreshGitDiff();
    },

    openVaultSession: async (session) => {
      const accountId =
        session.engine === "codex" ? "codex-default" : "antigravity-default";
      set({
        activeVaultSession: session,
        activeThreadId: null,
        selectedEngine: session.engine,
        selectedAccountId: accountId,
      });
      const vaultKey = `vault:${session.nativeId}`;
      try {
        const msgs =
          session.engine === "codex"
            ? await ipc.vaultReadCodexTranscript(session.nativeId)
            : await ipc.vaultReadAgyTranscript(session.nativeId);
        const items = transcriptToTimeline(msgs, session.engine, "v");
        set((s) => ({ timelines: { ...s.timelines, [vaultKey]: items } }));
      } catch (err) {
        const label =
          session.engine === "codex" ? "Codex" : "Antigravity";
        set({
          statusBanner: `读取 ${label} 历史记录失败：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },

    createNewThread: async (projectId = null, engineOverride) => {
      const targetProjectId = projectId ?? null;
      const beforeState = get();
      const settings = beforeState.appSettings;

      // Start from global default settings (or explicit engine override)
      let nextEngine: EngineKind = engineOverride ?? settings.defaultEngine;
      const codexResolved = resolveModelAndEffort(
        beforeState.modelsByEngine.codex,
        settings.codexDefaultModel,
        settings.codexDefaultEffort,
        beforeState.codexConfigDefault.model,
        beforeState.codexConfigDefault.effort
      );
      const agyResolved = resolveModelAndEffort(
        beforeState.modelsByEngine.antigravity,
        settings.antigravityDefaultModel,
        settings.antigravityDefaultEffort,
        beforeState.antigravityConfigDefault.model ?? "gemini-4-neon",
        beforeState.antigravityConfigDefault.effort ?? "medium"
      );

      let nextCodexModel = codexResolved.modelId;
      let nextCodexEffort = codexResolved.effort;
      let nextAgyModel = agyResolved.modelId;
      let nextAgyEffort = agyResolved.effort;

      // Project-level default overrides global default when configured
      if (targetProjectId !== null) {
        const proj = beforeState.projects.find((p) => p.id === targetProjectId);
        if (proj?.defaultEngine !== null && proj?.defaultEngine !== undefined) {
          nextEngine = proj.defaultEngine;
          if (proj.defaultModel !== null && proj.defaultModel.length > 0) {
            if (proj.defaultEngine === "codex") {
              const projResolved = resolveModelAndEffort(
                beforeState.modelsByEngine.codex,
                proj.defaultModel,
                settings.codexDefaultEffort,
                beforeState.codexConfigDefault.model,
                beforeState.codexConfigDefault.effort
              );
              nextCodexModel = projResolved.modelId || proj.defaultModel;
              nextCodexEffort = projResolved.effort;
            } else {
              const projResolved = resolveModelAndEffort(
                beforeState.modelsByEngine.antigravity,
                proj.defaultModel,
                settings.antigravityDefaultEffort,
                beforeState.antigravityConfigDefault.model ?? "gemini-4-neon",
                beforeState.antigravityConfigDefault.effort ?? "medium"
              );
              nextAgyModel = projResolved.modelId || proj.defaultModel;
              nextAgyEffort = projResolved.effort;
            }
          }
        }
      }

      const nextAccountId =
        nextEngine === "codex" ? "codex-default" : "antigravity-default";

      set({
        selectedEngine: nextEngine,
        selectedAccountId: nextAccountId,
        handoffMode: settings.defaultHandoffMode,
        selectedModelByEngine: {
          codex: nextCodexModel,
          antigravity: nextAgyModel,
        },
        selectedEffortByEngine: {
          codex: nextCodexEffort,
          antigravity: nextAgyEffort,
        },
      });

      if (
        nextEngine === "codex" &&
        beforeState.modelsByEngine.codex.length === 0 &&
        !beforeState.modelsLoading.codex &&
        beforeState.binaries?.codexPath !== null
      ) {
        void get().loadCodexModels();
      }

      const [thread] = await ipc.threadsCreate(
        targetProjectId,
        "新对话",
        nextEngine,
        nextAccountId
      );
      const threads = await ipc.threadsList();
      set({
        threads,
        activeThreadId: thread.id,
        selectedProjectId: targetProjectId,
        activeVaultSession: null,
        statusBanner: null,
      });
      void get().refreshGitDiff();
    },

    deleteThread: async (threadId) => {
      const existingTimer = persistTimers.get(threadId);
      if (existingTimer !== undefined) {
        clearTimeout(existingTimer);
        persistTimers.delete(threadId);
      }
      loadedTimelineIds.delete(threadId);
      await ipc.threadsDelete(threadId);
      const threads = await ipc.threadsList();
      const state = get();
      const nextActive =
        state.activeThreadId === threadId
          ? (threads[0]?.id ?? null)
          : state.activeThreadId;
      set((s) => {
        const nextContext = { ...s.contextUsageByThread };
        delete nextContext[threadId];
        const nextTimelines = { ...s.timelines };
        delete nextTimelines[threadId];
        return {
          threads,
          activeThreadId: nextActive,
          contextUsageByThread: nextContext,
          timelines: nextTimelines,
        };
      });
      if (nextActive !== null && state.activeThreadId === threadId) {
        void loadThreadTimeline(nextActive);
      }
    },

    setComposerText: (text) => set({ composerText: text }),

    setSelectedEngine: (engine) => {
      const accountId =
        engine === "codex" ? "codex-default" : "antigravity-default";
      set({ selectedEngine: engine, selectedAccountId: accountId });
      const state = get();
      if (
        engine === "codex" &&
        state.modelsByEngine.codex.length === 0 &&
        !state.modelsLoading.codex &&
        state.binaries?.codexPath !== null
      ) {
        void get().loadCodexModels();
      }
    },

    setSelectedModel: (engine, modelId) => {
      const state = get();
      const models = state.modelsByEngine[engine];
      const chosen = models.find((m) => m.id === modelId);
      const currentEffort = state.selectedEffortByEngine[engine];
      const efforts = chosen?.supportedReasoningEfforts ?? [];
      let nextEffort = currentEffort;
      if (efforts.length === 0) {
        nextEffort = "";
      } else if (!efforts.some((e) => e.value === currentEffort)) {
        nextEffort =
          chosen?.defaultReasoningEffort ?? efforts[0]?.value ?? "";
      }
      set((s) => ({
        selectedModelByEngine: {
          ...s.selectedModelByEngine,
          [engine]: modelId,
        },
        selectedEffortByEngine: {
          ...s.selectedEffortByEngine,
          [engine]: nextEffort,
        },
      }));
    },

    setSelectedEffort: (engine, effort) => {
      set((s) => ({
        selectedEffortByEngine: {
          ...s.selectedEffortByEngine,
          [engine]: effort,
        },
      }));
    },

    loadCodexModels: async () => {
      const state = get();
      if (state.modelsLoading.codex) {
        return;
      }
      set((s) => ({
        modelsLoading: { ...s.modelsLoading, codex: true },
        modelsError: { ...s.modelsError, codex: null },
      }));
      try {
        const accountId =
          state.selectedEngine === "codex"
            ? state.selectedAccountId
            : "codex-default";
        const catalog = await codexAdapter.listModels(accountId);
        const latest = get();
        const currentModel = latest.selectedModelByEngine.codex;
        const currentEffort = latest.selectedEffortByEngine.codex;
        const settings = latest.appSettings;

        const preferredModel =
          currentModel.length > 0
            ? currentModel
            : settings.codexDefaultModel;
        const preferredEffort =
          currentEffort.length > 0
            ? currentEffort
            : settings.codexDefaultEffort;

        const resolved = resolveModelAndEffort(
          catalog.models,
          preferredModel,
          preferredEffort,
          catalog.configuredModel,
          catalog.configuredEffort
        );

        set((s) => ({
          codexConfigDefault: {
            model: catalog.configuredModel,
            effort: catalog.configuredEffort,
          },
          modelsByEngine: { ...s.modelsByEngine, codex: catalog.models },
          modelsLoading: { ...s.modelsLoading, codex: false },
          modelsError: {
            ...s.modelsError,
            codex:
              catalog.models.length === 0
                ? "Codex 未返回可用模型列表"
                : null,
          },
          selectedModelByEngine: {
            ...s.selectedModelByEngine,
            codex: resolved.modelId,
          },
          selectedEffortByEngine: {
            ...s.selectedEffortByEngine,
            codex: resolved.effort,
          },
        }));
      } catch (err) {
        set((s) => ({
          modelsLoading: { ...s.modelsLoading, codex: false },
          modelsError: {
            ...s.modelsError,
            codex:
              err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },

    loadCodexCommands: async () => {
      const state = get();
      if (state.commandsLoading.codex || state.binaries?.codexPath === null) {
        return;
      }
      set((s) => ({
        commandsLoading: { ...s.commandsLoading, codex: true },
      }));
      try {
        const accountId =
          state.selectedEngine === "codex"
            ? state.selectedAccountId
            : "codex-default";
        const activeThread = state.threads.find(
          (t) => t.id === state.activeThreadId
        );
        const projId = activeThread?.projectId ?? state.selectedProjectId;
        const project = state.projects.find((p) => p.id === projId);
        const cwd =
          project !== undefined && project.rootPath.length > 0
            ? project.rootPath
            : undefined;
        const commands = await codexAdapter.listCommands(accountId, cwd);
        set((s) => ({
          apiCommandsByEngine: {
            ...s.apiCommandsByEngine,
            codex: commands,
          },
          commandsLoading: { ...s.commandsLoading, codex: false },
        }));
      } catch {
        set((s) => ({
          commandsLoading: { ...s.commandsLoading, codex: false },
        }));
      }
    },

    loadAntigravityModels: async () => {
      const state = get();
      if (state.modelsLoading.antigravity) {
        return;
      }
      set((s) => ({
        modelsLoading: { ...s.modelsLoading, antigravity: true },
        modelsError: { ...s.modelsError, antigravity: null },
      }));
      try {
        const catalog = await ipc.antigravityListModels();
        const models =
          catalog.models.length > 0
            ? catalog.models
            : ANTIGRAVITY_DEFAULT_MODELS;
        const latest = get();
        const currentModel = latest.selectedModelByEngine.antigravity;
        const currentEffort = latest.selectedEffortByEngine.antigravity;
        const settings = latest.appSettings;

        const preferredModel =
          currentModel.length > 0
            ? currentModel
            : settings.antigravityDefaultModel;
        const preferredEffort =
          currentEffort.length > 0
            ? currentEffort
            : settings.antigravityDefaultEffort;

        const resolved = resolveModelAndEffort(
          models,
          preferredModel,
          preferredEffort,
          catalog.configuredModel ?? "gemini-4-neon",
          catalog.configuredEffort ?? "medium"
        );

        set((s) => ({
          antigravityConfigDefault: {
            model: catalog.configuredModel,
            effort: catalog.configuredEffort,
          },
          modelsByEngine: { ...s.modelsByEngine, antigravity: models },
          modelsLoading: { ...s.modelsLoading, antigravity: false },
          modelsError: { ...s.modelsError, antigravity: null },
          selectedModelByEngine: {
            ...s.selectedModelByEngine,
            antigravity: resolved.modelId,
          },
          selectedEffortByEngine: {
            ...s.selectedEffortByEngine,
            antigravity: resolved.effort,
          },
        }));
      } catch (err) {
        set((s) => ({
          modelsLoading: { ...s.modelsLoading, antigravity: false },
          modelsError: {
            ...s.modelsError,
            antigravity: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },

    saveAppSettings: async (nextSettings) => {
      const saved = await ipc.settingsSave(nextSettings);
      const state = get();
      const activeThread = state.threads.find(
        (t) => t.id === state.activeThreadId
      );
      const isBlankNewSession =
        state.activeVaultSession === null &&
        (activeThread === undefined ||
          ((state.timelines[activeThread.id]?.length ?? 0) === 0 &&
            activeThread.activeNativeId === null));

      if (isBlankNewSession) {
        const codexResolved = resolveModelAndEffort(
          state.modelsByEngine.codex,
          saved.codexDefaultModel,
          saved.codexDefaultEffort,
          state.codexConfigDefault.model,
          state.codexConfigDefault.effort
        );
        const agyResolved = resolveModelAndEffort(
          state.modelsByEngine.antigravity,
          saved.antigravityDefaultModel,
          saved.antigravityDefaultEffort,
          state.antigravityConfigDefault.model ?? "gemini-4-neon",
          state.antigravityConfigDefault.effort ?? "medium"
        );
        const nextAccountId =
          saved.defaultEngine === "codex"
            ? "codex-default"
            : "antigravity-default";

        set({
          appSettings: saved,
          selectedEngine: saved.defaultEngine,
          selectedAccountId: nextAccountId,
          handoffMode: saved.defaultHandoffMode,
          selectedModelByEngine: {
            codex: codexResolved.modelId,
            antigravity: agyResolved.modelId,
          },
          selectedEffortByEngine: {
            codex: codexResolved.effort,
            antigravity: agyResolved.effort,
          },
        });
      } else {
        set({
          appSettings: saved,
          handoffMode: saved.defaultHandoffMode,
        });
      }
    },

    setHandoffMode: (mode) => set({ handoffMode: mode }),

    toggleTerminal: () => set((s) => ({ terminalOpen: !s.terminalOpen })),

    setTerminalOpen: (isOpen) => set({ terminalOpen: isOpen }),

    setDiffDrawerOpen: (isOpen) => {
      set({ diffDrawerOpen: isOpen });
      if (isOpen) {
        void get().refreshGitDiff();
      }
    },

    dismissBanner: () => set({ statusBanner: null }),

    sendMessage: async (overrideText?: string) => {
      const state = get();
      const rawText = overrideText ?? state.composerText;
      const text = rawText.trim();
      if (text.length === 0) {
        return;
      }

      const availableCommands = mergeChatCommands(
        state.selectedEngine,
        state.apiCommandsByEngine[state.selectedEngine],
        state.appSettings.customCommands
      );
      const parsedSlash = parseSlashInput(text);
      const matchedCommand =
        parsedSlash !== null
          ? availableCommands.find((c) => c.name === parsedSlash.name)
          : undefined;

      // Local client commands that do not need an LLM turn
      if (matchedCommand?.builtinAction === "new") {
        set({ composerText: "" });
        await get().createNewThread(state.selectedProjectId);
        return;
      }
      if (matchedCommand?.builtinAction === "clear") {
        set((s) => ({
          composerText: "",
          timelines:
            s.activeThreadId !== null
              ? {
                  ...s.timelines,
                  [s.activeThreadId]: [
                    {
                      kind: "notice",
                      id: `clear-${Date.now()}`,
                      message: "已清空当前对话视图",
                      ts: Date.now(),
                    },
                  ],
                }
              : s.timelines,
        }));
        if (state.activeThreadId !== null) {
          loadedTimelineIds.add(state.activeThreadId);
          schedulePersistTimeline(state.activeThreadId, true);
        }
        return;
      }

      // Compute outbound prompt text (while keeping concise `text` in user bubble)
      let outboundText = text;
      const slashArgs = parsedSlash?.args ?? "";
      if (matchedCommand !== undefined) {
        if (matchedCommand.source === "custom" && matchedCommand.prompt !== undefined) {
          outboundText = expandCommandPrompt(matchedCommand.prompt, slashArgs);
        } else if (
          matchedCommand.source === "api" &&
          state.selectedEngine === "codex"
        ) {
          outboundText =
            slashArgs.length > 0
              ? `$${matchedCommand.name} ${slashArgs}`
              : `$${matchedCommand.name}`;
        } else if (
          matchedCommand.source === "api" &&
          state.selectedEngine === "antigravity"
        ) {
          outboundText =
            slashArgs.length > 0
              ? `/${matchedCommand.name} ${slashArgs}`
              : `/${matchedCommand.name}`;
        } else if (matchedCommand.prompt !== undefined) {
          outboundText = expandCommandPrompt(matchedCommand.prompt, slashArgs);
        }
      }

      // Native Codex /compact shortcut when there is no active native thread yet
      if (
        matchedCommand?.builtinAction === "compact" &&
        state.selectedEngine === "codex" &&
        slashArgs.length === 0
      ) {
        const currentActiveThread = state.threads.find(
          (t) => t.id === state.activeThreadId
        );
        if (
          state.activeVaultSession === null &&
          (currentActiveThread === undefined ||
            currentActiveThread.activeNativeId === null)
        ) {
          set((s) => ({
            composerText: "",
            statusBanner: "当前对话尚未产生上下文，暂不需要压缩。",
            timelines:
              s.activeThreadId !== null
                ? {
                    ...s.timelines,
                    [s.activeThreadId]: [
                      ...(s.timelines[s.activeThreadId] ?? []),
                      {
                        kind: "notice",
                        id: `compact-empty-${Date.now()}`,
                        message: "当前对话尚未产生上下文，暂不需要压缩。",
                        ts: Date.now(),
                      },
                    ],
                  }
                : s.timelines,
          }));
          return;
        }
      }

      // Promote native vault session or create a new thread if none is active
      let threadId = state.activeThreadId;
      let promotedFromVault = false;
      let vaultSourceEngine: EngineKind | null = null;

      if (threadId === null && state.activeVaultSession !== null) {
        const vault = state.activeVaultSession;
        const vaultKey = `vault:${vault.nativeId}`;
        const vaultItems = state.timelines[vaultKey] ?? [];
        const canNativeResume =
          vault.engine === "codex" && state.selectedEngine === "codex";

        const [thread] = await ipc.threadsCreate(
          state.selectedProjectId,
          vault.title,
          vault.engine,
          vault.engine === "codex" ? "codex-default" : "antigravity-default",
          canNativeResume ? vault.nativeId : undefined
        );
        const threads = await ipc.threadsList();
        threadId = thread.id;
        promotedFromVault = true;
        vaultSourceEngine = vault.engine;

        loadedTimelineIds.add(thread.id);
        set((s) => ({
          threads,
          activeThreadId: thread.id,
          activeVaultSession: null,
          statusBanner: null,
          timelines: {
            ...s.timelines,
            [thread.id]: vaultItems,
          },
        }));
        schedulePersistTimeline(thread.id, true);
        void get().refreshGitDiff();
      } else if (threadId === null) {
        await get().createNewThread(state.selectedProjectId);
        threadId = get().activeThreadId;
      }
      if (threadId === null) {
        return;
      }

      const currentThread = get().threads.find((t) => t.id === threadId);
      if (currentThread === undefined) {
        return;
      }
      const project =
        currentThread.projectId !== null
          ? get().projects.find((p) => p.id === currentThread.projectId)
          : undefined;
      const effectiveCwd =
        project !== undefined && project.rootPath.length > 0
          ? project.rootPath
          : (get().binaries?.homeDir ?? "/");

      const targetEngine = state.selectedEngine;
      const targetAccountId = state.selectedAccountId;
      const existingTimeline = get().timelines[threadId] ?? [];

      loadedTimelineIds.add(threadId);
      set((s) => ({
        composerText: "",
        runningThreads: { ...s.runningThreads, [threadId]: true },
        timelines: {
          ...s.timelines,
          [threadId]: [
            ...(s.timelines[threadId] ?? []),
            { kind: "user", id: `u-${Date.now()}`, text, ts: Date.now() },
          ],
        },
      }));
      schedulePersistTimeline(threadId, true);

      try {
        // Check if we need a handoff snapshot (mid-thread engine switch or continuing an imported vault history without native resume)
        let handoffPreamble: string | undefined;
        let handoffSnapshotPath: string | undefined;
        let nativeId = currentThread.activeNativeId;

        const isEngineSwitch =
          existingTimeline.length > 0 &&
          currentThread.activeEngine !== targetEngine;
        const needsVaultHandoff =
          promotedFromVault &&
          existingTimeline.length > 0 &&
          nativeId === null;

        if (isEngineSwitch || needsVaultHandoff) {
          const fromEngine = vaultSourceEngine ?? currentThread.activeEngine;
          const seg = await ipc.threadsAddSegment(
            threadId,
            targetEngine,
            targetAccountId
          );
          const handoff = await ipc.handoffCreate({
            threadId,
            segmentId: seg.id,
            title: currentThread.title,
            fromEngine,
            cwd: effectiveCwd,
            mode: state.handoffMode,
            messages: timelineToTranscript(existingTimeline),
          });
          handoffPreamble = handoff.preamble;
          handoffSnapshotPath = handoff.snapshotPath;
          nativeId = null;

          set((s) => ({
            timelines: {
              ...s.timelines,
              [threadId]: [
                ...(s.timelines[threadId] ?? []),
                {
                  kind: "handoff",
                  id: `handoff-${Date.now()}`,
                  fromEngine,
                  toEngine: targetEngine,
                  mode: state.handoffMode,
                  snapshotPath: handoff.snapshotPath,
                  ts: Date.now(),
                },
              ],
            },
          }));
          schedulePersistTimeline(threadId, true);
        }

        const derivedTitle =
          currentThread.title === "新对话"
            ? text.slice(0, 32)
            : undefined;

        const rawModel = state.selectedModelByEngine[targetEngine];
        const activeModel = rawModel.length > 0 ? rawModel : null;
        const rawEffort = state.selectedEffortByEngine[targetEngine];
        const activeEffort = rawEffort.length > 0 ? rawEffort : null;

        if (targetEngine === "codex") {
          const useNativeCompact =
            matchedCommand?.builtinAction === "compact" &&
            slashArgs.length === 0 &&
            nativeId !== null;
          const useNativeReview = matchedCommand?.builtinAction === "review";

          if (nativeId === null) {
            nativeId = await codexAdapter.startThread(
              targetAccountId,
              effectiveCwd,
              handoffPreamble,
              activeModel
            );
            await ipc.threadsUpdateNative(threadId, nativeId, derivedTitle);
          } else {
            await codexAdapter.resumeThread(
              targetAccountId,
              nativeId,
              effectiveCwd
            );
          }

          set((s) => ({
            nativeToThread: { ...s.nativeToThread, [nativeId as string]: threadId },
          }));
          const updatedThreads = await ipc.threadsList();
          set({ threads: updatedThreads });

          if (useNativeCompact) {
            await codexAdapter.compactThread(targetAccountId, nativeId);
          } else if (useNativeReview) {
            await codexAdapter.startReview(
              targetAccountId,
              nativeId,
              slashArgs.length > 0 ? slashArgs : undefined
            );
          } else {
            await codexAdapter.sendTurn(
              targetAccountId,
              nativeId,
              outboundText,
              effectiveCwd,
              activeModel,
              activeEffort
            );
          }
        } else {
          // Antigravity: prefer agy acp if installed; fallback to Hub CreateConversation
          const hasAgy = get().binaries?.agyPath !== null;
          if (hasAgy) {
            if (nativeId === null) {
              nativeId = await acpAdapter.startSession(
                targetAccountId,
                effectiveCwd
              );
              await ipc.threadsUpdateNative(threadId, nativeId, derivedTitle);
            }
            if (activeModel !== null) {
              await acpAdapter.setModel(
                targetAccountId,
                nativeId,
                activeModel,
                activeEffort
              );
            }
            set((s) => ({
              nativeToThread: {
                ...s.nativeToThread,
                [nativeId as string]: threadId,
              },
            }));
            const updatedThreads = await ipc.threadsList();
            set({ threads: updatedThreads });

            const fullPrompt =
              handoffPreamble !== undefined
                ? `${handoffPreamble}\n\n${outboundText}`
                : outboundText;
            await acpAdapter.sendPrompt(
              targetAccountId,
              nativeId,
              fullPrompt,
              state.handoffMode === "full" ? handoffSnapshotPath : undefined
            );
          } else if (get().binaries?.antigravityHubAvailable === true) {
            const fullPrompt =
              handoffPreamble !== undefined
                ? `${handoffPreamble}\n\n${outboundText}`
                : outboundText;
            const resolvedHubModel = resolveAntigravityModelSlug(
              get().modelsByEngine.antigravity,
              activeModel,
              activeEffort
            );
            const conv = await ipc.hubCreateConversation(
              fullPrompt,
              derivedTitle ?? currentThread.title,
              resolvedHubModel ?? undefined
            );
            await ipc.threadsUpdateNative(threadId, conv.id, derivedTitle);
            const updatedThreads = await ipc.threadsList();
            set((s) => ({
              threads: updatedThreads,
              runningThreads: { ...s.runningThreads, [threadId]: false },
              timelines: {
                ...s.timelines,
                [threadId]: [
                  ...(s.timelines[threadId] ?? []),
                  {
                    kind: "agent_text",
                    id: `hub-${Date.now()}`,
                    engine: "antigravity",
                    text: `已通过 Antigravity Hub 创建并派发任务（会话 ID：${conv.id}）。\n\n提示：本机尚未安装 \`agy\` CLI，因此当前使用桌面端 Hub 派发；安装 \`agy\` 后可在 Latch 内实时流式交互。`,
                    streaming: false,
                    ts: Date.now(),
                  },
                ],
              },
            }));
            schedulePersistTimeline(threadId, true);
          } else {
            throw new Error(
              "未检测到 agy CLI，且 Antigravity 桌面端 Hub 未运行。请先安装 agy 或打开 Antigravity 桌面端。"
            );
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set((s) => ({
          runningThreads: { ...s.runningThreads, [threadId]: false },
          timelines: {
            ...s.timelines,
            [threadId]: [
              ...(s.timelines[threadId] ?? []),
              { kind: "error", id: `err-${Date.now()}`, message, ts: Date.now() },
            ],
          },
        }));
        schedulePersistTimeline(threadId, true);
      }
    },

    interruptActiveTurn: async () => {
      const state = get();
      if (state.activeThreadId === null) {
        return;
      }
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      if (thread === undefined || thread.activeNativeId === null) {
        return;
      }
      try {
        if (thread.activeEngine === "codex") {
          await codexAdapter.interruptTurn(
            thread.activeAccountId,
            thread.activeNativeId
          );
        } else {
          await acpAdapter.cancel(thread.activeAccountId, thread.activeNativeId);
        }
      } finally {
        set((s) => ({
          runningThreads: { ...s.runningThreads, [thread.id]: false },
        }));
      }
    },

    resolveApproval: async (
      threadId,
      itemId,
      procId,
      rpcId,
      decision,
      label,
      engine
    ) => {
      if (engine === "codex") {
        await codexAdapter.respondApproval(procId, rpcId, decision);
      } else {
        await acpAdapter.respondPermission(procId, rpcId, String(decision));
      }
      set((s) => ({
        timelines: {
          ...s.timelines,
          [threadId]: (s.timelines[threadId] ?? []).map((item) =>
            item.id === itemId && item.kind === "approval"
              ? { ...item, resolved: label }
              : item
          ),
        },
      }));
      schedulePersistTimeline(threadId, true);
    },
  };
});
