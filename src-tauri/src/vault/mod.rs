pub mod hub_client;

use crate::error::{AppError, AppResult};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSession {
    pub engine: String,
    pub native_id: String,
    pub title: String,
    pub cwd: Option<String>,
    pub updated_at: i64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptMessage {
    pub role: String,
    pub text: String,
    pub timestamp: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffResult {
    pub snapshot_path: String,
    pub preamble: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectCandidate {
    pub source: String,
    pub native_id: String,
    pub name: String,
    pub folders: Vec<String>,
    pub updated_at: i64,
    pub conversation_count: usize,
}

pub async fn scan_all_sessions(limit: usize) -> Vec<VaultSession> {
    let mut items = Vec::new();
    items.extend(scan_codex_index(limit));
    items.extend(scan_antigravity_sessions(limit).await);
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    items.truncate(limit);
    items
}

fn parse_rfc3339_ts(s: &str) -> i64 {
    DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.timestamp())
        .unwrap_or(0)
}

fn read_codex_thread_cwds() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(home) = dirs::home_dir() else {
        return map;
    };
    let Some(db_path) = find_latest_codex_state_db(&home.join(".codex")) else {
        return map;
    };
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = Connection::open_with_flags(&db_path, flags) else {
        return map;
    };
    let _ = conn.busy_timeout(Duration::from_millis(1000));
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, cwd FROM threads WHERE cwd IS NOT NULL AND trim(cwd) != ''",
    ) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }) else {
        return map;
    };
    for (id, cwd) in rows.filter_map(Result::ok) {
        let trimmed = cwd.trim();
        let normalized = if trimmed.len() > 1 {
            trimmed.trim_end_matches('/').to_string()
        } else {
            trimmed.to_string()
        };
        if !normalized.is_empty() {
            map.insert(id, normalized);
        }
    }
    map
}

fn read_antigravity_conversation_cwds() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(home) = dirs::home_dir() else {
        return map;
    };
    let db_path = home.join(".gemini/antigravity/conversation_summaries.db");
    if !db_path.is_file() {
        return map;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = Connection::open_with_flags(&db_path, flags) else {
        return map;
    };
    let _ = conn.busy_timeout(Duration::from_millis(1000));
    let Ok(mut stmt) = conn.prepare(
        "SELECT conversation_id, project_id, workspace_uris \
         FROM conversation_summaries \
         ORDER BY last_modified_time DESC",
    ) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1).unwrap_or(None),
            row.get::<_, Option<String>>(2).unwrap_or(None),
        ))
    }) else {
        return map;
    };

    let mut raw_rows: Vec<(String, Option<String>, Vec<String>)> = Vec::new();
    let mut folders_by_project: HashMap<String, Vec<String>> = HashMap::new();
    for (conv_id, proj_opt, uris_opt) in rows.filter_map(Result::ok) {
        let mut decoded_paths = Vec::new();
        if let Some(raw_uris) = uris_opt {
            if let Ok(uris) = serde_json::from_str::<Vec<String>>(&raw_uris) {
                for uri in uris {
                    if let Some(path) = decode_file_uri(&uri) {
                        if !decoded_paths.iter().any(|existing| existing == &path) {
                            decoded_paths.push(path);
                        }
                    }
                }
            }
        }
        if let Some(ref pid) = proj_opt {
            let trimmed = pid.trim();
            if !trimmed.is_empty() && trimmed != "outside-of-project" {
                let entry = folders_by_project.entry(trimmed.to_string()).or_default();
                for path in &decoded_paths {
                    if !entry.iter().any(|existing| existing == path) {
                        entry.push(path.clone());
                    }
                }
            }
        }
        raw_rows.push((conv_id, proj_opt, decoded_paths));
    }

    let preferred_by_project: HashMap<String, String> = folders_by_project
        .into_iter()
        .filter_map(|(pid, paths)| {
            let preferred = prefer_existing_folders(paths);
            preferred.into_iter().next().map(|first| (pid, first))
        })
        .collect();

    for (conv_id, proj_opt, decoded_paths) in raw_rows {
        let direct_existing = decoded_paths
            .iter()
            .find(|p| Path::new(p).is_dir())
            .cloned();
        let resolved = direct_existing
            .or_else(|| {
                proj_opt
                    .as_deref()
                    .map(str::trim)
                    .and_then(|pid| preferred_by_project.get(pid).cloned())
            })
            .or_else(|| decoded_paths.into_iter().next());
        if let Some(cwd) = resolved {
            map.insert(conv_id, cwd);
        }
    }
    map
}

