import type { UnlistenFn } from "@tauri-apps/api/event";
import { ipc, type RpcNotificationEvent, type RpcServerRequestEvent } from "../../lib/ipc";
import type {
  ChatCommand,
  ContextUsage,
  ModelOption,
  ReasoningEffortOption,
  TimelineItem,
} from "../../types";

const EFFORT_LABELS: Record<string, string> = {
  none: "无 (None)",
  minimal: "极低 (Minimal)",
  low: "低 (Low)",
  medium: "中 (Medium)",
  high: "高 (High)",
  xhigh: "超高 (XHigh)",
  max: "最大 (Max)",
  ultra: "极致 (Ultra)",
  persistent: "持久 (Persistent)",
};

function formatEffortLabel(value: string): string {
  return EFFORT_LABELS[value] ?? value;
}

function parseModelVersion(text: string): number[] | null {
  const match = text.match(/\d+(?:\.\d+)*/);
  if (match === null) {
    return null;
  }
  return match[0].split(".").map((part) => Number.parseInt(part, 10));
}

function compareVersionsDesc(a: number[] | null, b: number[] | null): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va !== vb) {
      return vb - va;
    }
  }
  return 0;
}

function isCustomRoutedModel(model: ModelOption): boolean {
  const desc = model.description?.trim().toLowerCase() ?? "";
  return desc.startsWith("custom model");
}

function sortCodexModels(models: ModelOption[]): ModelOption[] {
  return models
    .map((model, index) => ({
      model,
      index,
      version: parseModelVersion(model.id) ?? parseModelVersion(model.displayName),
      isCustom: isCustomRoutedModel(model),
    }))
    .sort((a, b) => {
      // 1. Default model first
      const aDef = a.model.isDefault === true ? 0 : 1;
      const bDef = b.model.isDefault === true ? 0 : 1;
      if (aDef !== bDef) {
        return aDef - bDef;
      }

      // 2. Higher version first (e.g. 6.3 > 6.2 > 6.1 > 6 > 5.6 > 5.5)
      const verCmp = compareVersionsDesc(a.version, b.version);
      if (verCmp !== 0) {
        return verCmp;
      }

      // 3. Official/built-in models before custom routed models within the same version
      if (a.isCustom !== b.isCustom) {
        return a.isCustom ? 1 : -1;
      }

      // 4. Preserve original priority order returned by Codex
      return a.index - b.index;
    })
    .map((entry) => entry.model);
}

export interface CodexModelCatalog {
  models: ModelOption[];
  configuredModel: string | null;
  configuredEffort: string | null;
}

export interface CodexCallbacks {
  onTimelinePatch: (
    nativeThreadId: string,
    updater: (prev: TimelineItem[]) => TimelineItem[]
  ) => void;
  onTurnFinished: (nativeThreadId: string) => void;
  onError: (nativeThreadId: string, message: string) => void;
  onCommandsChanged?: () => void;
  onContextUsage?: (nativeThreadId: string, usage: ContextUsage) => void;
}

class CodexAdapter {
  private procByAccount = new Map<string, string>();
  private connectingByAccount = new Map<string, Promise<string>>();
  private initialized = new Set<string>();
  private unlisteners = new Map<string, UnlistenFn[]>();
  private callbacks: CodexCallbacks | null = null;
  private activeThreadId: string | null = null;

  setCallbacks(callbacks: CodexCallbacks): void {
    this.callbacks = callbacks;
  }

  async ensureConnected(accountId: string): Promise<string> {
    const existing = this.procByAccount.get(accountId);
    if (existing !== undefined && this.initialized.has(existing)) {
      return existing;
    }

    const inFlight = this.connectingByAccount.get(accountId);
    if (inFlight !== undefined) {
      return inFlight;
    }

    const connectPromise = (async () => {
      const procId = await ipc.engineSpawn("codex", accountId);
      this.procByAccount.set(accountId, procId);

      if (!this.initialized.has(procId)) {
        await this.attachListeners(procId, accountId);
        try {
          await ipc.engineRequest(procId, "initialize", {
            clientInfo: {
              name: "latch",
              title: "Latch",
              version: "0.1.0",
            },
            capabilities: null,
          });
          await ipc.engineNotify(procId, "initialized");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.toLowerCase().includes("already initialized")) {
            throw err;
          }
        }
        this.initialized.add(procId);
      }

      return procId;
    })();

