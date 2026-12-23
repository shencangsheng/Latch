pub mod hub_client;

use crate::error::{AppError, AppResult};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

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

fn scan_codex_index(limit: usize) -> Vec<VaultSession> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let index_path = home.join(".codex/session_index.jsonl");
    let Ok(file) = File::open(&index_path) else {
        return Vec::new();
    };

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
                cwd: None,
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
    if let Ok(hub_items) = hub_client::list_conversations(limit.min(50) as u32).await {
        if !hub_items.is_empty() {
            return hub_items
                .into_iter()
                .map(|c| VaultSession {
                    engine: "antigravity".to_string(),
                    native_id: c.id,
                    title: c.title,
                    cwd: None,
                    updated_at: c
                        .update_time
                        .as_deref()
                        .map(parse_rfc3339_ts)
                        .unwrap_or(0),
                    source: "antigravity-hub".to_string(),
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
        out.push(VaultSession {
            engine: "antigravity".to_string(),
            native_id: id,
            title,
            cwd: None,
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