fn scan_codex_index(limit: usize) -> Vec<VaultSession> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let index_path = home.join(".codex/session_index.jsonl");
    let Ok(file) = File::open(&index_path) else {
        return Vec::new();
    };

    let thread_cwds = read_codex_thread_cwds();
    let mut by_id: HashMap<String, VaultSession> = HashMap::new();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(id) = val.get("id").and_then(Value::as_str) else {
            continue;
        };
        let title = val
            .get("thread_name")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Codex 对话")
            .to_string();
        let updated_at = val
            .get("updated_at")
            .and_then(Value::as_str)
            .map(parse_rfc3339_ts)
            .unwrap_or(0);
        by_id.insert(
            id.to_string(),
            VaultSession {
                engine: "codex".to_string(),
                native_id: id.to_string(),
                title,
                cwd: thread_cwds.get(id).cloned(),
                updated_at,
                source: "codex-index".to_string(),
            },
        );
    }

    let mut list: Vec<VaultSession> = by_id.into_values().collect();
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    list.truncate(limit);
    list
}

async fn scan_antigravity_sessions(limit: usize) -> Vec<VaultSession> {
    let conv_cwds = read_antigravity_conversation_cwds();

    if let Ok(hub_items) = hub_client::list_conversations(limit.min(100) as u32).await {
        if !hub_items.is_empty() {
            return hub_items
                .into_iter()
                .map(|c| {
                    let cwd = conv_cwds.get(&c.id).cloned();
                    VaultSession {
                        engine: "antigravity".to_string(),
                        native_id: c.id,
                        title: c.title,
                        cwd,
                        updated_at: c
                            .update_time
                            .as_deref()
                            .map(parse_rfc3339_ts)
                            .unwrap_or(0),
                        source: "antigravity-hub".to_string(),
                    }
                })
                .collect();
        }
    }

    // Fallback: scan ~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let brain_dir = home.join(".gemini/antigravity/brain");
    let Ok(entries) = std::fs::read_dir(&brain_dir) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for entry in entries.filter_map(Result::ok) {
        let id = entry.file_name().to_string_lossy().to_string();
        let transcript = entry
            .path()
            .join(".system_generated/logs/transcript.jsonl");
        if !transcript.is_file() {
            continue;
        }
        let updated_at = transcript
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let title = first_user_snippet(&transcript).unwrap_or_else(|| format!("Antigravity {}", &id[..id.len().min(8)]));
        let cwd = conv_cwds.get(&id).cloned();
        out.push(VaultSession {
            engine: "antigravity".to_string(),
            native_id: id,
            title,
            cwd,
            updated_at,
            source: "antigravity-fs".to_string(),
        });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out.truncate(limit);
    out
}

fn first_user_snippet(transcript_path: &Path) -> Option<String> {
    let file = File::open(transcript_path).ok()?;
    for line in BufReader::new(file).lines().take(20).map_while(Result::ok) {
        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if val.get("type").and_then(Value::as_str) == Some("USER_INPUT") {
            if let Some(content) = val.get("content").and_then(Value::as_str) {
                let cleaned = extract_user_request(content);
                if !cleaned.is_empty() {
                    let snippet: String = cleaned.chars().take(48).collect();
                    return Some(snippet);
                }
            }
        }
    }
    None
}

fn extract_user_request(raw: &str) -> String {
    if let Some(start) = raw.find("<USER_REQUEST>") {
        let after = &raw[start + "<USER_REQUEST>".len()..];
        if let Some(end) = after.find("</USER_REQUEST>") {
            return after[..end].trim().replace('\n', " ");
        }
    }
    raw.trim().replace('\n', " ")
}

pub fn read_antigravity_transcript(conversation_id: &str) -> AppResult<Vec<TranscriptMessage>> {
    let home = dirs::home_dir()
        .ok_or_else(|| AppError::Internal("Unable to resolve home directory".into()))?;
    let path = home
        .join(".gemini/antigravity/brain")
        .join(conversation_id)
        .join(".system_generated/logs/transcript.jsonl");
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let file = File::open(&path)?;
    let mut messages = Vec::new();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let kind = val.get("type").and_then(Value::as_str).unwrap_or("");
        let ts = val
            .get("created_at")
            .and_then(Value::as_str)
            .map(str::to_owned);
        match kind {
            "USER_INPUT" => {
                if let Some(c) = val.get("content").and_then(Value::as_str) {
                    let cleaned = extract_user_request(c);
                    if !cleaned.is_empty() {
                        messages.push(TranscriptMessage {
                            role: "user".to_string(),
                            text: cleaned,
                            timestamp: ts,
                        });
                    }
                }
            }
            "PLANNER_RESPONSE" => {
                if let Some(c) = val.get("content").and_then(Value::as_str) {
                    let trimmed = c.trim();
                    if !trimmed.is_empty() {
                        messages.push(TranscriptMessage {
                            role: "assistant".to_string(),
                            text: trimmed.to_string(),
                            timestamp: ts,
                        });
                    }
                }
            }
            _ => {}
        }
    }
    Ok(messages)
}

