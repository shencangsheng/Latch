import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AccountQuotaView,
  AccountRecord,
  AppSettings,
  BinaryStatus,
  GitStatusSummary,
  HandoffResult,
  ModelOption,
  NativeProjectCandidate,
  Project,
  SegmentRecord,
  ThreadRecord,
  TimelineItem,
  TranscriptMessage,
  VaultSession,
} from "../types";

export interface AntigravityModelCatalog {
  source: string;
  models: ModelOption[];
  configuredModel: string | null;
  configuredEffort: string | null;
}

export interface RpcNotificationEvent {
  procId: string;
  method: string;
  params: Record<string, unknown>;
}

export interface RpcServerRequestEvent {
  procId: string;
  rpcId: unknown;
  method: string;
  params: Record<string, unknown>;
}

export interface RpcExitEvent {
  procId: string;
  code: number | null;
}

export interface PtyDataEvent {
  ptyId: string;
  dataBase64: string;
}

export interface PtyExitEvent {
  ptyId: string;
}

export interface HubConversation {
  id: string;
  title: string;
  runState: string;
  updateTime: string | null;
  projectId: string | null;
}

export const ipc = {
  systemBinaries: () => invoke<BinaryStatus>("system_binaries"),

  engineSpawn: (kind: "codex" | "acp", accountId: string) =>
    invoke<string>("engine_spawn", { kind, accountId }),

  engineRequest: <T = unknown>(
    procId: string,
    method: string,
    params: Record<string, unknown> = {}
  ) => invoke<T>("engine_request", { procId, method, params }),

  engineNotify: (
    procId: string,
    method: string,
    params?: Record<string, unknown>
  ) => invoke<void>("engine_notify", { procId, method, params: params ?? null }),

  engineRespond: (
    procId: string,
    rpcId: unknown,
    result?: unknown,
    error?: unknown
  ) =>
    invoke<void>("engine_respond", {
      procId,
      rpcId,
      result: result ?? null,
      error: error ?? null,
    }),

  engineKill: (procId: string) => invoke<void>("engine_kill", { procId }),

  accountsList: () => invoke<AccountRecord[]>("accounts_list"),
  quotasReadCached: () => invoke<AccountQuotaView[]>("quotas_read_cached"),

  projectsList: () => invoke<Project[]>("projects_list"),
  projectsAdd: (args: {
    name?: string;
    folders: string[];
    defaultEngine?: string | null;
    defaultModel?: string | null;
  }) =>
    invoke<Project>("projects_add", {
      name: args.name ?? null,
      folders: args.folders,
      defaultEngine: args.defaultEngine ?? null,
      defaultModel: args.defaultModel ?? null,
    }),
  projectsRemove: (projectId: string) =>
    invoke<void>("projects_remove", { projectId }),
  validateDirectories: (paths: string[]) =>
    invoke<string[]>("validate_directories", { paths }),

  threadsList: (projectId?: string) =>
    invoke<ThreadRecord[]>("threads_list", { projectId: projectId ?? null }),
  threadsCreate: (
    projectId: string | null,
    title: string,
    engine: string,
    accountId: string,
    nativeId?: string
  ) =>
    invoke<[ThreadRecord, SegmentRecord]>("threads_create", {
      projectId,
      title,
      engine,
      accountId,
      nativeId: nativeId ?? null,
    }),
  threadsUpdateNative: (threadId: string, nativeId: string, title?: string) =>
    invoke<void>("threads_update_native", {
      threadId,
      nativeId,
      title: title ?? null,
    }),
  threadsAddSegment: (
    threadId: string,
    engine: string,
    accountId: string,
    nativeId?: string
  ) =>
    invoke<SegmentRecord>("threads_add_segment", {
      threadId,
      engine,
      accountId,
      nativeId: nativeId ?? null,
    }),
  threadsDelete: (threadId: string) =>
    invoke<void>("threads_delete", { threadId }),
  threadsGetTimeline: (threadId: string) =>
    invoke<TimelineItem[]>("threads_get_timeline", { threadId }),
  threadsSaveTimeline: (threadId: string, items: TimelineItem[]) =>
    invoke<void>("threads_save_timeline", { threadId, items }),

  vaultScan: (limit = 40) => invoke<VaultSession[]>("vault_scan", { limit }),
  vaultScanProjects: () =>
    invoke<NativeProjectCandidate[]>("vault_scan_projects"),
  vaultReadAgyTranscript: (conversationId: string) =>
    invoke<TranscriptMessage[]>("vault_read_agy_transcript", {
      conversationId,
    }),
  vaultReadCodexTranscript: (threadId: string) =>
    invoke<TranscriptMessage[]>("vault_read_codex_transcript", {
      threadId,
    }),

  hubCreateConversation: (prompt: string, title?: string, model?: string) =>
    invoke<HubConversation>("hub_create_conversation", {
      prompt,
      title: title ?? null,
      model: model ?? null,
    }),

  antigravityListModels: () =>
    invoke<AntigravityModelCatalog>("antigravity_list_models"),

  handoffCreate: (args: {
    threadId: string;
    segmentId: string;
    title: string;
    fromEngine: string;
    cwd: string;
    mode: "focused" | "full";
    messages: TranscriptMessage[];
  }) => invoke<HandoffResult>("handoff_create", args),

  ptyOpen: (cwd: string, cols: number, rows: number) =>
    invoke<string>("pty_open", { cwd, cols, rows }),
  ptyWrite: (ptyId: string, data: string) =>
    invoke<void>("pty_write", { ptyId, data }),
  ptyResize: (ptyId: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { ptyId, cols, rows }),
  ptyClose: (ptyId: string) => invoke<void>("pty_close", { ptyId }),

  gitDiff: (cwd: string) => invoke<GitStatusSummary>("git_diff", { cwd }),

  settingsGet: () => invoke<AppSettings>("settings_get"),
  settingsSave: (settings: AppSettings) =>
    invoke<AppSettings>("settings_save", { settings }),

  onEngineNotify: (
    procId: string,
    cb: (event: RpcNotificationEvent) => void
  ): Promise<UnlistenFn> =>
    listen<RpcNotificationEvent>(`engine://${procId}/notify`, (e) =>
      cb(e.payload)
    ),

  onEngineServerRequest: (
    procId: string,
    cb: (event: RpcServerRequestEvent) => void
  ): Promise<UnlistenFn> =>
    listen<RpcServerRequestEvent>(`engine://${procId}/server-request`, (e) =>
      cb(e.payload)
    ),

  onEngineExit: (
    procId: string,
    cb: (event: RpcExitEvent) => void
  ): Promise<UnlistenFn> =>
    listen<RpcExitEvent>(`engine://${procId}/exit`, (e) => cb(e.payload)),

  onPtyData: (
    ptyId: string,
    cb: (event: PtyDataEvent) => void
  ): Promise<UnlistenFn> =>
    listen<PtyDataEvent>(`pty://${ptyId}/data`, (e) => cb(e.payload)),

  onPtyExit: (
    ptyId: string,
    cb: (event: PtyExitEvent) => void
  ): Promise<UnlistenFn> =>
    listen<PtyExitEvent>(`pty://${ptyId}/exit`, (e) => cb(e.payload)),
};
