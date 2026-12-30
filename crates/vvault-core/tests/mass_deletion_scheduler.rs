use std::fs;
use std::path::PathBuf;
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

#[test]
fn scheduler_script_is_opt_in_and_removed_when_disabled_or_vault_deleted() {
    let tmp = TempDir::new("vvault_scheduler");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    fs::create_dir_all(&vault_dir).unwrap();
    let fake_cli = tmp.0.join("vvault.exe");
    fs::write(&fake_cli, b"fake cli for scheduler test").unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", tmp.0.join("goodbye"));
    std::env::set_var("VVAULT_SCHEDULER_DRY_RUN", "1");
    std::env::set_var("VVAULT_CLI_PATH", &fake_cli);

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Scheduler Vault" }),
    );

    let enabled = call_op(
        &mut dispatcher,
        "vault.set_mass_deletion_scheduler",
        json!({ "enabled": true }),
    );
    assert_eq!(enabled["enabled"], json!(true));
    assert_eq!(enabled["supported"], json!(cfg!(target_os = "windows")));
    assert_eq!(enabled["dry_run"], json!(true));
    assert_eq!(enabled["never_auto_deletes"], json!(true));
    let task_name = enabled["task_name"].as_str().unwrap();
    assert!(task_name.starts_with("VisionaryVault-MassDeletionSweep-"));
    let script_path = PathBuf::from(enabled["script_path"].as_str().unwrap());
    assert!(script_path.is_file());
    let script = fs::read_to_string(&script_path).unwrap();
    assert!(script.contains("--vault"));
    assert!(script.contains("root.scan"));
    assert!(script.contains(&fake_cli.to_string_lossy().to_string()));

    let settings = call_op(&mut dispatcher, "vault.settings", json!({}));
    assert_eq!(
        settings["mass_deletion_scheduler_enabled"],
        json!(true)
    );

    let disabled = call_op(
        &mut dispatcher,
        "vault.set_mass_deletion_scheduler",
        json!({ "enabled": false }),
    );
    assert_eq!(disabled["enabled"], json!(false));
    assert!(!script_path.exists(), "disable must remove the wrapper script");
    let settings = call_op(&mut dispatcher, "vault.settings", json!({}));
    assert_eq!(
        settings["mass_deletion_scheduler_enabled"],
        json!(false)
    );

    let enabled_again = call_op(
        &mut dispatcher,
        "vault.set_mass_deletion_scheduler",
        json!({ "enabled": true }),
    );
    let script_path = PathBuf::from(enabled_again["script_path"].as_str().unwrap());
    assert!(script_path.is_file());
    let deleted = call_op(
        &mut dispatcher,
        "vault.delete",
        json!({ "vault_dir": vault_dir.to_string_lossy() }),
    );
    assert_eq!(deleted["deleted"], json!(true));
    assert!(
        !script_path.exists(),
        "deleting a vault must remove its scheduler script"
    );

    let second_vault = tmp.0.join("vault-2");
    fs::create_dir_all(&second_vault).unwrap();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": second_vault.to_string_lossy(), "name": "Second Scheduler Vault" }),
    );
    let second_enabled = call_op(
        &mut dispatcher,
        "vault.set_mass_deletion_scheduler",
        json!({ "enabled": true }),
    );
    let second_script = PathBuf::from(second_enabled["script_path"].as_str().unwrap());
    assert!(second_script.is_file());
    let left = call_op(
        &mut dispatcher,
        "vault.leave",
        json!({ "confirm": "LEAVE", "purge_app_data": false }),
    );
    assert_eq!(left["left"], json!(true));
    assert!(
        !second_script.exists(),
        "permanent leave must remove the scheduler script"
    );
}