fn find_codex_rollout_in_dir(dir: &Path, thread_id: &str, depth: usize) -> Option<PathBuf> {
    if depth > 6 || !dir.is_dir() {
        return None;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return None;
    };
    let mut subdirs: Vec<PathBuf> = Vec::new();
    let suffix_dash = format!("-{}.jsonl", thread_id);
    let suffix_underscore = format!("_{}.jsonl", thread_id);
    let exact_name = format!("{}.jsonl", thread_id);

    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if path.is_dir() {
            subdirs.push(path);
        } else if path.is_file() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(&suffix_dash)
                || name.ends_with(&suffix_underscore)
                || name == exact_name
            {
                return Some(path);
            }
        }
    }

    // Search newest date directories first (e.g. 2026/12/23 before 2026/12/01)
    subdirs.sort_by(|a, b| b.cmp(a));
    for sub in subdirs {
        if let Some(found) = find_codex_rollout_in_dir(&sub, thread_id, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn extract_codex_content_text(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.trim().to_string();
    }
    let Some(arr) = content.as_array() else {
        return String::new();
    };
    let mut parts: Vec<&str> = Vec::new();
    for item in arr {
        let Some(obj) = item.as_object() else {
            continue;
        };
        if let Some(text) = obj.get("text").and_then(Value::as_str) {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                parts.push(trimmed);
            }
        }
    }
    parts.join("\n")
}

fn is_codex_injected_user_context(text: &str) -> bool {
    let trimmed = text.trim_start();
    trimmed.starts_with("# AGENTS.md")
        || trimmed.starts_with("<INSTRUCTIONS>")
        || trimmed.starts_with("<environment_context>")
        || trimmed.starts_with("<permissions instructions>")
}

pub fn read_codex_transcript(thread_id: &str) -> AppResult<Vec<TranscriptMessage>> {
    let clean_id = thread_id.trim();
    if clean_id.is_empty()
        || clean_id.contains('/')
        || clean_id.contains('\\')
        || clean_id.contains("..")
    {
        return Ok(Vec::new());
    }

    let home = dirs::home_dir()
        .ok_or_else(|| AppError::Internal("Unable to resolve home directory".into()))?;
    let sessions_dir = home.join(".codex/sessions");
    let archived_dir = home.join(".codex/archived_sessions");

    let rollout_path = find_codex_rollout_in_dir(&sessions_dir, clean_id, 0)
        .or_else(|| find_codex_rollout_in_dir(&archived_dir, clean_id, 0));

    let Some(path) = rollout_path else {
        return Ok(Vec::new());
    };

    let file = File::open(&path)?;
    let mut event_messages: Vec<TranscriptMessage> = Vec::new();
    let mut response_messages: Vec<TranscriptMessage> = Vec::new();

    for line in BufReader::new(file).lines().map_while(Result::ok) {
        let Ok(val) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let record_type = val.get("type").and_then(Value::as_str).unwrap_or("");
        let ts = val
            .get("timestamp")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let Some(payload) = val.get("payload") else {
            continue;
        };

        if record_type == "event_msg" {
            let ptype = payload.get("type").and_then(Value::as_str).unwrap_or("");
            match ptype {
                "item_completed" => {
                    let Some(item) = payload.get("item") else {
                        continue;
                    };
                    let itype = item.get("type").and_then(Value::as_str).unwrap_or("");
                    match itype {
                        "UserMessage" => {
                            if let Some(content) = item.get("content") {
                                let text = extract_codex_content_text(content);
                                if !text.is_empty() {
                                    event_messages.push(TranscriptMessage {
                                        role: "user".to_string(),
                                        text,
                                        timestamp: ts,
                                    });
                                }
                            }
                        }
                        "AgentMessage" => {
                            if let Some(content) = item.get("content") {
                                let text = extract_codex_content_text(content);
                                if !text.is_empty() {
                                    event_messages.push(TranscriptMessage {
                                        role: "assistant".to_string(),
                                        text,
                                        timestamp: ts,
                                    });
                                }
                            }
                        }
                        _ => {}
                    }
                }
                "user_message" => {
                    if let Some(text) = payload.get("message").and_then(Value::as_str) {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            event_messages.push(TranscriptMessage {
                                role: "user".to_string(),
                                text: trimmed.to_string(),
                                timestamp: ts,
                            });
                        }
                    }
                }
                "agent_message" => {
                    if let Some(text) = payload.get("message").and_then(Value::as_str) {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            event_messages.push(TranscriptMessage {
                                role: "assistant".to_string(),
                                text: trimmed.to_string(),
                                timestamp: ts,
                            });
                        }
                    }
                }
                _ => {}
            }
        } else if record_type == "response_item"
            && payload.get("type").and_then(Value::as_str) == Some("message")
        {
            let role = payload.get("role").and_then(Value::as_str).unwrap_or("");
            if role == "user" || role == "assistant" {
                if let Some(content) = payload.get("content") {
                    let text = extract_codex_content_text(content);
                    if !text.is_empty()
                        && (role != "user" || !is_codex_injected_user_context(&text))
                    {
                        response_messages.push(TranscriptMessage {
                            role: role.to_string(),
                            text,
                            timestamp: ts,
                        });
                    }
                }
            }
        }
    }

    if !event_messages.is_empty() {
        Ok(event_messages)
    } else {
        Ok(response_messages)
    }
}