    this.connectingByAccount.set(accountId, connectPromise);
    try {
      return await connectPromise;
    } finally {
      if (this.connectingByAccount.get(accountId) === connectPromise) {
        this.connectingByAccount.delete(accountId);
      }
    }
  }

  private async attachListeners(procId: string, accountId: string): Promise<void> {
    const u1 = await ipc.onEngineNotify(procId, (ev) => this.handleNotify(ev));
    const u2 = await ipc.onEngineServerRequest(procId, (ev) =>
      this.handleServerRequest(ev)
    );
    const u3 = await ipc.onEngineExit(procId, () => {
      this.initialized.delete(procId);
      if (this.procByAccount.get(accountId) === procId) {
        this.procByAccount.delete(accountId);
      }
      const list = this.unlisteners.get(procId) ?? [];
      for (const fn of list) {
        fn();
      }
      this.unlisteners.delete(procId);
    });
    this.unlisteners.set(procId, [u1, u2, u3]);
  }

  async listModels(accountId: string): Promise<CodexModelCatalog> {
    const procId = await this.ensureConnected(accountId);
    const [modelsRes, configRes] = await Promise.allSettled([
      ipc.engineRequest<{ data?: Record<string, unknown>[] }>(
        procId,
        "model/list",
        {}
      ),
      ipc.engineRequest<{ config?: Record<string, unknown> }>(
        procId,
        "config/read",
        {}
      ),
    ]);

    const models: ModelOption[] = [];
    if (modelsRes.status === "fulfilled" && Array.isArray(modelsRes.value?.data)) {
      for (const raw of modelsRes.value.data) {
        if (raw.hidden === true) {
          continue;
        }
        const id =
          typeof raw.model === "string" && raw.model.length > 0
            ? raw.model
            : typeof raw.id === "string"
              ? raw.id
              : "";
        if (id.length === 0) {
          continue;
        }
        const displayName =
          typeof raw.displayName === "string" && raw.displayName.length > 0
            ? raw.displayName
            : id;
        const description =
          typeof raw.description === "string" ? raw.description : undefined;
        const isDefault = raw.isDefault === true;
        const defaultReasoningEffort =
          typeof raw.defaultReasoningEffort === "string" &&
          raw.defaultReasoningEffort.length > 0
            ? raw.defaultReasoningEffort
            : null;
        const effortsRaw = Array.isArray(raw.supportedReasoningEfforts)
          ? (raw.supportedReasoningEfforts as Record<string, unknown>[])
          : [];
        const supportedReasoningEfforts: ReasoningEffortOption[] = [];
        for (const e of effortsRaw) {
          const val =
            typeof e.reasoningEffort === "string" ? e.reasoningEffort : "";
          if (val.length === 0) {
            continue;
          }
          supportedReasoningEfforts.push({
            value: val,
            label: formatEffortLabel(val),
            description:
              typeof e.description === "string" ? e.description : undefined,
          });
        }
        models.push({
          id,
          displayName,
          description,
          isDefault,
          defaultReasoningEffort,
          supportedReasoningEfforts,
        });
      }
    }

    let configuredModel: string | null = null;
    let configuredEffort: string | null = null;
    if (
      configRes.status === "fulfilled" &&
      configRes.value?.config !== undefined &&
      configRes.value.config !== null
    ) {
      const cfg = configRes.value.config;
      if (typeof cfg.model === "string" && cfg.model.length > 0) {
        configuredModel = cfg.model;
      }
      if (
        typeof cfg.model_reasoning_effort === "string" &&
        cfg.model_reasoning_effort.length > 0
      ) {
        configuredEffort = cfg.model_reasoning_effort;
      }
    }

    return { models: sortCodexModels(models), configuredModel, configuredEffort };
  }

  async startThread(
    accountId: string,
    cwd: string,
    developerInstructions?: string,
    model?: string | null
  ): Promise<string> {
    const procId = await this.ensureConnected(accountId);
    const res = await ipc.engineRequest<{ thread?: { id?: string }; threadId?: string }>(
      procId,
      "thread/start",
      {
        cwd,
        model: model ?? null,
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
        developerInstructions: developerInstructions ?? null,
      }
    );
    const id = res.thread?.id ?? res.threadId;
    if (id === undefined || id === "") {
      throw new Error("Codex thread/start 未返回有效 threadId");
    }
    this.activeThreadId = id;
    return id;
  }

  async resumeThread(accountId: string, nativeThreadId: string, cwd: string): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    this.activeThreadId = nativeThreadId;
    await ipc.engineRequest(procId, "thread/resume", {
      threadId: nativeThreadId,
      cwd,
      excludeTurns: true,
    });
  }

  async sendTurn(
    accountId: string,
    nativeThreadId: string,
    text: string,
    cwd?: string,
    model?: string | null,
    effort?: string | null
  ): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    this.activeThreadId = nativeThreadId;
    await ipc.engineRequest(procId, "turn/start", {
      threadId: nativeThreadId,
      cwd: cwd ?? null,
      model: model ?? null,
      effort: effort ?? null,
      input: [{ type: "text", text }],
    });
  }

  async interruptTurn(accountId: string, nativeThreadId: string): Promise<void> {
    const procId = this.procByAccount.get(accountId);
    if (procId === undefined) {
      return;
    }
    await ipc.engineRequest(procId, "turn/interrupt", {
      threadId: nativeThreadId,
    });
  }

  async compactThread(accountId: string, nativeThreadId: string): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    this.activeThreadId = nativeThreadId;
    await ipc.engineRequest(procId, "thread/compact/start", {
      threadId: nativeThreadId,
    });
  }

  async startReview(
    accountId: string,
    nativeThreadId: string,
    instructions?: string
  ): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    this.activeThreadId = nativeThreadId;
    const cleanInstructions = instructions?.trim() ?? "";
    const target =
      cleanInstructions.length > 0
        ? { type: "custom", instructions: cleanInstructions }
        : { type: "uncommittedChanges" };
    await ipc.engineRequest(procId, "review/start", {
      threadId: nativeThreadId,
      target,
    });
  }

  async listCommands(accountId: string, cwd?: string): Promise<ChatCommand[]> {
    const procId = await this.ensureConnected(accountId);
    const params: Record<string, unknown> = {};
    if (cwd !== undefined && cwd.trim().length > 0) {
      params.cwds = [cwd.trim()];
    }
    const res = await ipc.engineRequest<{
      data?: Array<{
        cwd?: string;
        skills?: Array<Record<string, unknown>>;
      }>;
    }>(procId, "skills/list", params);

    const commands: ChatCommand[] = [];
    const seen = new Set<string>();
    const entries = Array.isArray(res?.data) ? res.data : [];
    for (const entry of entries) {
      const skills = Array.isArray(entry.skills) ? entry.skills : [];
      for (const raw of skills) {
        if (raw.enabled === false) {
          continue;
        }
        const name = typeof raw.name === "string" ? raw.name.trim() : "";
        if (name.length === 0) {
          continue;
        }
        const key = name.toLowerCase();
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const iface = raw.interface as Record<string, unknown> | undefined;
        const shortDesc =
          typeof iface?.shortDescription === "string" &&
          iface.shortDescription.trim().length > 0
            ? iface.shortDescription.trim()
            : typeof raw.shortDescription === "string" &&
                raw.shortDescription.trim().length > 0
              ? raw.shortDescription.trim()
              : typeof raw.description === "string" &&
                  raw.description.trim().length > 0
                ? raw.description.trim()
                : "Codex Skill 指令";
        commands.push({
          id: `codex-skill-${key}`,
          name,
          description: shortDesc,
          source: "api",
          engine: "codex",
          inputHint: "可选：补充说明",
        });
      }
    }
    return commands;
  }

  async respondApproval(
    procId: string,
    rpcId: unknown,
    decision: unknown
  ): Promise<void> {
    await ipc.engineRespond(procId, rpcId, { decision });
  }

  private resolveThreadId(params: Record<string, unknown>): string | null {
    const direct = params.threadId;
    if (typeof direct === "string" && direct.length > 0) {
      return direct;
    }
    const thread = params.thread as Record<string, unknown> | undefined;
    if (thread !== undefined && typeof thread.id === "string") {
      return thread.id;
    }
    return this.activeThreadId;
  }

  private handleNotify(ev: RpcNotificationEvent): void {
    if (this.callbacks === null) {
      return;
    }
    const threadId = this.resolveThreadId(ev.params);
    if (threadId === null) {
      return;
    }
    const now = Date.now();
    const { method, params } = ev;

    if (method === "item/agentMessage/delta") {
      const itemId = String(params.itemId ?? "agent-msg");
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta.length === 0) {
        return;
      }
      this.callbacks.onTimelinePatch(threadId, (prev) => {
        const idx = prev.findIndex((i) => i.id === itemId && i.kind === "agent_text");
        if (idx >= 0) {
          const next = [...prev];
          const existing = next[idx];
          if (existing.kind === "agent_text") {
            next[idx] = { ...existing, text: existing.text + delta, streaming: true };
          }
          return next;
        }
        return [
          ...prev,
          {
            kind: "agent_text",
            id: itemId,
            engine: "codex",
            text: delta,
            streaming: true,
            ts: now,
          },
        ];
      });
      return;
    }

    if (method === "item/reasoning/summaryTextDelta") {
      const itemId = String(params.itemId ?? "reasoning");
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta.length === 0) {
        return;
      }
      this.callbacks.onTimelinePatch(threadId, (prev) => {
        const idx = prev.findIndex((i) => i.id === itemId && i.kind === "reasoning");
        if (idx >= 0) {
          const next = [...prev];
          const existing = next[idx];
          if (existing.kind === "reasoning") {
            next[idx] = { ...existing, summary: existing.summary + delta };
          }
          return next;
        }
        return [...prev, { kind: "reasoning", id: itemId, summary: delta, ts: now }];
      });
      return;
    }

    if (method === "item/started") {
      const item = params.item as Record<string, unknown> | undefined;
      if (item === undefined) {
        return;
      }
      const itemId = String(item.id ?? `item-${now}`);
      const itemType = String(item.type ?? "");
      if (itemType === "commandExecution") {
        const cmd =
          typeof item.command === "string"
            ? item.command
            : Array.isArray(item.command)
              ? item.command.join(" ")
              : "shell command";
        this.callbacks.onTimelinePatch(threadId, (prev) => [
          ...prev,
          {
            kind: "command",
            id: itemId,
            cmd,
            output: "",
            status: "running",
            ts: now,
          },
        ]);
      } else if (itemType === "fileChange") {
        this.callbacks.onTimelinePatch(threadId, (prev) => [
          ...prev,
          {
            kind: "file_change",
            id: itemId,
            files: [],
            status: "running",
            ts: now,
          },
        ]);
      }
      return;
    }

    if (method === "item/commandExecution/outputDelta") {
      const itemId = String(params.itemId ?? "");
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (itemId.length === 0 || delta.length === 0) {
        return;
      }
      this.callbacks.onTimelinePatch(threadId, (prev) =>
        prev.map((i) =>
          i.id === itemId && i.kind === "command"
            ? { ...i, output: i.output + delta }
            : i
        )
      );
      return;
    }

    if (method === "item/completed") {
      const item = params.item as Record<string, unknown> | undefined;
      if (item === undefined) {
        return;
      }
      const itemId = String(item.id ?? "");
      const itemType = String(item.type ?? "");
      this.callbacks.onTimelinePatch(threadId, (prev) =>
        prev.map((i) => {
          if (i.id !== itemId) {
            return i;
          }
          if (i.kind === "agent_text") {
            return { ...i, streaming: false };
          }
          if (i.kind === "command") {
            const exitCode =
              typeof item.exitCode === "number" ? item.exitCode : undefined;
            const status =
              exitCode !== undefined && exitCode !== 0 ? "error" : "done";
            return { ...i, exitCode, status };
          }
          if (i.kind === "file_change") {
            const changes = Array.isArray(item.changes)
              ? (item.changes as Record<string, unknown>[]).map((c) => ({
                  path: String(c.path ?? "file"),
                }))
              : i.files;
            return { ...i, files: changes, status: "done" };
          }
          return i;
        })
      );
      if (itemType === "agentMessage" && typeof item.text === "string") {
        const finalText = item.text;
        this.callbacks.onTimelinePatch(threadId, (prev) => {
          const exists = prev.some((i) => i.id === itemId);
          if (exists) {
            return prev.map((i) =>
              i.id === itemId && i.kind === "agent_text"
                ? { ...i, text: finalText, streaming: false }
                : i
            );
          }
          return [
            ...prev,
            {
              kind: "agent_text",
              id: itemId,
              engine: "codex",
              text: finalText,
              streaming: false,
              ts: now,
            },
          ];
        });
      }
      return;
    }

    if (method === "turn/plan/updated") {
      const planRaw = params.plan;
      if (!Array.isArray(planRaw)) {
        return;
      }
      const steps = planRaw.map((s) => {
        const obj = s as Record<string, unknown>;
        const rawStatus = String(obj.status ?? "pending");
        const status: "pending" | "in_progress" | "done" =
          rawStatus === "completed" || rawStatus === "done"
            ? "done"
            : rawStatus === "in_progress" || rawStatus === "inProgress"
              ? "in_progress"
              : "pending";
        return {
          title: String(obj.step ?? obj.title ?? ""),
          status,
        };
      });
      this.callbacks.onTimelinePatch(threadId, (prev) => {
        const planId = `plan-${threadId}`;
        const idx = prev.findIndex((i) => i.id === planId);
        const entry: TimelineItem = { kind: "plan", id: planId, steps, ts: now };
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = entry;
          return next;
        }
        return [...prev, entry];
      });
      return;
    }

    if (method === "thread/tokenUsage/updated") {
      const tokenUsage = params.tokenUsage as Record<string, unknown> | undefined;
      if (tokenUsage === undefined || tokenUsage === null) {
        return;
      }
      const last = tokenUsage.last as Record<string, unknown> | undefined;
      const total = tokenUsage.total as Record<string, unknown> | undefined;
      const rawLastTotal =
        typeof last?.totalTokens === "number" ? last.totalTokens : 0;
      const rawLastInput =
        typeof last?.inputTokens === "number" ? last.inputTokens : 0;
      const rawLastCached =
        typeof last?.cachedInputTokens === "number"
          ? last.cachedInputTokens
          : 0;
      const rawLastOutput =
        typeof last?.outputTokens === "number" ? last.outputTokens : 0;
      const rawCumulativeTotal =
        typeof total?.totalTokens === "number" ? total.totalTokens : undefined;

      const usedTokens =
        rawLastTotal > 0 ? rawLastTotal : rawLastInput + rawLastOutput;
      const modelContextWindow =
        typeof tokenUsage.modelContextWindow === "number" &&
        tokenUsage.modelContextWindow > 0
          ? tokenUsage.modelContextWindow
          : 0;

      this.callbacks.onContextUsage?.(threadId, {
        usedTokens: Math.max(0, usedTokens),
        contextWindow: modelContextWindow,
        totalTokens: rawCumulativeTotal,
        inputTokens: rawLastInput,
        cachedInputTokens: rawLastCached,
        outputTokens: rawLastOutput,
        source: "engine",
        updatedAt: now,
      });
      return;
    }

    if (method === "skills/changed") {
      this.callbacks.onCommandsChanged?.();
      return;
    }

    if (method === "thread/compacted") {
      this.callbacks.onTimelinePatch(threadId, (prev) => [
        ...prev,
        {
          kind: "notice",
          id: `compacted-${now}`,
          message: "已完成上下文压缩（Codex 原生压缩）",
          ts: now,
        },
      ]);
      this.callbacks.onTurnFinished(threadId);
      return;
    }

    if (method === "turn/completed") {
      this.callbacks.onTimelinePatch(threadId, (prev) =>
        prev.map((i) =>
          i.kind === "agent_text" && i.streaming ? { ...i, streaming: false } : i
        )
      );
      this.callbacks.onTurnFinished(threadId);
      return;
    }

    if (method === "error") {
      const message =
        typeof params.message === "string"
          ? params.message
          : JSON.stringify(params);
      this.callbacks.onError(threadId, message);
    }
  }

  private handleServerRequest(ev: RpcServerRequestEvent): void {
    if (this.callbacks === null) {
      return;
    }
    const threadId = this.resolveThreadId(ev.params);
    if (threadId === null) {
      return;
    }
    const now = Date.now();
    const { method, params, rpcId, procId } = ev;

    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval" ||
      method === "item/permissions/requestApproval"
    ) {
      const reason =
        typeof params.reason === "string"
          ? params.reason
          : typeof params.command === "string"
            ? `请求执行命令：${params.command}`
            : `Codex 请求授权：${method}`;

      this.callbacks.onTimelinePatch(threadId, (prev) => [
        ...prev,
        {
          kind: "approval",
          id: `approval-${String(rpcId)}-${now}`,
          rpcId,
          procId,
          method,
          prompt: reason,
          options: [
            { id: "accept", label: "允许一次", decision: "accept" },
            { id: "acceptForSession", label: "本会话允许", decision: "acceptForSession" },
            { id: "decline", label: "拒绝", decision: "decline" },
          ],
          ts: now,
        },
      ]);
    }
  }
}

export const codexAdapter = new CodexAdapter();
