import type { UnlistenFn } from "@tauri-apps/api/event";
import { ipc, type RpcNotificationEvent, type RpcServerRequestEvent } from "../../lib/ipc";
import type {
  ChatCommand,
  ContextUsage,
  ModelOption,
  ReasoningEffortOption,
  TimelineItem,
} from "../../types";

const ACP_EFFORT_LABELS: Record<string, { label: string; desc: string }> = {
  none: { label: "无 (None)", desc: "关闭额外推理，最快响应" },
  minimal: { label: "极低 (Minimal)", desc: "极轻量推理，适合简单问答" },
  low: { label: "低 (Low)", desc: "快速响应，轻量思考" },
  medium: { label: "中 (Medium)", desc: "大多数编码任务的均衡推理" },
  high: { label: "高 (High)", desc: "更深度的编码与 Agent 推理" },
  xhigh: { label: "超高 (Extra High)", desc: "高难度任务的深度推理" },
  max: { label: "最大 (Max)", desc: "复杂任务的极限推理，额度消耗较快" },
};

function parseAcpSessionModels(res: Record<string, unknown>): ModelOption[] | null {
  const configOptions = Array.isArray(res.configOptions)
    ? (res.configOptions as Record<string, unknown>[])
    : [];
  const modelOpt = configOptions.find((opt) => opt.id === "model");
  const thoughtOpt = configOptions.find((opt) => opt.id === "thought_level");

  const efforts: ReasoningEffortOption[] = [];
  if (thoughtOpt !== undefined && Array.isArray(thoughtOpt.options)) {
    for (const raw of thoughtOpt.options as Record<string, unknown>[]) {
      const rawVal =
        typeof raw.value === "string"
          ? raw.value
          : typeof raw.id === "string"
            ? raw.id
            : "";
      const val = rawVal.toLowerCase();
      if (val.length === 0) {
        continue;
      }
      const meta = ACP_EFFORT_LABELS[val];
      efforts.push({
        value: val,
        label: meta?.label ?? (typeof raw.name === "string" ? raw.name : rawVal),
        description:
          typeof raw.description === "string" ? raw.description : meta?.desc,
      });
    }
  }

  const rawModels =
    modelOpt !== undefined && Array.isArray(modelOpt.options)
      ? (modelOpt.options as Record<string, unknown>[])
      : Array.isArray(res.models)
        ? (res.models as Record<string, unknown>[])
        : [];

  if (rawModels.length === 0) {
    return null;
  }

  const currentModelVal =
    typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue : null;
  const currentEffortVal =
    typeof thoughtOpt?.currentValue === "string"
      ? thoughtOpt.currentValue.toLowerCase()
      : null;

  const parsed: ModelOption[] = [];
  for (let i = 0; i < rawModels.length; i += 1) {
    const raw = rawModels[i];
    const id =
      typeof raw.value === "string"
        ? raw.value
        : typeof raw.id === "string"
          ? raw.id
          : typeof raw.modelId === "string"
            ? raw.modelId
            : "";
    if (id.length === 0) {
      continue;
    }
    const displayName =
      typeof raw.name === "string" && raw.name.length > 0
        ? raw.name
        : typeof raw.displayName === "string" && raw.displayName.length > 0
          ? raw.displayName
          : id;
    const isOrchestrator = id.toLowerCase().includes("orchestrator");
    const modelEfforts = isOrchestrator ? [] : efforts;
    parsed.push({
      id,
      displayName,
      description:
        typeof raw.description === "string" ? raw.description : undefined,
      isDefault:
        currentModelVal !== null ? id === currentModelVal : i === 0,
      defaultReasoningEffort:
        modelEfforts.length > 0
          ? (currentEffortVal ?? modelEfforts[0]?.value ?? null)
          : null,
      supportedReasoningEfforts: modelEfforts,
    });
  }
  return parsed.length > 0 ? parsed : null;
}

