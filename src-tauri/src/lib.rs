mod accounts;
mod commands;
mod error;
mod git;
mod pty;
mod rpc_bridge;
mod store;
mod vault;

use commands::AppState;
use pty::PtyManager;
use rpc_bridge::RpcBridge;
use store::Store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "latch=info".into()),
        )
        .init();

    let store = Store::open().expect("failed to initialize Latch SQLite store");
    let state = AppState {
        store,
        rpc: RpcBridge::new(),
        pty: PtyManager::new(),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::system_binaries,
            commands::engine_spawn,
            commands::engine_request,
            commands::engine_notify,
            commands::engine_respond,
            commands::engine_kill,
            commands::accounts_list,
            commands::quotas_read_cached,
            commands::projects_list,
            commands::projects_add,
            commands::projects_remove,
            commands::validate_directories,
            commands::threads_list,
            commands::threads_create,
            commands::threads_update_native,
            commands::threads_add_segment,
            commands::threads_delete,
            commands::threads_get_timeline,
            commands::threads_save_timeline,
            commands::vault_scan,
            commands::vault_scan_projects,
            commands::vault_read_agy_transcript,
            commands::vault_read_codex_transcript,
            commands::hub_create_conversation,
            commands::antigravity_list_models,
            commands::handoff_create,
            commands::pty_open,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_close,
            commands::git_diff,
            commands::settings_get,
            commands::settings_save,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Latch Tauri application");
}
