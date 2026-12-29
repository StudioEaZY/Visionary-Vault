use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use image::{ImageFormat, Rgba, RgbaImage};
use serde_json::json;
use vvault_core::{
    compute_quick_hash_blake3, entry_thumb_path, parse_dot_op, Dispatcher, ParsedOp,
};

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: serde_json::Value) -> serde_json::Value {
    match parse_dot_op(op, params).unwrap() {
        ParsedOp::Message(message) => dispatcher.dispatch(message).unwrap().payload,
        ParsedOp::Query(query) => dispatcher.query(query).unwrap(),
    }
}

#[test]
fn attaching_a_root_backfills_palette_when_thumbnail_already_exists() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root_dir = std::env::temp_dir().join(format!("vvault_palette_root_{nanos}_{}", std::process::id()));
    let vault_dir = std::env::temp_dir().join(format!("vvault_palette_vault_{nanos}_{}", std::process::id()));
    fs::create_dir_all(&root_dir).unwrap();
    let image_path = root_dir.join("red.png");
    RgbaImage::from_pixel(32, 32, Rgba([255, 0, 0, 255]))
        .save_with_format(&image_path, ImageFormat::Png)
        .unwrap();

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Palette Backfill" }),
    );
    let (quick_hash, _) = compute_quick_hash_blake3(&image_path).unwrap();
    let thumb_path = entry_thumb_path(&vault_dir, &quick_hash);
    fs::create_dir_all(thumb_path.parent().unwrap()).unwrap();
    RgbaImage::from_pixel(32, 32, Rgba([0, 255, 255, 255]))
        .save_with_format(&thumb_path, ImageFormat::WebP)
        .unwrap();
    assert!(thumb_path.is_file(), "test setup must pre-create the cached thumbnail");

    let root = call_op(
        &mut dispatcher,
        "root.add",
        json!({ "label": "Assets", "abs_path": root_dir.to_string_lossy() }),
    );
    call_op(
        &mut dispatcher,
        "root.scan",
        json!({ "root_id": root["root_id"].as_i64().unwrap() }),
    );
    let window = call_op(
        &mut dispatcher,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 1 }),
    );
    let id = window["window"][0]["id"].as_i64().unwrap();
    let detail = call_op(&mut dispatcher, "entry.get_detail", json!({ "entry_id": id }));
    let palette = detail["palette"].as_array().unwrap();
    assert!(!palette.is_empty(), "palette should backfill from the cached thumbnail");
    assert_ne!(palette[0], json!("#ff0000"), "source was not decoded because the cached thumbnail should be used");

    drop(dispatcher);
    let _ = fs::remove_dir_all(&root_dir);
    let _ = fs::remove_dir_all(&vault_dir);
}
