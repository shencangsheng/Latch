use crate::error::{AppError, AppResult};
use crate::rpc_bridge::discovery::find_agy_binary;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityReasoningEffort {
    pub value: String,
    pub label: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityModelOption {
    pub id: String,
    pub display_name: String,
    pub description: Option<String>,
    pub is_default: bool,
    pub default_reasoning_effort: Option<String>,
    pub supported_reasoning_efforts: Vec<AntigravityReasoningEffort>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityModelCatalog {
    pub source: String,
    pub models: Vec<AntigravityModelOption>,
    pub configured_model: Option<String>,
    pub configured_effort: Option<String>,
}

const EFFORT_ORDER: [&str; 7] = [
    "none", "minimal", "low", "medium", "high", "xhigh", "max",
];

fn make_effort(value: &str) -> AntigravityReasoningEffort {
    let (label, desc) = match value {
        "none" => ("无 (None)", "关闭额外推理，最快响应"),
        "minimal" => ("极低 (Minimal)", "极轻量推理，适合简单问答"),
        "low" => ("低 (Low)", "快速响应，轻量思考"),
        "medium" => ("中 (Medium)", "大多数编码任务的均衡推理"),
        "high" => ("高 (High)", "更深度的编码与 Agent 推理"),
        "xhigh" => ("超高 (Extra High)", "高难度任务的深度推理"),
        "max" => ("最大 (Max)", "复杂任务的极限推理，额度消耗较快"),
        other => (other, "调节思考强度"),
    };
    AntigravityReasoningEffort {
        value: value.to_string(),
        label: label.to_string(),
        description: Some(desc.to_string()),
    }
}

fn split_effort_suffix(slug: &str) -> (&str, Option<&str>) {
    for effort in ["xhigh", "medium", "minimal", "high", "low", "max", "none"] {
        if let Some(base) = slug
            .strip_suffix(effort)
            .and_then(|prefix| prefix.strip_suffix('-'))
        {
            if !base.is_empty() {
                return (base, Some(effort));
            }
        }
    }
    (slug, None)
}

fn strip_effort_label(display_name: &str) -> String {
    let trimmed = display_name.trim();
    if let Some(open_idx) = trimmed.rfind(" (") {
        if trimmed.ends_with(')') {
            let suffix = trimmed[open_idx + 2..trimmed.len() - 1].to_lowercase();
            if matches!(
                suffix.as_str(),
                "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "extra" | "extra high" | "max"
            ) {
                return trimmed[..open_idx].trim().to_string();
            }
        }
    }
    trimmed.to_string()
}

fn is_valid_slug(token: &str) -> bool {
    !token.is_empty()
        && token
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_alphanumeric())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'/'))
}

fn description_for_model(base_id: &str) -> Option<String> {
    let desc = match base_id {
        "gemini-4-neon" => "旗舰均衡主力模型，适合综合开发与复杂推理",
        "gemini-4-carbon" => "深度复杂推理模型，适合架构设计与高难度调试",
        "gemini-helium" => "高速高效率模型，适合高频开发与并行任务",
        "gemini-4-hydrogen" => "轻量高速模型，适合日常编码与快速迭代",
        "gemini-pro-orchestrator-neon" | "gemini-pro-orchestrator" => {
            "双模型协作：规划模型 + 高速执行模型"
        }
        "claude-opus-5-5" => "Anthropic 旗舰思考模型（需付费计划或额度）",
        "claude-sonnet-5-5" => "Anthropic 高效编码思考模型（需付费计划或额度）",
        _ => return None,
    };
    Some(desc.to_string())
}

