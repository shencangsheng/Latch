pub mod discovery;

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot, Mutex};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineKind {
    Codex,
    Acp,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcNotificationEvent {
    pub proc_id: String,
    pub method: String,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcServerRequestEvent {
    pub proc_id: String,
    pub rpc_id: Value,
    pub method: String,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcExitEvent {
    pub proc_id: String,
    pub code: Option<i32>,
}

struct ManagedProcess {
    kind: EngineKind,
    stdin_tx: mpsc::UnboundedSender<String>,
    pending: Arc<Mutex<HashMap<i64, oneshot::Sender<AppResult<Value>>>>>,
    child: Arc<Mutex<Child>>,
}

pub struct RpcBridge {
    processes: Mutex<HashMap<String, Arc<ManagedProcess>>>,
    by_key: Mutex<HashMap<(EngineKind, String), String>>,
    next_id: AtomicI64,
}

impl RpcBridge {
    pub fn new() -> Self {
        Self {
            processes: Mutex::new(HashMap::new()),
            by_key: Mutex::new(HashMap::new()),
            next_id: AtomicI64::new(1),
        }
    }

    pub async fn spawn_or_reuse(
        &self,
        app: AppHandle,
        kind: EngineKind,
        account_id: String,
        codex_home: Option<String>,
    ) -> AppResult<String> {
        let key = (kind, account_id.clone());
        {
            let by_key = self.by_key.lock().await;
            if let Some(existing_id) = by_key.get(&key) {
                let procs = self.processes.lock().await;
                if procs.contains_key(existing_id) {
                    return Ok(existing_id.clone());
                }
            }
        }

        let mut cmd = match kind {
            EngineKind::Codex => {
                let bin = discovery::find_codex_binary()?;
                let mut c = Command::new(bin);
                c.args(["app-server", "--listen", "stdio://"]);
                if let Some(home) = codex_home {
                    if !home.trim().is_empty() {
                        c.env("CODEX_HOME", home);
                    }
                }
                c
            }
            EngineKind::Acp => {
                let bin = discovery::find_agy_binary()?;
                let mut c = Command::new(bin);
                c.arg("acp");
                c
            }
        };

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd.spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::Internal("Failed to capture child stdin".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Internal("Failed to capture child stdout".into()))?;
        let stderr = child.stderr.take();

        let proc_id = format!(
            "{}-{}",
            match kind {
                EngineKind::Codex => "codex",
                EngineKind::Acp => "acp",
            },
            uuid::Uuid::new_v4()
        );

        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
        let pending: Arc<Mutex<HashMap<i64, oneshot::Sender<AppResult<Value>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let child_arc = Arc::new(Mutex::new(child));

        // Writer task
        tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if stdin.write_all(b"\n").await.is_err() {
                    break;
                }
                if stdin.flush().await.is_err() {
                    break;
                }
            }
        });

        // Stderr drain task (prevent pipe backpressure)
        if let Some(stderr_pipe) = stderr {
            let pid_log = proc_id.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr_pipe).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    tracing::debug!(proc_id = %pid_log, stderr = %line, "engine stderr");
                }
            });
        }

        // Reader task
        let pending_reader = Arc::clone(&pending);
        let proc_id_reader = proc_id.clone();
        let app_reader = app.clone();
        let child_wait = Arc::clone(&child_arc);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                    tracing::warn!(proc_id = %proc_id_reader, "Non-JSON line from engine");
                    continue;
                };

                let has_method = msg.get("method").and_then(Value::as_str).is_some();
                let has_id = msg.get("id").is_some();

                if !has_method && has_id {
                    // Response to our client request
                    if let Some(id_num) = msg.get("id").and_then(Value::as_i64) {
                        let tx = {
                            let mut map = pending_reader.lock().await;
                            map.remove(&id_num)
                        };
                        if let Some(sender) = tx {
                            if let Some(err) = msg.get("error") {
                                let code = err.get("code").and_then(Value::as_i64).unwrap_or(-1);
                                let message = err
                                    .get("message")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Unknown RPC error")
                                    .to_string();
                                let _ = sender.send(Err(AppError::Rpc { code, message }));
                            } else {
                                let result = msg.get("result").cloned().unwrap_or(Value::Null);
                                let _ = sender.send(Ok(result));
                            }
                        }
                    }
                } else if has_method && has_id {
                    // Server-initiated request (e.g., approval, permission, fs/*)
                    if let Some(method) = msg.get("method").and_then(Value::as_str) {
                        let event = RpcServerRequestEvent {
                            proc_id: proc_id_reader.clone(),
                            rpc_id: msg.get("id").cloned().unwrap_or(Value::Null),
                            method: method.to_string(),
                            params: msg.get("params").cloned().unwrap_or(Value::Null),
                        };
                        let _ = app_reader.emit(
                            &format!("engine://{}/server-request", proc_id_reader),
                            event,
                        );
                    }
                } else if has_method {
                    // Server-initiated notification
                    if let Some(method) = msg.get("method").and_then(Value::as_str) {
                        let event = RpcNotificationEvent {
                            proc_id: proc_id_reader.clone(),
                            method: method.to_string(),
                            params: msg.get("params").cloned().unwrap_or(Value::Null),
                        };
                        let _ = app_reader.emit(
                            &format!("engine://{}/notify", proc_id_reader),
                            event,
                        );
                    }
                }
            }

            // Process exited — fail all pending requests
            let exit_code = {
                let mut child_guard = child_wait.lock().await;
                child_guard
                    .try_wait()
                    .ok()
                    .flatten()
                    .and_then(|s| s.code())
            };
            {
                let mut map = pending_reader.lock().await;
                for (_, tx) in map.drain() {
                    let _ = tx.send(Err(AppError::Internal("Engine process exited".into())));
                }
            }
            let _ = app_reader.emit(
                &format!("engine://{}/exit", proc_id_reader),
                RpcExitEvent {
                    proc_id: proc_id_reader,
                    code: exit_code,
                },
            );
        });

        let managed = Arc::new(ManagedProcess {
            kind,
            stdin_tx,
            pending,
            child: child_arc,
        });

        {
            let mut procs = self.processes.lock().await;
            procs.insert(proc_id.clone(), managed);
        }
        {
            let mut by_key = self.by_key.lock().await;
            by_key.insert(key, proc_id.clone());
        }

        Ok(proc_id)
    }

    pub async fn request(&self, proc_id: &str, method: &str, params: Value) -> AppResult<Value> {
        let managed = {
            let procs = self.processes.lock().await;
            procs
                .get(proc_id)
                .cloned()
                .ok_or_else(|| AppError::ProcessNotFound(proc_id.to_string()))?
        };

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = managed.pending.lock().await;
            pending.insert(id, tx);
        }

        let payload = match managed.kind {
            EngineKind::Codex => json!({
                "id": id,
                "method": method,
                "params": params,
            }),
            EngineKind::Acp => json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params,
            }),
        };

        let line = serde_json::to_string(&payload)?;
        managed
            .stdin_tx
            .send(line)
            .map_err(|_| AppError::Internal("Engine stdin channel closed".into()))?;

        rx.await
            .map_err(|_| AppError::Internal("Engine response channel dropped".into()))?
    }

    pub async fn notify(&self, proc_id: &str, method: &str, params: Option<Value>) -> AppResult<()> {
        let managed = {
            let procs = self.processes.lock().await;
            procs
                .get(proc_id)
                .cloned()
                .ok_or_else(|| AppError::ProcessNotFound(proc_id.to_string()))?
        };

        let mut obj = serde_json::Map::new();
        if managed.kind == EngineKind::Acp {
            obj.insert("jsonrpc".into(), Value::String("2.0".into()));
        }
        obj.insert("method".into(), Value::String(method.to_string()));
        if let Some(p) = params {
            if !p.is_null() {
                obj.insert("params".into(), p);
            }
        }
        let line = serde_json::to_string(&Value::Object(obj))?;
        managed
            .stdin_tx
            .send(line)
            .map_err(|_| AppError::Internal("Engine stdin channel closed".into()))?;
        Ok(())
    }

    pub async fn respond(
        &self,
        proc_id: &str,
        rpc_id: Value,
        result: Option<Value>,
        error: Option<Value>,
    ) -> AppResult<()> {
        let managed = {
            let procs = self.processes.lock().await;
            procs
                .get(proc_id)
                .cloned()
                .ok_or_else(|| AppError::ProcessNotFound(proc_id.to_string()))?
        };

        let mut obj = serde_json::Map::new();
        if managed.kind == EngineKind::Acp {
            obj.insert("jsonrpc".into(), Value::String("2.0".into()));
        }
        obj.insert("id".into(), rpc_id);
        if let Some(err) = error {
            obj.insert("error".into(), err);
        } else {
            obj.insert("result".into(), result.unwrap_or(Value::Null));
        }

        let line = serde_json::to_string(&Value::Object(obj))?;
        managed
            .stdin_tx
            .send(line)
            .map_err(|_| AppError::Internal("Engine stdin channel closed".into()))?;
        Ok(())
    }

    pub async fn kill(&self, proc_id: &str) -> AppResult<()> {
        let managed = {
            let mut procs = self.processes.lock().await;
            procs.remove(proc_id)
        };
        {
            let mut by_key = self.by_key.lock().await;
            by_key.retain(|_, v| v != proc_id);
        }
        if let Some(proc_ref) = managed {
            let mut child = proc_ref.child.lock().await;
            let _ = child.kill().await;
        }
        Ok(())
    }
}