pub fn create_handoff_snapshot(
    base_dir: &Path,
    thread_id: &str,
    segment_id: &str,
    title: &str,
    from_engine: &str,
    cwd: &str,
    mode: &str,
    messages: &[TranscriptMessage],
) -> AppResult<HandoffResult> {
    let dir: PathBuf = base_dir
        .join("vaults/handoff-snapshots")
        .join(thread_id);
    std::fs::create_dir_all(&dir)?;
    let file_path = dir.join(format!("{}.md", segment_id));

    let mut md = String::new();
    md.push_str("---\n");
    md.push_str("latch_snapshot: 1\n");
    md.push_str(&format!("thread: {}\n", title));
    md.push_str(&format!("from_engine: {}\n", from_engine));
    md.push_str(&format!("cwd: {}\n", cwd));
    md.push_str(&format!("created_at: {}\n", Utc::now().to_rfc3339()));
    md.push_str("---\n\n## Transcript\n\n");
    for msg in messages {
        let tag = if msg.role == "user" {
            "User"
        } else {
            "Assistant"
        };
        md.push_str(&format!("### [{}]\n{}\n\n", tag, msg.text));
    }

    std::fs::write(&file_path, &md)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&file_path, std::fs::Permissions::from_mode(0o444));
    }

    let snapshot_path = file_path.to_string_lossy().to_string();
    let recent: Vec<&TranscriptMessage> = messages.iter().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
    let mut summary_block = String::new();
    for msg in recent {
        let tag = if msg.role == "user" { "User" } else { "Assistant" };
        let clipped: String = msg.text.chars().take(600).collect();
        summary_block.push_str(&format!("[{}] {}\n", tag, clipped));
    }

    let mut preamble = format!(
        "Continue work from the prior Latch session using the context below.\n\
         The prior provider session is read-only context; do not resume or modify it.\n\
         Original engine: {}\n\
         Session: {}\n",
        from_engine, title
    );
    if mode == "full" {
        preamble.push_str(&format!(
            "Full read-only transcript snapshot: {}\n",
            snapshot_path
        ));
    }
    preamble.push_str("\n```markdown\n");
    preamble.push_str(&summary_block);
    preamble.push_str("```\n");

    Ok(HandoffResult {
        snapshot_path,
        preamble,
    })
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn decode_file_uri(uri: &str) -> Option<String> {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return None;
    }
    let raw_path = if let Some(rest) = trimmed.strip_prefix("file://localhost") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("file://") {
        rest
    } else if trimmed.starts_with('/') {
        trimmed
    } else {
        return None;
    };
    let decoded = percent_decode_utf8(raw_path);
    let cleaned = if decoded.len() > 1 {
        decoded.trim_end_matches('/').to_string()
    } else {
        decoded
    };
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn parse_flexible_timestamp(raw: &str) -> i64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return dt.timestamp();
    }
    let with_t = trimmed.replacen(' ', "T", 1);
    DateTime::parse_from_rfc3339(&with_t)
        .map(|dt| dt.timestamp())
        .unwrap_or(0)
}