fn builtin_antigravity_models() -> Vec<AntigravityModelOption> {
    let gemini_four_efforts = || {
        vec![
            make_effort("low"),
            make_effort("medium"),
            make_effort("high"),
            make_effort("xhigh"),
        ]
    };
    let gemini_three_efforts = || {
        vec![
            make_effort("low"),
            make_effort("medium"),
            make_effort("high"),
        ]
    };
    let claude_efforts = || {
        vec![
            make_effort("low"),
            make_effort("medium"),
            make_effort("high"),
            make_effort("max"),
        ]
    };

    vec![
        AntigravityModelOption {
            id: "gemini-4-neon".to_string(),
            display_name: "Gemini Neon".to_string(),
            description: description_for_model("gemini-4-neon"),
            is_default: true,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: gemini_four_efforts(),
        },
        AntigravityModelOption {
            id: "gemini-4-carbon".to_string(),
            display_name: "Gemini Carbon".to_string(),
            description: description_for_model("gemini-4-carbon"),
            is_default: false,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: gemini_three_efforts(),
        },
        AntigravityModelOption {
            id: "gemini-helium".to_string(),
            display_name: "Gemini Helium".to_string(),
            description: description_for_model("gemini-helium"),
            is_default: false,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: gemini_four_efforts(),
        },
        AntigravityModelOption {
            id: "gemini-4-hydrogen".to_string(),
            display_name: "Gemini Hydrogen".to_string(),
            description: description_for_model("gemini-4-hydrogen"),
            is_default: false,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: gemini_four_efforts(),
        },
        AntigravityModelOption {
            id: "gemini-pro-orchestrator-neon".to_string(),
            display_name: "Orchestrator".to_string(),
            description: description_for_model("gemini-pro-orchestrator-neon"),
            is_default: false,
            default_reasoning_effort: None,
            supported_reasoning_efforts: Vec::new(),
        },
        AntigravityModelOption {
            id: "claude-opus-5-5".to_string(),
            display_name: "Claude Opus 5.5".to_string(),
            description: description_for_model("claude-opus-5-5"),
            is_default: false,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: claude_efforts(),
        },
        AntigravityModelOption {
            id: "claude-sonnet-5-5".to_string(),
            display_name: "Claude Sonnet 5.5".to_string(),
            description: description_for_model("claude-sonnet-5-5"),
            is_default: false,
            default_reasoning_effort: Some("medium".to_string()),
            supported_reasoning_efforts: claude_efforts(),
        },
    ]
}

fn read_cli_configured_model() -> (Option<String>, Option<String>) {
    let Some(home) = dirs::home_dir() else {
        return (None, None);
    };
    let settings_path = home.join(".gemini/antigravity-cli/settings.json");
    let Ok(bytes) = std::fs::read(&settings_path) else {
        return (None, None);
    };
    let Ok(val) = serde_json::from_slice::<Value>(&bytes) else {
        return (None, None);
    };
    let Some(raw) = val.get("model").and_then(Value::as_str) else {
        return (None, None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    let (base, effort) = split_effort_suffix(trimmed);
    (Some(base.to_string()), effort.map(str::to_owned))
}

fn parse_agy_models_output(output: &str) -> Vec<AntigravityModelOption> {
    let mut order: Vec<String> = Vec::new();
    let mut display_by_id: HashMap<String, String> = HashMap::new();
    let mut efforts_by_id: HashMap<String, Vec<String>> = HashMap::new();

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let Some(slug) = parts.next() else {
            continue;
        };
        if !is_valid_slug(slug) {
            continue;
        }
        let raw_label = parts.next().map(str::trim).unwrap_or("");
        let (base_id, effort_opt) = split_effort_suffix(slug);
        let base_key = base_id.to_string();

        if !display_by_id.contains_key(&base_key) {
            order.push(base_key.clone());
            let clean_label = if raw_label.is_empty() {
                base_key.clone()
            } else {
                strip_effort_label(raw_label)
            };
            display_by_id.insert(base_key.clone(), clean_label);
        }

        if let Some(effort) = effort_opt {
            let entry = efforts_by_id.entry(base_key).or_default();
            if !entry.iter().any(|existing| existing == effort) {
                entry.push(effort.to_string());
            }
        }
    }

    let mut out = Vec::with_capacity(order.len());
    for (idx, id) in order.into_iter().enumerate() {
        let mut raw_efforts = efforts_by_id.remove(&id).unwrap_or_default();
        raw_efforts.sort_by_key(|e| {
            EFFORT_ORDER
                .iter()
                .position(|known| known == e)
                .unwrap_or(EFFORT_ORDER.len())
        });
        let supported_reasoning_efforts: Vec<AntigravityReasoningEffort> = raw_efforts
            .iter()
            .map(|e| make_effort(e))
            .collect();
        let default_reasoning_effort = if supported_reasoning_efforts.is_empty() {
            None
        } else if raw_efforts.iter().any(|e| e == "medium") {
            Some("medium".to_string())
        } else if raw_efforts.iter().any(|e| e == "high") {
            Some("high".to_string())
        } else {
            raw_efforts.first().cloned()
        };
        let display_name = display_by_id
            .remove(&id)
            .unwrap_or_else(|| id.clone());
        out.push(AntigravityModelOption {
            description: description_for_model(&id),
            is_default: idx == 0,
            default_reasoning_effort,
            supported_reasoning_efforts,
            id,
            display_name,
        });
    }
    out
}

pub async fn list_antigravity_models() -> AntigravityModelCatalog {
    let (configured_model, configured_effort) = read_cli_configured_model();

    if let Ok(bin) = find_agy_binary() {
        let cmd_fut = Command::new(bin).arg("models").output();
        if let Ok(Ok(output)) = tokio::time::timeout(Duration::from_secs(6), cmd_fut).await {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                let parsed = parse_agy_models_output(&stdout);
                if !parsed.is_empty() {
                    return AntigravityModelCatalog {
                        source: "agy-cli".to_string(),
                        models: parsed,
                        configured_model,
                        configured_effort,
                    };
                }
            }
        }
    }

    AntigravityModelCatalog {
        source: "builtin".to_string(),
        models: builtin_antigravity_models(),
        configured_model,
        configured_effort,
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubEndpoint {
    pub http_port: u16,
    pub csrf_token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubConversation {
    pub id: String,
    pub title: String,
    pub run_state: String,
    pub update_time: Option<String>,
    pub project_id: Option<String>,
}

pub fn discover_hub() -> Option<HubEndpoint> {
    let dir = dirs::home_dir()?.join(".gemini/antigravity/daemon");
    let entries = std::fs::read_dir(&dir).ok()?;
    let mut files: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with("hub_") && name.ends_with(".json")
        })
        .collect();
    files.sort_by_key(|e| e.metadata().and_then(|m| m.modified()).ok());
    let latest = files.last()?;
    let bytes = std::fs::read(latest.path()).ok()?;
    serde_json::from_slice::<HubEndpoint>(&bytes).ok()
}

fn build_client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(AppError::Http)
}

