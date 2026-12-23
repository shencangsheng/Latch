use crate::error::{AppError, AppResult};
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyDataEvent {
    pub pty_id: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExitEvent {
    pub pty_id: String,
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn open(&self, app: AppHandle, cwd: &str, cols: u16, rows: u16) -> AppResult<String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Internal(format!("Failed to open PTY: {e}")))?;

        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let mut cmd = CommandBuilder::new(shell);
        cmd.arg("-l");
        if std::path::Path::new(cwd).is_dir() {
            cmd.cwd(cwd);
        }
        cmd.env("TERM", "xterm-256color");

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| AppError::Internal(format!("Failed to spawn shell: {e}")))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::Internal(format!("Failed to clone PTY reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Internal(format!("Failed to acquire PTY writer: {e}")))?;

        let pty_id = format!("pty-{}", uuid::Uuid::new_v4());
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| AppError::Internal("PTY mutex poisoned".into()))?;
            guard.insert(
                pty_id.clone(),
                PtySession {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        let pty_id_reader = pty_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let encoded = STANDARD.encode(&buf[..n]);
                        let _ = app.emit(
                            &format!("pty://{}/data", pty_id_reader),
                            PtyDataEvent {
                                pty_id: pty_id_reader.clone(),
                                data_base64: encoded,
                            },
                        );
                    }
                    Err(_) => break,
                }
            }
            if let Ok(mut guard) = sessions_ref.lock() {
                guard.remove(&pty_id_reader);
            }
            let _ = app.emit(
                &format!("pty://{}/exit", pty_id_reader),
                PtyExitEvent {
                    pty_id: pty_id_reader,
                },
            );
        });

        Ok(pty_id)
    }

    pub fn write(&self, pty_id: &str, data: &str) -> AppResult<()> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("PTY mutex poisoned".into()))?;
        let session = guard
            .get_mut(pty_id)
            .ok_or_else(|| AppError::ProcessNotFound(pty_id.to_string()))?;
        session.writer.write_all(data.as_bytes())?;
        session.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, pty_id: &str, cols: u16, rows: u16) -> AppResult<()> {
        let guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("PTY mutex poisoned".into()))?;
        let session = guard
            .get(pty_id)
            .ok_or_else(|| AppError::ProcessNotFound(pty_id.to_string()))?;
        session
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Internal(format!("PTY resize failed: {e}")))?;
        Ok(())
    }

    pub fn close(&self, pty_id: &str) -> AppResult<()> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("PTY mutex poisoned".into()))?;
        if let Some(mut session) = guard.remove(pty_id) {
            let _ = session.child.kill();
        }
        Ok(())
    }
}