fn prefer_existing_folders(raw_folders: Vec<String>) -> Vec<String> {
    let mut deduped: Vec<String> = Vec::new();
    for folder in raw_folders {
        let trimmed = folder.trim();
        if trimmed.is_empty() {
            continue;
        }
        let normalized = if trimmed.len() > 1 {
            trimmed.trim_end_matches('/').to_string()
        } else {
            trimmed.to_string()
        };
        if !deduped.iter().any(|existing| existing == &normalized) {
            deduped.push(normalized);
        }
    }
    let existing: Vec<String> = deduped
        .iter()
        .filter(|p| Path::new(p).is_dir())
        .cloned()
        .collect();
    if !existing.is_empty() {
        existing
    } else {
        deduped
    }
}

fn find_latest_codex_state_db(codex_dir: &Path) -> Option<PathBuf> {
    let entries = std::fs::read_dir(codex_dir).ok()?;
    let mut best: Option<(u32, PathBuf)> = None;
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(stem) = name
            .strip_prefix("state_")
            .and_then(|s| s.strip_suffix(".sqlite"))
        {
            if let Ok(ver) = stem.parse::<u32>() {
                if best.as_ref().is_none_or(|(cur, _)| ver > *cur) {
                    best = Some((ver, path));
                }
            }
        }
    }
    best.map(|(_, path)| path)
}

fn scan_codex_projects() -> Vec<NativeProjectCandidate> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let Some(db_path) = find_latest_codex_state_db(&home.join(".codex")) else {
        return Vec::new();
    };
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = Connection::open_with_flags(&db_path, flags) else {
        return Vec::new();
    };
    let _ = conn.busy_timeout(Duration::from_millis(1000));

    let mut roots_by_project: HashMap<String, Vec<String>> = HashMap::new();
    if let Ok(mut stmt) =
        conn.prepare("SELECT project_id, path FROM project_roots ORDER BY project_id, position ASC")
    {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) {
            for row in rows.filter_map(Result::ok) {
                roots_by_project.entry(row.0).or_default().push(row.1);
            }
        }
    }

    let mut active_thread_cwds: Vec<String> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT cwd FROM threads WHERE COALESCE(archived, 0) = 0 AND cwd IS NOT NULL AND trim(cwd) != ''",
    ) {
        if let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) {
            for cwd in rows.filter_map(Result::ok) {
                let trimmed = cwd.trim();
                let normalized = if trimmed.len() > 1 {
                    trimmed.trim_end_matches('/').to_string()
                } else {
                    trimmed.to_string()
                };
                if !normalized.is_empty() {
                    active_thread_cwds.push(normalized);
                }
            }
        }
    }

    let mut out = Vec::new();
    let sql = "SELECT p.id, p.name, p.updated_at_ms, COUNT(DISTINCT t.id) \
               FROM projects p \
               LEFT JOIN threads t ON t.project_id = p.id AND COALESCE(t.archived, 0) = 0 \
               GROUP BY p.id \
               ORDER BY p.position ASC, p.updated_at_ms DESC";
    let Ok(mut stmt) = conn.prepare(sql) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2).unwrap_or(0),
            row.get::<_, i64>(3).unwrap_or(0),
        ))
    }) else {
        return out;
    };

    for (id, raw_name, updated_ms, direct_count) in rows.filter_map(Result::ok) {
        let folders = prefer_existing_folders(roots_by_project.remove(&id).unwrap_or_default());
        let name = if !raw_name.trim().is_empty() {
            raw_name.trim().to_string()
        } else if let Some(first) = folders.first() {
            Path::new(first)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Codex 项目".to_string())
        } else {
            continue;
        };
        let cwd_matched_count = if folders.is_empty() {
            0
        } else {
            active_thread_cwds
                .iter()
                .filter(|cwd| {
                    folders.iter().any(|folder| {
                        cwd.as_str() == folder.as_str()
                            || cwd
                                .strip_prefix(folder.as_str())
                                .is_some_and(|rest| rest.starts_with('/'))
                    })
                })
                .count()
        };
        let conv_count = (direct_count.max(0) as usize).max(cwd_matched_count);
        out.push(NativeProjectCandidate {
            source: "codex".to_string(),
            native_id: id,
            name,
            folders,
            updated_at: updated_ms / 1000,
            conversation_count: conv_count,
        });
    }
    out
}