async fn call_conversation_service(
    endpoint: &HubEndpoint,
    method: &str,
    body: Value,
) -> AppResult<Value> {
    let client = build_client()?;
    let url = format!(
        "http://127.0.0.1:{}/product.v1.ConversationService/{}",
        endpoint.http_port, method
    );
    let resp = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Connect-Protocol-Version", "1")
        .header("x-antigravity-csrf-token", &endpoint.csrf_token)
        .json(&body)
        .send()
        .await?;
    let status = resp.status();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "Antigravity Hub {} failed with HTTP {}",
            method,
            status.as_u16()
        )));
    }
    Ok(resp.json::<Value>().await?)
}

pub async fn list_conversations(page_size: u32) -> AppResult<Vec<HubConversation>> {
    let Some(ep) = discover_hub() else {
        return Ok(Vec::new());
    };
    let val = call_conversation_service(
        &ep,
        "ListConversations",
        json!({ "pageSize": page_size, "includeArchived": false }),
    )
    .await?;

    let arr = val
        .get("conversations")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let title = item
            .pointer("/annotations/title")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                item.pointer("/state/summary")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or("未命名对话")
            .to_string();
        let run_state = item
            .pointer("/state/runState")
            .and_then(Value::as_str)
            .unwrap_or("RUN_STATE_IDLE")
            .to_string();
        let update_time = item
            .pointer("/state/updateTime")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let project_id = item
            .pointer("/metadata/projectId")
            .and_then(Value::as_str)
            .map(str::to_owned);
        out.push(HubConversation {
            id: id.to_string(),
            title,
            run_state,
            update_time,
            project_id,
        });
    }
    Ok(out)
}

pub async fn create_conversation(
    title: Option<&str>,
    prompt: &str,
    model: Option<&str>,
) -> AppResult<HubConversation> {
    let ep = discover_hub()
        .ok_or_else(|| AppError::Internal("未检测到运行中的 Antigravity 桌面端 Hub".into()))?;
    let mut payload = json!({
        "prompt": [{ "text": prompt }],
        "model": model.unwrap_or("gemini-4-neon-medium"),
    });
    if let Some(t) = title {
        if !t.trim().is_empty() {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("title".into(), Value::String(t.to_string()));
            }
        }
    }
    let val = call_conversation_service(&ep, "CreateConversation", payload).await?;
    let conv = val.get("conversation").unwrap_or(&val);
    let id = conv
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Internal("CreateConversation response missing id".into()))?
        .to_string();
    let title_str = conv
        .pointer("/annotations/title")
        .and_then(Value::as_str)
        .or_else(|| conv.pointer("/state/summary").and_then(Value::as_str))
        .unwrap_or("新建 Antigravity 对话")
        .to_string();
    Ok(HubConversation {
        id,
        title: title_str,
        run_state: conv
            .pointer("/state/runState")
            .and_then(Value::as_str)
            .unwrap_or("RUN_STATE_RUNNING")
            .to_string(),
        update_time: conv
            .pointer("/state/updateTime")
            .and_then(Value::as_str)
            .map(str::to_owned),
        project_id: conv
            .pointer("/metadata/projectId")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}
