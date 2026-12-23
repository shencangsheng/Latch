use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindowView {
    pub label: String,
    pub remaining_percent: Option<f64>,
    pub reset_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroupView {
    pub name: String,
    pub windows: Vec<QuotaWindowView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountQuotaView {
    pub id: String,
    pub engine: String,
    pub label: String,
    pub plan_type: Option<String>,
    pub auth_status: Option<String>,
    pub source: String,
    pub groups: Vec<QuotaGroupView>,
    pub updated_at: Option<i64>,
    pub note: Option<String>,
}

// Strict non-secret deserialization structs for Codex Tools store files.
// Never deserialize tokens, refresh_token, or API keys.

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtAntigravityStore {
    #[serde(default)]
    accounts: Vec<CtAntigravityAccount>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtAntigravityAccount {
    id: String,
    label: String,
    native_auth: Option<CtNativeAuth>,
    quota: Option<CtAntigravityQuota>,
    quota_error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtNativeAuth {
    kind: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtAntigravityQuota {
    #[serde(default)]
    groups: Vec<CtQuotaGroup>,
    updated_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtQuotaGroup {
    name: String,
    #[serde(default)]
    windows: Vec<CtQuotaWindow>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtQuotaWindow {
    label: String,
    remaining_percent: Option<f64>,
    reset_at: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtCodexStore {
    #[serde(default)]
    accounts: Vec<CtCodexAccount>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CtCodexAccount {
    id: String,
    label: String,
    plan_type: Option<String>,
    source_kind: Option<String>,
    balance_text: Option<String>,
    usage_error: Option<String>,
    updated_at: Option<i64>,
}

fn codex_tools_dir() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    let mac = home.join("Library/Application Support/com.carry.codex-tools");
    if mac.is_dir() {
        return Some(mac);
    }
    None
}

/// Read-only quota loader from Codex Tools local cache (zero token/secret access).
pub fn read_codex_tools_quotas() -> Vec<AccountQuotaView> {
    let Some(dir) = codex_tools_dir() else {
        return Vec::new();
    };
    let mut results = Vec::new();

    // 1. Codex accounts from Codex Tools
    let codex_path = dir.join("accounts.json");
    if let Ok(bytes) = std::fs::read(&codex_path) {
        if let Ok(store) = serde_json::from_slice::<CtCodexStore>(&bytes) {
            for acc in store.accounts {
                let note = acc.balance_text.or(acc.usage_error).or_else(|| {
                    acc.source_kind.as_deref().map(|k| format!("来源: {k}"))
                });
                results.push(AccountQuotaView {
                    id: format!("ct-codex-{}", acc.id),
                    engine: "codex".to_string(),
                    label: acc.label,
                    plan_type: acc.plan_type,
                    auth_status: Some("ready".to_string()),
                    source: "codex-tools-store".to_string(),
                    groups: Vec::new(),
                    updated_at: acc.updated_at,
                    note,
                });
            }
        }
    }

    // 2. Antigravity accounts from Codex Tools
    let agy_path = dir.join("antigravity-accounts.json");
    if let Ok(bytes) = std::fs::read(&agy_path) {
        if let Ok(store) = serde_json::from_slice::<CtAntigravityStore>(&bytes) {
            for acc in store.accounts {
                let (groups, updated_at) = match acc.quota {
                    Some(q) => {
                        let mapped = q
                            .groups
                            .into_iter()
                            .map(|g| QuotaGroupView {
                                name: g.name,
                                windows: g
                                    .windows
                                    .into_iter()
                                    .map(|w| QuotaWindowView {
                                        label: w.label,
                                        remaining_percent: w.remaining_percent,
                                        reset_at: w.reset_at,
                                    })
                                    .collect(),
                            })
                            .collect();
                        (mapped, q.updated_at)
                    }
                    None => (Vec::new(), None),
                };
                results.push(AccountQuotaView {
                    id: format!("ct-agy-{}", acc.id),
                    engine: "antigravity".to_string(),
                    label: acc.label,
                    plan_type: None,
                    auth_status: acc.native_auth.and_then(|a| a.kind),
                    source: "codex-tools-store".to_string(),
                    groups,
                    updated_at,
                    note: acc.quota_error,
                });
            }
        }
    }

    results
}