fn scan_antigravity_projects() -> Vec<NativeProjectCandidate> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let db_path = home.join(".gemini/antigravity/conversation_summaries.db");
    if !db_path.is_file() {
        return Vec::new();
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let Ok(conn) = Connection::open_with_flags(&db_path, flags) else {
        return Vec::new();
    };
    let _ = conn.busy_timeout(Duration::from_millis(1000));

    let mut project_name_by_conv: HashMap<String, String> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT conversation_id, project FROM conversations_fts \
         WHERE project IS NOT NULL AND trim(project) != ''",
    ) {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) {
            for (conv_id, proj_name) in rows.filter_map(Result::ok) {
                project_name_by_conv.entry(conv_id).or_insert(proj_name);
            }
        }
    }

    struct AgyAgg {
        name: Option<String>,
        folders: Vec<String>,
        updated_at: i64,
        conversation_count: usize,
    }

    let mut by_project: HashMap<String, AgyAgg> = HashMap::new();
    let sql = "SELECT conversation_id, project_id, workspace_uris, last_modified_time \
               FROM conversation_summaries \
               WHERE project_id IS NOT NULL \
                 AND trim(project_id) != '' \
                 AND project_id != 'outside-of-project' \
               ORDER BY last_modified_time DESC";
    let Ok(mut stmt) = conn.prepare(sql) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2).unwrap_or(None),
            row.get::<_, Option<String>>(3).unwrap_or(None),
        ))
    }) else {
        return Vec::new();
    };

    for (conv_id, project_id, workspace_uris_opt, modified_opt) in rows.filter_map(Result::ok) {
        let ts = modified_opt
            .as_deref()
            .map(parse_flexible_timestamp)
            .unwrap_or(0);
        let entry = by_project.entry(project_id).or_insert_with(|| AgyAgg {
            name: None,
            folders: Vec::new(),
            updated_at: ts,
            conversation_count: 0,
        });
        entry.conversation_count += 1;
        if ts > entry.updated_at {
            entry.updated_at = ts;
        }
        if entry.name.is_none() {
            if let Some(found_name) = project_name_by_conv.get(&conv_id) {
                let trimmed = found_name.trim();
                if !trimmed.is_empty() {
                    entry.name = Some(trimmed.to_string());
                }
            }
        }
        if let Some(raw_uris) = workspace_uris_opt {
            if let Ok(uris) = serde_json::from_str::<Vec<String>>(&raw_uris) {
                for uri in uris {
                    if let Some(decoded) = decode_file_uri(&uri) {
                        if !entry.folders.iter().any(|existing| existing == &decoded) {
                            entry.folders.push(decoded);
                        }
                    }
                }
            }
        }
    }

    let mut out: Vec<NativeProjectCandidate> = by_project
        .into_iter()
        .filter_map(|(project_id, agg)| {
            let folders = prefer_existing_folders(agg.folders);
            let name = agg.name.or_else(|| {
                folders.first().and_then(|first| {
                    Path::new(first)
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                })
            })?;
            if folders.is_empty() && name.trim().is_empty() {
                return None;
            }
            Some(NativeProjectCandidate {
                source: "antigravity".to_string(),
                native_id: project_id,
                name,
                folders,
                updated_at: agg.updated_at,
                conversation_count: agg.conversation_count,
            })
        })
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

pub fn scan_native_projects() -> Vec<NativeProjectCandidate> {
    let mut items = Vec::new();
    items.extend(scan_codex_projects());
    items.extend(scan_antigravity_projects());
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_encoded_file_uri() {
        assert_eq!(
            decode_file_uri("file:///Users/alice/WorkBuddy/Bio%20Manager/"),
            Some("/Users/alice/WorkBuddy/Bio Manager".to_string())
        );
        assert_eq!(
            decode_file_uri("file:///Users/alice/%E9%A1%B9%E7%9B%AE"),
            Some("/Users/alice/项目".to_string())
        );
    }

    #[test]
    fn parses_space_separated_iso_timestamp() {
        let ts = parse_flexible_timestamp("2026-12-23 06:12:41.503061+00:00");
        assert!(ts > 1_700_000_000);
    }
}
