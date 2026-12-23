use crate::error::{AppError, AppResult};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub root_path: String,
    pub folders: Vec<String>,
    pub name: String,
    pub default_engine: Option<String>,
    pub default_model: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRecord {
    pub id: String,
    pub project_id: Option<String>,
    pub worktree_id: Option<String>,
    pub title: String,
    pub updated_at: i64,
    pub active_engine: String,
    pub active_account_id: String,
    pub active_native_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentRecord {
    pub id: String,
    pub thread_id: String,
    pub seq: i64,
    pub engine: String,
    pub account_id: String,
    pub native_id: Option<String>,
    pub status: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRecord {
    pub id: String,
    pub engine: String,
    pub label: String,
    pub home_dir: Option<String>,
    pub auth_kind: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomChatCommand {
    pub id: String,
    pub name: String,
    pub description: String,
    pub prompt: String,
    #[serde(default = "default_command_engine")]
    pub engine: String,
}

fn default_command_engine() -> String {
    "all".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub default_engine: String,
    pub codex_default_model: Option<String>,
    pub codex_default_effort: Option<String>,
    pub antigravity_default_model: Option<String>,
    pub antigravity_default_effort: Option<String>,
    pub default_handoff_mode: String,
    #[serde(default)]
    pub custom_commands: Vec<CustomChatCommand>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            default_engine: "codex".to_string(),
            codex_default_model: None,
            codex_default_effort: None,
            antigravity_default_model: None,
            antigravity_default_effort: None,
            default_handoff_mode: "focused".to_string(),
            custom_commands: Vec::new(),
        }
    }
}

pub struct Store {
    conn: Mutex<Connection>,
    pub base_dir: PathBuf,
}

impl Store {
    pub fn open() -> AppResult<Self> {
        let home = dirs::home_dir()
            .ok_or_else(|| AppError::Internal("Unable to resolve home directory".into()))?;
        let base_dir = home.join(".latch");
        let legacy_dir = home.join(".anyide");
        if !base_dir.exists() && legacy_dir.exists() {
            let _ = std::fs::rename(&legacy_dir, &base_dir);
        }
        std::fs::create_dir_all(&base_dir)?;
        std::fs::create_dir_all(base_dir.join("vaults").join("handoff-snapshots"))?;
        let db_path = base_dir.join("latch.db");
        let legacy_db = base_dir.join("anyide.db");
        if !db_path.exists() && legacy_db.exists() {
            let _ = std::fs::rename(&legacy_db, &db_path);
        }
        let conn = Connection::open(&db_path)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
        let store = Self {
            conn: Mutex::new(conn),
            base_dir,
        };
        store.migrate()?;
        store.seed_defaults()?;
        Ok(store)
    }

    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::Internal("Database mutex poisoned".into()))
    }

    fn migrate(&self) -> AppResult<()> {
        let conn = self.lock()?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                root_path TEXT NOT NULL DEFAULT '',
                folders_json TEXT NOT NULL DEFAULT '[]',
                name TEXT NOT NULL,
                default_engine TEXT,
                default_model TEXT,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS worktrees (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                path TEXT NOT NULL UNIQUE,
                branch TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                engine TEXT NOT NULL,
                label TEXT NOT NULL,
                home_dir TEXT,
                auth_kind TEXT NOT NULL DEFAULT 'unknown',
                is_default INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS threads (
                id TEXT PRIMARY KEY,
                project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                worktree_id TEXT REFERENCES worktrees(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS segments (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                seq INTEGER NOT NULL,
                engine TEXT NOT NULL,
                account_id TEXT NOT NULL REFERENCES accounts(id),
                native_id TEXT,
                status TEXT NOT NULL DEFAULT 'idle',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS handoffs (
                id TEXT PRIMARY KEY,
                segment_id TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
                mode TEXT NOT NULL,
                snapshot_path TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS quota_cache (
                account_id TEXT PRIMARY KEY,
                snapshot_json TEXT NOT NULL,
                fetched_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS thread_timelines (
                thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
                items_json TEXT NOT NULL DEFAULT '[]',
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_segments_thread_seq ON segments(thread_id, seq);
            CREATE INDEX IF NOT EXISTS idx_threads_project_updated ON threads(project_id, updated_at DESC);
            "#,
        )?;

        // Migrate legacy projects table to support multiple folders and default model
        let projects_needs_migration: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(projects)")?;
            let mut rows = stmt.query([])?;
            let mut has_folders_json = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "folders_json" {
                    has_folders_json = true;
                }
            }
            !has_folders_json
        };
        if projects_needs_migration {
            conn.execute_batch(
                r#"
                PRAGMA foreign_keys = OFF;
                CREATE TABLE projects_new (
                    id TEXT PRIMARY KEY,
                    root_path TEXT NOT NULL DEFAULT '',
                    folders_json TEXT NOT NULL DEFAULT '[]',
                    name TEXT NOT NULL,
                    default_engine TEXT,
                    default_model TEXT,
                    created_at INTEGER NOT NULL
                );
                INSERT INTO projects_new (id, root_path, folders_json, name, default_engine, default_model, created_at)
                SELECT
                    id,
                    root_path,
                    CASE
                        WHEN root_path IS NOT NULL AND length(trim(root_path)) > 0
                        THEN json_array(root_path)
                        ELSE '[]'
                    END,
                    name,
                    NULL,
                    NULL,
                    created_at
                FROM projects;
                DROP TABLE projects;
                ALTER TABLE projects_new RENAME TO projects;
                PRAGMA foreign_keys = ON;
                "#,
            )?;
        }

        // Migrate legacy threads table if project_id was NOT NULL
        let project_id_notnull: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(threads)")?;
            let mut rows = stmt.query([])?;
            let mut notnull = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                let nn: i64 = row.get(3)?;
                if name == "project_id" && nn != 0 {
                    notnull = true;
                }
            }
            notnull
        };
        if project_id_notnull {
            conn.execute_batch(
                r#"
                PRAGMA foreign_keys = OFF;
                CREATE TABLE threads_new (
                    id TEXT PRIMARY KEY,
                    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                    worktree_id TEXT REFERENCES worktrees(id) ON DELETE SET NULL,
                    title TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO threads_new (id, project_id, worktree_id, title, updated_at)
                SELECT id, project_id, worktree_id, title, updated_at FROM threads;
                DROP TABLE threads;
                ALTER TABLE threads_new RENAME TO threads;
                CREATE INDEX IF NOT EXISTS idx_threads_project_updated ON threads(project_id, updated_at DESC);
                PRAGMA foreign_keys = ON;
                "#,
            )?;
        }
        Ok(())
    }

    fn seed_defaults(&self) -> AppResult<()> {
        let conn = self.lock()?;
        let codex_home = dirs::home_dir()
            .map(|h| h.join(".codex").to_string_lossy().to_string());
        conn.execute(
            "INSERT OR IGNORE INTO accounts (id, engine, label, home_dir, auth_kind, is_default)
             VALUES (?1, 'codex', 'Codex 默认账号', ?2, 'default', 1)",
            params!["codex-default", codex_home],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO accounts (id, engine, label, home_dir, auth_kind, is_default)
             VALUES (?1, 'antigravity', 'Antigravity 默认账号', NULL, 'default', 1)",
            params!["antigravity-default"],
        )?;
        Ok(())
    }

    pub fn list_accounts(&self) -> AppResult<Vec<AccountRecord>> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            "SELECT id, engine, label, home_dir, auth_kind, is_default
             FROM accounts ORDER BY engine ASC, is_default DESC, label ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let is_default_int: i64 = row.get(5)?;
            Ok(AccountRecord {
                id: row.get(0)?,
                engine: row.get(1)?,
                label: row.get(2)?,
                home_dir: row.get(3)?,
                auth_kind: row.get(4)?,
                is_default: is_default_int != 0,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn get_account(&self, id: &str) -> AppResult<Option<AccountRecord>> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            "SELECT id, engine, label, home_dir, auth_kind, is_default
             FROM accounts WHERE id = ?1",
        )?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            let is_default_int: i64 = row.get(5)?;
            Ok(Some(AccountRecord {
                id: row.get(0)?,
                engine: row.get(1)?,
                label: row.get(2)?,
                home_dir: row.get(3)?,
                auth_kind: row.get(4)?,
                is_default: is_default_int != 0,
            }))
        } else {
            Ok(None)
        }
    }

    pub fn list_projects(&self) -> AppResult<Vec<Project>> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            "SELECT id, root_path, folders_json, name, default_engine, default_model, created_at
             FROM projects ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let root_path: String = row.get(1)?;
            let folders_json: String = row.get(2)?;
            let mut folders: Vec<String> =
                serde_json::from_str(&folders_json).unwrap_or_default();
            if folders.is_empty() && !root_path.trim().is_empty() {
                folders.push(root_path.clone());
            }
            Ok(Project {
                id: row.get(0)?,
                root_path,
                folders,
                name: row.get(3)?,
                default_engine: row.get(4)?,
                default_model: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn add_project(
        &self,
        name: Option<&str>,
        folders: &[String],
        default_engine: Option<&str>,
        default_model: Option<&str>,
    ) -> AppResult<Project> {
        let mut normalized_folders: Vec<String> = Vec::new();
        for raw in folders {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let normalized = std::fs::canonicalize(trimmed)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| trimmed.trim_end_matches('/').to_string());
            if !normalized_folders.iter().any(|existing| existing == &normalized) {
                normalized_folders.push(normalized);
            }
        }

        let root_path = normalized_folders.first().cloned().unwrap_or_default();
        let derived_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                if root_path.is_empty() {
                    None
                } else {
                    PathBuf::from(&root_path)
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                }
            })
            .unwrap_or_else(|| "未命名项目".to_string());

        let clean_engine = default_engine
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let clean_model = default_model
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        let folders_json = serde_json::to_string(&normalized_folders)
            .map_err(|e| AppError::Internal(format!("Failed to serialize folders: {e}")))?;

        let project = Project {
            id: Uuid::new_v4().to_string(),
            root_path,
            folders: normalized_folders,
            name: derived_name,
            default_engine: clean_engine,
            default_model: clean_model,
            created_at: Utc::now().timestamp(),
        };

        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO projects (id, root_path, folders_json, name, default_engine, default_model, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                project.id,
                project.root_path,
                folders_json,
                project.name,
                project.default_engine,
                project.default_model,
                project.created_at
            ],
        )?;
        Ok(project)
    }

    pub fn remove_project(&self, project_id: &str) -> AppResult<()> {
        let conn = self.lock()?;
        conn.execute("DELETE FROM projects WHERE id = ?1", params![project_id])?;
        Ok(())
    }

    pub fn list_threads(&self, project_id: Option<&str>) -> AppResult<Vec<ThreadRecord>> {
        let conn = self.lock()?;
        let query = if project_id.is_some() {
            "SELECT t.id, t.project_id, t.worktree_id, t.title, t.updated_at,
                    COALESCE(s.engine, 'codex'), COALESCE(s.account_id, 'codex-default'), s.native_id
             FROM threads t
             LEFT JOIN segments s ON s.id = (
                 SELECT s2.id FROM segments s2 WHERE s2.thread_id = t.id ORDER BY s2.seq DESC LIMIT 1
             )
             WHERE t.project_id = ?1
             ORDER BY t.updated_at DESC"
        } else {
            "SELECT t.id, t.project_id, t.worktree_id, t.title, t.updated_at,
                    COALESCE(s.engine, 'codex'), COALESCE(s.account_id, 'codex-default'), s.native_id
             FROM threads t
             LEFT JOIN segments s ON s.id = (
                 SELECT s2.id FROM segments s2 WHERE s2.thread_id = t.id ORDER BY s2.seq DESC LIMIT 1
             )
             ORDER BY t.updated_at DESC"
        };
        let mut stmt = conn.prepare(query)?;
        let mapper = |row: &rusqlite::Row<'_>| {
            Ok(ThreadRecord {
                id: row.get(0)?,
                project_id: row.get(1)?,
                worktree_id: row.get(2)?,
                title: row.get(3)?,
                updated_at: row.get(4)?,
                active_engine: row.get(5)?,
                active_account_id: row.get(6)?,
                active_native_id: row.get(7)?,
            })
        };
        let mut out = Vec::new();
        if let Some(pid) = project_id {
            for row in stmt.query_map(params![pid], mapper)? {
                out.push(row?);
            }
        } else {
            for row in stmt.query_map([], mapper)? {
                out.push(row?);
            }
        }
        Ok(out)
    }

    pub fn create_thread(
        &self,
        project_id: Option<&str>,
        title: &str,
        engine: &str,
        account_id: &str,
        native_id: Option<&str>,
    ) -> AppResult<(ThreadRecord, SegmentRecord)> {
        let now = Utc::now().timestamp();
        let thread_id = Uuid::new_v4().to_string();
        let segment_id = Uuid::new_v4().to_string();
        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO threads (id, project_id, worktree_id, title, updated_at)
             VALUES (?1, ?2, NULL, ?3, ?4)",
            params![thread_id, project_id, title, now],
        )?;
        conn.execute(
            "INSERT INTO segments (id, thread_id, seq, engine, account_id, native_id, status, created_at)
             VALUES (?1, ?2, 1, ?3, ?4, ?5, 'idle', ?6)",
            params![segment_id, thread_id, engine, account_id, native_id, now],
        )?;
        let thread = ThreadRecord {
            id: thread_id.clone(),
            project_id: project_id.map(str::to_owned),
            worktree_id: None,
            title: title.to_string(),
            updated_at: now,
            active_engine: engine.to_string(),
            active_account_id: account_id.to_string(),
            active_native_id: native_id.map(str::to_owned),
        };
        let segment = SegmentRecord {
            id: segment_id,
            thread_id,
            seq: 1,
            engine: engine.to_string(),
            account_id: account_id.to_string(),
            native_id: native_id.map(str::to_owned),
            status: "idle".to_string(),
            created_at: now,
        };
        Ok((thread, segment))
    }

    pub fn update_thread_native_id(
        &self,
        thread_id: &str,
        native_id: &str,
        title: Option<&str>,
    ) -> AppResult<()> {
        let now = Utc::now().timestamp();
        let conn = self.lock()?;
        conn.execute(
            "UPDATE segments SET native_id = ?1
             WHERE id = (SELECT id FROM segments WHERE thread_id = ?2 ORDER BY seq DESC LIMIT 1)",
            params![native_id, thread_id],
        )?;
        if let Some(t) = title {
            conn.execute(
                "UPDATE threads SET title = ?1, updated_at = ?2 WHERE id = ?3",
                params![t, now, thread_id],
            )?;
        } else {
            conn.execute(
                "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
                params![now, thread_id],
            )?;
        }
        Ok(())
    }

    pub fn add_segment(
        &self,
        thread_id: &str,
        engine: &str,
        account_id: &str,
        native_id: Option<&str>,
    ) -> AppResult<SegmentRecord> {
        let now = Utc::now().timestamp();
        let segment_id = Uuid::new_v4().to_string();
        let conn = self.lock()?;
        let next_seq: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(seq), 0) + 1 FROM segments WHERE thread_id = ?1",
                params![thread_id],
                |row| row.get(0),
            )?;
        conn.execute(
            "INSERT INTO segments (id, thread_id, seq, engine, account_id, native_id, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'idle', ?7)",
            params![segment_id, thread_id, next_seq, engine, account_id, native_id, now],
        )?;
        conn.execute(
            "UPDATE threads SET updated_at = ?1 WHERE id = ?2",
            params![now, thread_id],
        )?;
        Ok(SegmentRecord {
            id: segment_id,
            thread_id: thread_id.to_string(),
            seq: next_seq,
            engine: engine.to_string(),
            account_id: account_id.to_string(),
            native_id: native_id.map(str::to_owned),
            status: "idle".to_string(),
            created_at: now,
        })
    }

    pub fn delete_thread(&self, thread_id: &str) -> AppResult<()> {
        let conn = self.lock()?;
        conn.execute("DELETE FROM threads WHERE id = ?1", params![thread_id])?;
        Ok(())
    }

    pub fn get_thread_timeline(&self, thread_id: &str) -> AppResult<Vec<serde_json::Value>> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            "SELECT items_json FROM thread_timelines WHERE thread_id = ?1",
        )?;
        let mut rows = stmt.query(params![thread_id])?;
        if let Some(row) = rows.next()? {
            let raw: String = row.get(0)?;
            let parsed = serde_json::from_str::<Vec<serde_json::Value>>(&raw).unwrap_or_default();
            Ok(parsed)
        } else {
            Ok(Vec::new())
        }
    }

    pub fn save_thread_timeline(
        &self,
        thread_id: &str,
        items: &[serde_json::Value],
    ) -> AppResult<()> {
        let conn = self.lock()?;
        let exists: bool = conn
            .prepare("SELECT 1 FROM threads WHERE id = ?1")?
            .exists(params![thread_id])?;
        if !exists {
            return Ok(());
        }
        let json = serde_json::to_string(items)
            .map_err(|e| AppError::Internal(format!("Failed to serialize timeline: {e}")))?;
        let now = Utc::now().timestamp();
        conn.execute(
            "INSERT INTO thread_timelines (thread_id, items_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(thread_id) DO UPDATE SET items_json = excluded.items_json, updated_at = excluded.updated_at",
            params![thread_id, json, now],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> AppResult<AppSettings> {
        let conn = self.lock()?;
        let mut stmt =
            conn.prepare("SELECT value FROM app_settings WHERE key = 'workbench'")?;
        let mut rows = stmt.query([])?;
        if let Some(row) = rows.next()? {
            let raw: String = row.get(0)?;
            let parsed = serde_json::from_str::<AppSettings>(&raw).unwrap_or_default();
            Ok(normalize_settings(parsed))
        } else {
            Ok(AppSettings::default())
        }
    }

    pub fn save_settings(&self, input: &AppSettings) -> AppResult<AppSettings> {
        let normalized = normalize_settings(input.clone());
        let json = serde_json::to_string(&normalized)
            .map_err(|e| AppError::Internal(format!("Failed to serialize settings: {e}")))?;
        let now = Utc::now().timestamp();
        let conn = self.lock()?;
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES ('workbench', ?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![json, now],
        )?;
        Ok(normalized)
    }
}

fn clean_opt_str(val: Option<String>) -> Option<String> {
    val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn normalize_command_name(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('/')
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase()
}

fn normalize_custom_commands(commands: Vec<CustomChatCommand>) -> Vec<CustomChatCommand> {
    let mut out: Vec<CustomChatCommand> = Vec::new();
    for cmd in commands {
        let name = normalize_command_name(&cmd.name);
        let prompt = cmd.prompt.trim().to_string();
        if name.is_empty() || prompt.is_empty() {
            continue;
        }
        let engine = match cmd.engine.as_str() {
            "codex" => "codex".to_string(),
            "antigravity" => "antigravity".to_string(),
            _ => "all".to_string(),
        };
        let id = if cmd.id.trim().is_empty() {
            Uuid::new_v4().to_string()
        } else {
            cmd.id.trim().to_string()
        };
        let description = cmd.description.trim().to_string();
        if let Some(existing) = out
            .iter_mut()
            .find(|c| c.name == name && c.engine == engine)
        {
            existing.description = description;
            existing.prompt = prompt;
        } else {
            out.push(CustomChatCommand {
                id,
                name,
                description,
                prompt,
                engine,
            });
        }
    }
    out
}

fn normalize_settings(settings: AppSettings) -> AppSettings {
    let default_engine = match settings.default_engine.as_str() {
        "antigravity" => "antigravity".to_string(),
        _ => "codex".to_string(),
    };
    let default_handoff_mode = match settings.default_handoff_mode.as_str() {
        "full" => "full".to_string(),
        _ => "focused".to_string(),
    };
    AppSettings {
        default_engine,
        codex_default_model: clean_opt_str(settings.codex_default_model),
        codex_default_effort: clean_opt_str(settings.codex_default_effort),
        antigravity_default_model: clean_opt_str(settings.antigravity_default_model),
        antigravity_default_effort: clean_opt_str(settings.antigravity_default_effort),
        default_handoff_mode,
        custom_commands: normalize_custom_commands(settings.custom_commands),
    }
}
