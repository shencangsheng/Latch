use crate::accounts::{read_codex_tools_quotas, AccountQuotaView};
use crate::error::AppResult;
use crate::git::{git_diff_summary, GitStatusSummary};
use crate::pty::PtyManager;
use crate::rpc_bridge::discovery::{inspect_binaries, BinaryStatus};
use crate::rpc_bridge::{EngineKind, RpcBridge};
use crate::store::{AccountRecord, AppSettings, Project, SegmentRecord, Store, ThreadRecord};
use crate::vault::hub_client::{self, AntigravityModelCatalog, HubConversation};
use crate::vault::{
    create_handoff_snapshot, read_antigravity_transcript, read_codex_transcript, scan_all_sessions,
    scan_native_projects, HandoffResult, NativeProjectCandidate, TranscriptMessage, VaultSession,
};
use serde_json::Value;
use tauri::{AppHandle, State};

pub struct AppState {
    pub store: Store,
    pub rpc: RpcBridge,
    pub pty: PtyManager,
}

#[tauri::command]
pub fn system_binaries() -> BinaryStatus {
    let hub_available = hub_client::discover_hub().is_some();
    inspect_binaries(hub_available)
}

#[tauri::command]
pub async fn engine_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: EngineKind,
    account_id: String,
) -> AppResult<String> {
    let codex_home = if kind == EngineKind::Codex {
        state
            .store
            .get_account(&account_id)?
            .and_then(|a| a.home_dir)
    } else {
        None
    };
    state
        .rpc
        .spawn_or_reuse(app, kind, account_id, codex_home)
        .await
}

#[tauri::command]
pub async fn engine_request(
    state: State<'_, AppState>,
    proc_id: String,
    method: String,
    params: Value,
) -> AppResult<Value> {
    state.rpc.request(&proc_id, &method, params).await
}

#[tauri::command]
pub async fn engine_notify(
    state: State<'_, AppState>,
    proc_id: String,
    method: String,
    params: Option<Value>,
) -> AppResult<()> {
    state.rpc.notify(&proc_id, &method, params).await
}

#[tauri::command]
pub async fn engine_respond(
    state: State<'_, AppState>,
    proc_id: String,
    rpc_id: Value,
    result: Option<Value>,
    error: Option<Value>,
) -> AppResult<()> {
    state.rpc.respond(&proc_id, rpc_id, result, error).await
}

#[tauri::command]
pub async fn engine_kill(state: State<'_, AppState>, proc_id: String) -> AppResult<()> {
    state.rpc.kill(&proc_id).await
}

#[tauri::command]
pub fn accounts_list(state: State<'_, AppState>) -> AppResult<Vec<AccountRecord>> {
    state.store.list_accounts()
}

#[tauri::command]
pub fn quotas_read_cached() -> Vec<AccountQuotaView> {
    read_codex_tools_quotas()
}

#[tauri::command]
pub fn projects_list(state: State<'_, AppState>) -> AppResult<Vec<Project>> {
    state.store.list_projects()
}

#[tauri::command]
pub fn projects_add(
    state: State<'_, AppState>,
    name: Option<String>,
    folders: Vec<String>,
    default_engine: Option<String>,
    default_model: Option<String>,
) -> AppResult<Project> {
    state.store.add_project(
        name.as_deref(),
        &folders,
        default_engine.as_deref(),
        default_model.as_deref(),
    )
}

#[tauri::command]
pub fn validate_directories(paths: Vec<String>) -> Vec<String> {
    let mut valid: Vec<String> = Vec::new();
    for raw in paths {
        let p = std::path::Path::new(&raw);
        if p.is_dir() {
            let normalized = std::fs::canonicalize(p)
                .map(|c| c.to_string_lossy().to_string())
                .unwrap_or(raw);
            if !valid.iter().any(|existing| existing == &normalized) {
                valid.push(normalized);
            }
        }
    }
    valid
}

#[tauri::command]
pub fn projects_remove(state: State<'_, AppState>, project_id: String) -> AppResult<()> {
    state.store.remove_project(&project_id)
}

