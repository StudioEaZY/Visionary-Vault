use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::{json, Value};

use crate::db::VaultDb;
use crate::messages::SnapshotFormat;
use crate::CoreError;

fn git(repo: &Path, args: &[&str]) -> Result<Output, CoreError> {
    Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|err| CoreError::Validation(format!("could not run git: {err}")))
}

fn git_error(args: &[&str], output: &Output) -> CoreError {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    CoreError::Validation(format!(
        "git {} failed: {}",
        args.join(" "),
        if stderr.is_empty() { stdout } else { stderr }
    ))
}

fn git_ok(repo: &Path, args: &[&str]) -> Result<Output, CoreError> {
    let output = git(repo, args)?;
    if !output.status.success() {
        return Err(git_error(args, &output));
    }
    Ok(output)
}

fn git_text(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn validate_remote_url(remote_url: &str) -> Result<(), CoreError> {
    let trimmed = remote_url.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let rest = trimmed
            .split_once("://")
            .map(|(_, rest)| rest)
            .unwrap_or("");
        let authority = rest.split('/').next().unwrap_or("");
        if authority.contains('@') {
            return Err(CoreError::Validation(
                "remote URL must not embed credentials; use the system Git credential manager"
                    .into(),
            ));
        }
    }
    Ok(())
}

fn redact_remote_url(remote_url: &str) -> String {
    let lower = remote_url.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        if let Some((scheme, rest)) = remote_url.split_once("://") {
            let (authority, path) = match rest.split_once('/') {
                Some((authority, path)) => (authority, format!("/{path}")),
                None => (rest, String::new()),
            };
            if let Some((_, host)) = authority.rsplit_once('@') {
                return format!("{scheme}://***@{host}{path}");
            }
        }
    }
    remote_url.to_string()
}

fn ensure_repository(repo_dir: &Path) -> Result<bool, CoreError> {
    fs::create_dir_all(repo_dir)?;
    let check = git(repo_dir, &["rev-parse", "--show-toplevel"])?;
    if check.status.success() {
        let root = git_text(&check);
        let root = fs::canonicalize(&root).unwrap_or_else(|_| PathBuf::from(&root));
        let requested = fs::canonicalize(repo_dir).unwrap_or_else(|_| repo_dir.to_path_buf());
        if root != requested {
            return Err(CoreError::Validation(format!(
                "snapshot sync folder must be its own Git repository root (found repository root at {})",
                root.to_string_lossy()
            )));
        }
        return Ok(false);
    }
    git_ok(repo_dir, &["init"])?;
    Ok(true)
}

fn origin_url(repo_dir: &Path) -> Option<String> {
    git(repo_dir, &["remote", "get-url", "origin"])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| git_text(&output))
        .filter(|url| !url.is_empty())
}

fn configure_remote(repo_dir: &Path, remote_url: &str) -> Result<(), CoreError> {
    validate_remote_url(remote_url)?;
    if origin_url(repo_dir).is_some() {
        git_ok(repo_dir, &["remote", "set-url", "origin", remote_url])?;
    } else {
        git_ok(repo_dir, &["remote", "add", "origin", remote_url])?;
    }
    Ok(())
}

fn current_branch(repo_dir: &Path) -> Result<String, CoreError> {
    let symbolic = git(repo_dir, &["symbolic-ref", "--short", "HEAD"])?;
    let branch = if symbolic.status.success() {
        git_text(&symbolic)
    } else {
        git_text(&git_ok(repo_dir, &["rev-parse", "--abbrev-ref", "HEAD"])?)
    };
    if branch.is_empty() || branch == "HEAD" {
        return Err(CoreError::Validation(
            "Git sync requires a checked-out branch, not a detached HEAD".into(),
        ));
    }
    Ok(branch)
}

