use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryStatus {
    pub codex_path: Option<String>,
    pub agy_path: Option<String>,
    pub antigravity_hub_available: bool,
    pub home_dir: String,
}

pub fn find_codex_binary() -> AppResult<PathBuf> {
    if let Ok(env_path) = std::env::var("CODEX_BIN") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return Ok(p);
        }
    }
    if let Ok(found) = which::which("codex") {
        return Ok(found);
    }
    let candidates = [
        PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"),
        PathBuf::from("/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex"),
    ];
    for candidate in candidates {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Some(home) = dirs::home_dir() {
        let local = home.join(".codex/bin/codex");
        if local.is_file() {
            return Ok(local);
        }
    }
    Err(AppError::BinaryNotFound(
        "未找到 codex 可执行文件（已检查 PATH 与 ChatGPT.app 内置路径）".into(),
    ))
}

pub fn find_agy_binary() -> AppResult<PathBuf> {
    if let Ok(env_path) = std::env::var("AGY_BIN") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return Ok(p);
        }
    }
    if let Ok(found) = which::which("agy") {
        return Ok(found);
    }
    if let Some(home) = dirs::home_dir() {
        let candidates = [
            home.join(".gemini/antigravity/bin/agy"),
            home.join(".local/bin/agy"),
            PathBuf::from("/opt/homebrew/bin/agy"),
            PathBuf::from("/usr/local/bin/agy"),
        ];
        for candidate in candidates {
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err(AppError::BinaryNotFound(
        "未找到 agy CLI（请先安装 Antigravity CLI 后重试）".into(),
    ))
}

pub fn inspect_binaries(hub_available: bool) -> BinaryStatus {
    BinaryStatus {
        codex_path: find_codex_binary()
            .ok()
            .map(|p| p.to_string_lossy().to_string()),
        agy_path: find_agy_binary()
            .ok()
            .map(|p| p.to_string_lossy().to_string()),
        antigravity_hub_available: hub_available,
        home_dir: dirs::home_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "/".to_string()),
    }
}
