export type EngineKind = "codex" | "antigravity";

export type ChatCommandEngineScope = "all" | EngineKind;

export type ChatCommandSource = "builtin" | "api" | "custom";

export type BuiltinCommandAction =
  | "compact"
  | "review"
  | "new"
  | "clear"
  | "plan"
  | "explain"
  | "fix";

export interface CustomChatCommand {
  id: string;
  name: string;
  description: string;
  prompt: string;
  engine: ChatCommandEngineScope;
}

export interface ChatCommand {
  id: string;
  name: string;
  description: string;
  source: ChatCommandSource;
  engine: ChatCommandEngineScope;
  inputHint?: string;
  builtinAction?: BuiltinCommandAction;
  prompt?: string;
}

export interface AppSettings {
  defaultEngine: EngineKind;
  codexDefaultModel: string | null;
  codexDefaultEffort: string | null;
  antigravityDefaultModel: string | null;
  antigravityDefaultEffort: string | null;
  defaultHandoffMode: "focused" | "full";
  customCommands: CustomChatCommand[];
}

export interface ReasoningEffortOption {
  value: string;
  label: string;
  description?: string;
}

export interface ModelOption {
  id: string;
  displayName: string;
  description?: string;
  isDefault?: boolean;
  defaultReasoningEffort: string | null;
  supportedReasoningEfforts: ReasoningEffortOption[];
}

export interface Project {
  id: string;
  rootPath: string;
  folders: string[];
  name: string;
  defaultEngine: EngineKind | null;
  defaultModel: string | null;
  createdAt: number;
}

export interface ThreadRecord {
  id: string;
  projectId: string | null;
  worktreeId: string | null;
  title: string;
  updatedAt: number;
  activeEngine: EngineKind;
  activeAccountId: string;
  activeNativeId: string | null;
}

export interface SegmentRecord {
  id: string;
  threadId: string;
  seq: number;
  engine: EngineKind;
  accountId: string;
  nativeId: string | null;
  status: string;
  createdAt: number;
}

export interface AccountRecord {
  id: string;
  engine: EngineKind;
  label: string;
  homeDir: string | null;
  authKind: string;
  isDefault: boolean;
}

export interface QuotaWindowView {
  label: string;
  remainingPercent: number | null;
  resetAt: number | null;
}

export interface QuotaGroupView {
  name: string;
  windows: QuotaWindowView[];
}

export interface AccountQuotaView {
  id: string;
  engine: EngineKind;
  label: string;
  planType: string | null;
  authStatus: string | null;
  source: string;
  groups: QuotaGroupView[];
  updatedAt: number | null;
  note: string | null;
}

export interface VaultSession {
  engine: EngineKind;
  nativeId: string;
  title: string;
  cwd: string | null;
  updatedAt: number;
  source: string;
}

export interface NativeProjectCandidate {
  source: EngineKind;
  nativeId: string;
  name: string;
  folders: string[];
  updatedAt: number;
  conversationCount: number;
}

export interface TranscriptMessage {
  role: "user" | "assistant";
  text: string;
  timestamp: string | null;
}

export interface BinaryStatus {
  codexPath: string | null;
  agyPath: string | null;
  antigravityHubAvailable: boolean;
  homeDir: string;
}

export interface GitFileDiff {
  path: string;
  added: number;
  removed: number;
  patch: string;
}

export interface GitStatusSummary {
  branch: string | null;
  totalAdded: number;
  totalRemoved: number;
  files: GitFileDiff[];
}

export interface HandoffResult {
  snapshotPath: string;
  preamble: string;
}

export interface ContextUsage {
  usedTokens: number;
  contextWindow: number;
  totalTokens?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  source: "engine" | "estimated";
  updatedAt: number;
}

export type ItemStatus = "running" | "done" | "error";

export interface ApprovalOption {
  id: string;
  label: string;
  decision: unknown;
}

export type TimelineItem =
  | { kind: "user"; id: string; text: string; ts: number }
  | {
      kind: "agent_text";
      id: string;
      engine: EngineKind;
      text: string;
      streaming: boolean;
      ts: number;
    }
  | { kind: "reasoning"; id: string; summary: string; ts: number }
  | {
      kind: "plan";
      id: string;
      steps: { title: string; status: "pending" | "in_progress" | "done" }[];
      ts: number;
    }
  | {
      kind: "command";
      id: string;
      cmd: string;
      output: string;
      exitCode?: number;
      status: ItemStatus;
      ts: number;
    }
  | {
      kind: "file_change";
      id: string;
      files: { path: string; added?: number; removed?: number }[];
      patch?: string;
      status: ItemStatus;
      ts: number;
    }
  | {
      kind: "approval";
      id: string;
      rpcId: unknown;
      procId: string;
      method: string;
      prompt: string;
      options: ApprovalOption[];
      resolved?: string;
      ts: number;
    }
  | {
      kind: "handoff";
      id: string;
      fromEngine: EngineKind;
      toEngine: EngineKind;
      mode: "focused" | "full";
      snapshotPath: string;
      ts: number;
    }
  | {
      kind: "notice";
      id: string;
      message: string;
      ts: number;
    }
  | { kind: "error"; id: string; message: string; ts: number };