#[tauri::command]
pub fn threads_list(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> AppResult<Vec<ThreadRecord>> {
    state.store.list_threads(project_id.as_deref())
}

#[tauri::command]
pub fn threads_create(
    state: State<'_, AppState>,
    project_id: Option<String>,
    title: String,
    engine: String,
    account_id: String,
    native_id: Option<String>,
) -> AppResult<(ThreadRecord, SegmentRecord)> {
    state.store.create_thread(
        project_id.as_deref(),
        &title,
        &engine,
        &account_id,
        native_id.as_deref(),
    )
}

#[tauri::command]
pub fn threads_update_native(
    state: State<'_, AppState>,
    thread_id: String,
    native_id: String,
    title: Option<String>,
) -> AppResult<()> {
    state
        .store
        .update_thread_native_id(&thread_id, &native_id, title.as_deref())
}

#[tauri::command]
pub fn threads_add_segment(
    state: State<'_, AppState>,
    thread_id: String,
    engine: String,
    account_id: String,
    native_id: Option<String>,
) -> AppResult<SegmentRecord> {
    state
        .store
        .add_segment(&thread_id, &engine, &account_id, native_id.as_deref())
}

#[tauri::command]
pub fn threads_delete(state: State<'_, AppState>, thread_id: String) -> AppResult<()> {
    state.store.delete_thread(&thread_id)
}

#[tauri::command]
pub fn threads_get_timeline(
    state: State<'_, AppState>,
    thread_id: String,
) -> AppResult<Vec<Value>> {
    state.store.get_thread_timeline(&thread_id)
}

#[tauri::command]
pub fn threads_save_timeline(
    state: State<'_, AppState>,
    thread_id: String,
    items: Vec<Value>,
) -> AppResult<()> {
    state.store.save_thread_timeline(&thread_id, &items)
}

#[tauri::command]
pub async fn vault_scan(limit: Option<usize>) -> Vec<VaultSession> {
    scan_all_sessions(limit.unwrap_or(40)).await
}

#[tauri::command]
pub fn vault_scan_projects() -> Vec<NativeProjectCandidate> {
    scan_native_projects()
}

#[tauri::command]
pub fn vault_read_agy_transcript(conversation_id: String) -> AppResult<Vec<TranscriptMessage>> {
    read_antigravity_transcript(&conversation_id)
}

#[tauri::command]
pub fn vault_read_codex_transcript(thread_id: String) -> AppResult<Vec<TranscriptMessage>> {
    read_codex_transcript(&thread_id)
}

#[tauri::command]
pub async fn hub_create_conversation(
    title: Option<String>,
    prompt: String,
    model: Option<String>,
) -> AppResult<HubConversation> {
    hub_client::create_conversation(title.as_deref(), &prompt, model.as_deref()).await
}

#[tauri::command]
pub async fn antigravity_list_models() -> AntigravityModelCatalog {
    hub_client::list_antigravity_models().await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn handoff_create(
    state: State<'_, AppState>,
    thread_id: String,
    segment_id: String,
    title: String,
    from_engine: String,
    cwd: String,
    mode: String,
    messages: Vec<TranscriptMessage>,
) -> AppResult<HandoffResult> {
    create_handoff_snapshot(
        &state.store.base_dir,
        &thread_id,
        &segment_id,
        &title,
        &from_engine,
        &cwd,
        &mode,
        &messages,
    )
}

#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    state: State<'_, AppState>,
    cwd: String,
    cols: u16,
    rows: u16,
) -> AppResult<String> {
    state.pty.open(app, &cwd, cols, rows)
}

#[tauri::command]
pub fn pty_write(state: State<'_, AppState>, pty_id: String, data: String) -> AppResult<()> {
    state.pty.write(&pty_id, &data)
}

#[tauri::command]
pub fn pty_resize(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    state.pty.resize(&pty_id, cols, rows)
}

#[tauri::command]
pub fn pty_close(state: State<'_, AppState>, pty_id: String) -> AppResult<()> {
    state.pty.close(&pty_id)
}

#[tauri::command]
pub fn git_diff(cwd: String) -> AppResult<GitStatusSummary> {
    git_diff_summary(&cwd)
}

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state.store.get_settings()
}

#[tauri::command]
pub fn settings_save(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    state.store.save_settings(&settings)
}
