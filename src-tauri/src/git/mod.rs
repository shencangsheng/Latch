use crate::error::AppResult;
use serde::Serialize;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileDiff {
    pub path: String,
    pub added: i64,
    pub removed: i64,
    pub patch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusSummary {
    pub branch: Option<String>,
    pub total_added: i64,
    pub total_removed: i64,
    pub files: Vec<GitFileDiff>,
}

pub fn git_diff_summary(cwd: &str) -> AppResult<GitStatusSummary> {
    if !std::path::Path::new(cwd).is_dir() {
        return Ok(GitStatusSummary {
            branch: None,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        });
    }

    let branch = Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .current_dir(cwd)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let numstat = Command::new("git")
        .args(["diff", "--numstat", "HEAD"])
        .current_dir(cwd)
        .output();

    let Ok(numstat_out) = numstat else {
        return Ok(GitStatusSummary {
            branch,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        });
    };

    if !numstat_out.status.success() {
        return Ok(GitStatusSummary {
            branch,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        });
    }

    let stdout = String::from_utf8_lossy(&numstat_out.stdout);
    let mut files = Vec::new();
    let mut total_added = 0i64;
    let mut total_removed = 0i64;

    for line in stdout.lines() {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 3 {
            continue;
        }
        let added = parts[0].parse::<i64>().unwrap_or(0);
        let removed = parts[1].parse::<i64>().unwrap_or(0);
        let path = parts[2].to_string();
        total_added += added;
        total_removed += removed;

        let patch = Command::new("git")
            .args(["diff", "-U3", "HEAD", "--", &path])
            .current_dir(cwd)
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();

        files.push(GitFileDiff {
            path,
            added,
            removed,
            patch,
        });
    }

    Ok(GitStatusSummary {
        branch,
        total_added,
        total_removed,
        files,
    })
}