function parseAcpCommands(raw: unknown): ChatCommand[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const parsed: ChatCommand[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const rawName = typeof obj.name === "string" ? obj.name.trim() : "";
    const name = rawName.replace(/^\/+/, "");
    if (name.length === 0) {
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const description =
      typeof obj.description === "string" && obj.description.trim().length > 0
        ? obj.description.trim()
        : "Antigravity ACP 指令";
    const inputObj = obj.input as Record<string, unknown> | undefined;
    const inputHint =
      typeof inputObj?.hint === "string" && inputObj.hint.trim().length > 0
        ? inputObj.hint.trim()
        : undefined;
    parsed.push({
      id: `acp-cmd-${key}`,
      name,
      description,
      source: "api",
      engine: "antigravity",
      inputHint,
    });
  }
  return parsed.length > 0 ? parsed : null;
}

export interface AcpCallbacks {
  onTimelinePatch: (
    nativeSessionId: string,
    updater: (prev: TimelineItem[]) => TimelineItem[]
  ) => void;
  onTurnFinished: (nativeSessionId: string) => void;
  onError: (nativeSessionId: string, message: string) => void;
  onModelsDiscovered?: (models: ModelOption[]) => void;
  onCommandsDiscovered?: (commands: ChatCommand[]) => void;
  onContextUsage?: (nativeSessionId: string, usage: ContextUsage) => void;
}

class AcpAdapter {
  private procByAccount = new Map<string, string>();
  private connectingByAccount = new Map<string, Promise<string>>();
  private initialized = new Set<string>();
  private unlisteners = new Map<string, UnlistenFn[]>();
  private callbacks: AcpCallbacks | null = null;

  setCallbacks(callbacks: AcpCallbacks): void {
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
      const procId = await ipc.engineSpawn("acp", accountId);
      this.procByAccount.set(accountId, procId);

      if (!this.initialized.has(procId)) {
        await this.attachListeners(procId, accountId);
        try {
          await ipc.engineRequest(procId, "initialize", {
            protocolVersion: 1,
            clientInfo: { name: "latch", version: "0.1.0" },
            clientCapabilities: {},
          });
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

  async startSession(accountId: string, cwd: string): Promise<string> {
    const procId = await this.ensureConnected(accountId);
    const res = await ipc.engineRequest<Record<string, unknown>>(
      procId,
      "session/new",
      {
        cwd,
        mcpServers: [],
      }
    );
    const sessionId = typeof res.sessionId === "string" ? res.sessionId : "";
    if (sessionId.length === 0) {
      throw new Error("Antigravity ACP session/new 未返回 sessionId");
    }
    const discovered = parseAcpSessionModels(res);
    if (discovered !== null && this.callbacks?.onModelsDiscovered !== undefined) {
      this.callbacks.onModelsDiscovered(discovered);
    }
    const discoveredCommands = parseAcpCommands(res.availableCommands);
    if (
      discoveredCommands !== null &&
      this.callbacks?.onCommandsDiscovered !== undefined
    ) {
      this.callbacks.onCommandsDiscovered(discoveredCommands);
    }
    return sessionId;
  }

  async setModel(
    accountId: string,
    sessionId: string,
    modelId: string,
    effort?: string | null
  ): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    let modelSet = false;
    try {
      await ipc.engineRequest(procId, "session/set_model", {
        sessionId,
        modelId,
      });
      modelSet = true;
    } catch {
      // Fallback to session/set_config_option below
    }
    if (!modelSet) {
      try {
        await ipc.engineRequest(procId, "session/set_config_option", {
          sessionId,
          configId: "model",
          value: modelId,
        });
      } catch {
        // Ignore if the ACP server does not support model switching
      }
    }
    if (effort !== undefined && effort !== null && effort.length > 0) {
      try {
        await ipc.engineRequest(procId, "session/set_config_option", {
          sessionId,
          configId: "thought_level",
          value: effort,
        });
      } catch {
        // Ignore if the ACP server does not support thought_level
      }
    }
  }

  async sendPrompt(
    accountId: string,
    sessionId: string,
    text: string,
    snapshotPath?: string
  ): Promise<void> {
    const procId = await this.ensureConnected(accountId);
    const prompt: Record<string, unknown>[] = [{ type: "text", text }];
    if (snapshotPath !== undefined && snapshotPath.length > 0) {
      prompt.unshift({
        type: "resource_link",
        uri: `file://${snapshotPath}`,
        name: "handoff-snapshot.md",
      });
    }
    const res = await ipc.engineRequest<Record<string, unknown> | null>(
      procId,
      "session/prompt",
      {
        sessionId,
        prompt,
      }
    );
    if (res !== null && typeof res === "object") {
      const usage = res.usage as Record<string, unknown> | undefined;
      if (usage !== undefined && usage !== null && typeof usage === "object") {
        const inputTokens =
          typeof usage.inputTokens === "number" ? usage.inputTokens : 0;
        const outputTokens =
          typeof usage.outputTokens === "number" ? usage.outputTokens : 0;
        const totalTokens =
          typeof usage.totalTokens === "number"
            ? usage.totalTokens
            : inputTokens + outputTokens;
        const contextWindow =
          typeof usage.contextWindow === "number"
            ? usage.contextWindow
            : typeof usage.size === "number"
              ? usage.size
              : 0;
        if (totalTokens > 0) {
          this.callbacks?.onContextUsage?.(sessionId, {
            usedTokens: Math.max(0, totalTokens),
            contextWindow: contextWindow > 0 ? contextWindow : 0,
            inputTokens,
            outputTokens,
            source: "engine",
            updatedAt: Date.now(),
          });
        }
      }
    }
    if (this.callbacks !== null) {
      this.callbacks.onTurnFinished(sessionId);
    }
  }

  async cancel(accountId: string, sessionId: string): Promise<void> {
    const procId = this.procByAccount.get(accountId);
    if (procId === undefined) {
      return;
    }
    await ipc.engineNotify(procId, "session/cancel", { sessionId });
  }

  async respondPermission(
    procId: string,
    rpcId: unknown,
    optionId: string
  ): Promise<void> {
    await ipc.engineRespond(procId, rpcId, {
      outcome: { outcome: "selected", optionId },
    });
  }

  private handleNotify(ev: RpcNotificationEvent): void {
    if (this.callbacks === null || ev.method !== "session/update") {
      return;
    }
    const sessionId =
      typeof ev.params.sessionId === "string" ? ev.params.sessionId : null;
    const update = ev.params.update as Record<string, unknown> | undefined;
    if (sessionId === null || update === undefined) {
      return;
    }
    const updateType = String(update.sessionUpdate ?? "");
    const now = Date.now();

    if (updateType === "usage_update") {
      const used =
        typeof update.used === "number"
          ? update.used
          : typeof update.usedTokens === "number"
            ? update.usedTokens
            : null;
      const size =
        typeof update.size === "number"
          ? update.size
          : typeof update.contextWindow === "number"
            ? update.contextWindow
            : 0;
      if (used !== null) {
        this.callbacks.onContextUsage?.(sessionId, {
          usedTokens: Math.max(0, used),
          contextWindow: size > 0 ? size : 0,
          source: "engine",
          updatedAt: now,
        });
      }
      return;
    }

    if (updateType === "available_commands_update") {
      const commands = parseAcpCommands(update.availableCommands);
      if (commands !== null && this.callbacks.onCommandsDiscovered !== undefined) {
        this.callbacks.onCommandsDiscovered(commands);
      }
      return;
    }

    if (updateType === "agent_message_chunk") {
      const content = update.content as Record<string, unknown> | undefined;
      const chunk = typeof content?.text === "string" ? content.text : "";
      if (chunk.length === 0) {
        return;
      }
      const msgId = `acp-msg-${sessionId}`;
      this.callbacks.onTimelinePatch(sessionId, (prev) => {
        const last = prev[prev.length - 1];
        if (last !== undefined && last.kind === "agent_text" && last.streaming) {
          const next = [...prev];
          next[next.length - 1] = { ...last, text: last.text + chunk };
          return next;
        }
        return [
          ...prev,
          {
            kind: "agent_text",
            id: `${msgId}-${now}`,
            engine: "antigravity",
            text: chunk,
            streaming: true,
            ts: now,
          },
        ];
      });
    } else if (updateType === "agent_thought_chunk") {
      const content = update.content as Record<string, unknown> | undefined;
      const chunk = typeof content?.text === "string" ? content.text : "";
      if (chunk.length === 0) {
        return;
      }
      this.callbacks.onTimelinePatch(sessionId, (prev) => {
        const last = prev[prev.length - 1];
        if (last !== undefined && last.kind === "reasoning") {
          const next = [...prev];
          next[next.length - 1] = { ...last, summary: last.summary + chunk };
          return next;
        }
        return [...prev, { kind: "reasoning", id: `acp-think-${now}`, summary: chunk, ts: now }];
      });
    }
  }

  private handleServerRequest(ev: RpcServerRequestEvent): void {
    if (this.callbacks === null || ev.method !== "session/request_permission") {
      return;
    }
    const sessionId =
      typeof ev.params.sessionId === "string" ? ev.params.sessionId : null;
    if (sessionId === null) {
      return;
    }
    const optionsRaw = Array.isArray(ev.params.options)
      ? (ev.params.options as Record<string, unknown>[])
      : [];
    const options = optionsRaw.map((o) => ({
      id: String(o.optionId ?? "allow"),
      label: String(o.name ?? "允许"),
      decision: String(o.optionId ?? "allow"),
    }));
    const toolCall = ev.params.toolCall as Record<string, unknown> | undefined;
    const prompt =
      typeof toolCall?.title === "string"
        ? `Antigravity 请求授权：${toolCall.title}`
        : "Antigravity 请求操作授权";

    this.callbacks.onTimelinePatch(sessionId, (prev) => [
      ...prev,
      {
        kind: "approval",
        id: `acp-perm-${String(ev.rpcId)}-${Date.now()}`,
        rpcId: ev.rpcId,
        procId: ev.procId,
        method: ev.method,
        prompt,
        options,
        ts: Date.now(),
      },
    ]);
  }
}

export const acpAdapter = new AcpAdapter();
