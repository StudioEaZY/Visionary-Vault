use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use vvault_core::{parse_dot_op, Dispatcher, ParsedOp};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("{prefix}_{nanos}_{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: Value) -> Value {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(message) => {
            dispatcher.dispatch(message).expect("dispatch should succeed").payload
        }
        ParsedOp::Query(query) => dispatcher.query(query).expect("query should succeed"),
    }
}

fn call_op_err(dispatcher: &mut Dispatcher, op: &str, params: Value) -> bool {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(message) => dispatcher.dispatch(message).is_err(),
        ParsedOp::Query(query) => dispatcher.query(query).is_err(),
    }
}

fn git(args: &[&str], cwd: &std::path::Path) -> String {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .expect("git should run");
    assert!(
        output.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

#[test]
fn git_sync_commits_snapshots_pushes_without_force_and_rejects_embedded_credentials() {
    let available = Command::new("git")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false);
    if !available {
        eprintln!("git is not installed; skipping Git sync roundtrip test");
        return;
    }
    let tmp = TempDir::new("vvault_git_sync");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let repo_dir = tmp.0.join("sync-repo");
    let remote_dir = tmp.0.join("remote.git");
    fs::create_dir_all(&vault_dir).unwrap();
    fs::create_dir_all(&remote_dir).unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("GIT_TERMINAL_PROMPT", "0");
    std::env::set_var("GIT_AUTHOR_NAME", "Visionary Vault Test");
    std::env::set_var("GIT_AUTHOR_EMAIL", "vvault-test@example.invalid");
    std::env::set_var("GIT_COMMITTER_NAME", "Visionary Vault Test");
    std::env::set_var("GIT_COMMITTER_EMAIL", "vvault-test@example.invalid");

    git(&["init", "--bare"], &remote_dir);
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Git Sync Vault" }),
    );
    call_op(
        &mut dispatcher,
        "entry.create_virtual",
        json!({ "title": "Synced Note", "file_type": "md", "note": "Roundtrip" }),
    );

    let first = call_op(
        &mut dispatcher,
        "snapshot.git_sync",
        json!({
            "repo_dir": repo_dir.to_string_lossy(),
            "remote_url": remote_dir.to_string_lossy(),
            "message": "Initial snapshot"
        }),
    );
    assert_eq!(first["synced"], json!(true));
    assert_eq!(first["initialized"], json!(true));
    assert_eq!(first["committed"], json!(true));
    assert_eq!(first["pushed"], json!(true));
    assert_eq!(first["force_push"], json!(false));
    let branch = first["branch"].as_str().unwrap().to_string();
    assert!(repo_dir.join("vault.jsonl").is_file());
    assert!(repo_dir.join("vault.ttl").is_file());
    assert_eq!(
        git(&["rev-list", "--count", "HEAD"], &repo_dir),
        "1"
    );
    assert_eq!(
        git(&["rev-list", "--count", &branch], &remote_dir),
        "1"
    );
    assert_eq!(
        git(&["remote", "get-url", "origin"], &repo_dir),
        remote_dir.to_string_lossy()
    );

    let second = call_op(
        &mut dispatcher,
        "snapshot.git_sync",
        json!({
            "repo_dir": repo_dir.to_string_lossy(),
            "message": "No-op snapshot"
        }),
    );
    assert_eq!(second["committed"], json!(false));
    assert_eq!(second["up_to_date"], json!(true));
    assert_eq!(
        git(&["rev-list", "--count", "HEAD"], &repo_dir),
        "1"
    );

    call_op(
        &mut dispatcher,
        "entry.create_virtual",
        json!({ "title": "Second Note", "file_type": "md", "note": "Changed" }),
    );
    let third = call_op(
        &mut dispatcher,
        "snapshot.git_sync",
        json!({
            "repo_dir": repo_dir.to_string_lossy(),
            "message": "Add second note"
        }),
    );
    assert_eq!(third["committed"], json!(true));
    assert_eq!(third["pushed"], json!(true));
    assert_eq!(
        git(&["rev-list", "--count", "HEAD"], &repo_dir),
        "2"
    );
    assert_eq!(
        git(&["rev-list", "--count", &branch], &remote_dir),
        "2"
    );

    assert!(
        call_op_err(
            &mut dispatcher,
            "snapshot.git_sync",
            json!({
                "repo_dir": repo_dir.to_string_lossy(),
                "remote_url": "https://user:token@example.com/private.git"
            })
        ),
        "embedded HTTPS credentials must be rejected"
    );
    assert_eq!(
        git(&["remote", "get-url", "origin"], &repo_dir),
        remote_dir.to_string_lossy(),
        "rejected credentials must not overwrite the remote"
    );
}