fn has_upstream(repo_dir: &Path) -> bool {
    git(
        repo_dir,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .is_some_and(|output| output.status.success())
}

fn remote_branch_exists(repo_dir: &Path, branch: &str) -> bool {
    git(repo_dir, &["ls-remote", "--heads", "origin", branch])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| !git_text(&output).is_empty())
        .unwrap_or(false)
}

pub fn git_sync(
    vault: &VaultDb,
    repo_dir: &str,
    remote_url: Option<&str>,
    message: Option<&str>,
) -> Result<Value, CoreError> {
    let repo_dir = repo_dir.trim();
    if repo_dir.is_empty() {
        return Err(CoreError::Validation(
            "Git sync requires a repository folder".into(),
        ));
    }
    let repo_path = PathBuf::from(repo_dir);
    let remote = remote_url
        .map(str::trim)
        .filter(|url| !url.is_empty());
    if let Some(url) = remote {
        validate_remote_url(url)?;
    }
    let initialized = ensure_repository(&repo_path)?;
    if let Some(url) = remote {
        configure_remote(&repo_path, url)?;
    }
    let effective_remote = origin_url(&repo_path);
    let branch = current_branch(&repo_path)?;

    let jsonl_path = repo_path.join("vault.jsonl");
    let turtle_path = repo_path.join("vault.ttl");
    crate::snapshot::export_snapshot(
        vault,
        SnapshotFormat::Jsonl,
        Some(jsonl_path.to_string_lossy().as_ref()),
    )?;
    crate::snapshot::export_snapshot(
        vault,
        SnapshotFormat::Turtle,
        Some(turtle_path.to_string_lossy().as_ref()),
    )?;

    git_ok(&repo_path, &["add", "--", "vault.jsonl", "vault.ttl"])?;
    let staged = git(
        &repo_path,
        &["diff", "--cached", "--quiet", "--", "vault.jsonl", "vault.ttl"],
    )?;
    let has_staged_changes = !staged.status.success();
    let commit_message = message
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Update Visionary Vault snapshot");
    let mut committed = false;
    if has_staged_changes {
        git_ok(
            &repo_path,
            &[
                "commit",
                "-m",
                commit_message,
                "--",
                "vault.jsonl",
                "vault.ttl",
            ],
        )?;
        committed = true;
    }
    let mut pushed = false;
    if let Some(origin) = &effective_remote {
        if has_upstream(&repo_path) {
            git_ok(&repo_path, &["pull", "--rebase", "--autostash"])?;
            git_ok(&repo_path, &["push"])?;
            pushed = true;
        } else if remote_branch_exists(&repo_path, &branch) {
            git_ok(
                &repo_path,
                &["pull", "--rebase", "--autostash", "origin", &branch],
            )?;
            git_ok(&repo_path, &["push", "-u", "origin", &branch])?;
            pushed = true;
        } else {
            git_ok(&repo_path, &["push", "-u", "origin", &branch])?;
            pushed = true;
        }
        let _ = origin;
    }
    let commit_sha = git(&repo_path, &["rev-parse", "HEAD"])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| git_text(&output))
        .unwrap_or_default();
    let jsonl_bytes = fs::metadata(&jsonl_path).map(|meta| meta.len()).unwrap_or(0);
    let turtle_bytes = fs::metadata(&turtle_path).map(|meta| meta.len()).unwrap_or(0);

    Ok(json!({
        "synced": true,
        "repo_dir": repo_path.to_string_lossy(),
        "initialized": initialized,
        "branch": branch,
        "remote": effective_remote.as_deref().map(redact_remote_url),
        "committed": committed,
        "pushed": pushed,
        "up_to_date": !committed,
        "commit_sha": commit_sha,
        "message": commit_message,
        "files": [
            { "path": "vault.jsonl", "bytes": jsonl_bytes },
            { "path": "vault.ttl", "bytes": turtle_bytes },
        ],
        "credentials": "system Git credential manager or SSH agent; no PAT is stored by Visionary Vault",
        "force_push": false,
    }))
}
