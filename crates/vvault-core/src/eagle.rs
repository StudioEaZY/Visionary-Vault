use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use image::ImageFormat;
use rayon::prelude::*;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{hex_to_rgb_oklab, now_iso, refresh_entry_fts, slugify_tag, VaultDb};
use crate::fs_engine::{compute_quick_hash_blake3, spawn_background_thumb_worker};
use crate::media::{is_animated_file, mime_type_for_ext, probe_dimensions};
use crate::messages::StateDelta;
use crate::shadow;
use crate::CoreError;

const KNOWN_ROOT_KEYS: &[&str] = &[
    "applicationVersion",
    "folders",
    "modificationTime",
    "quickAccess",
    "smartFolders",
    "tagsGroups",
];

const KNOWN_ITEM_KEYS: &[&str] = &[
    "annotation",
    "btime",
    "deletedTime",
    "duration",
    "ext",
    "folders",
    "fontMetas",
    "height",
    "id",
    "isDeleted",
    "lastModified",
    "modificationTime",
    "mtime",
    "name",
    "noPreview",
    "noThumbnail",
    "palettes",
    "removeThumbnail",
    "resolutionHeight",
    "resolutionWidth",
    "size",
    "star",
    "tags",
    "text",
    "url",
    "width",
];

fn is_natively_supported_ext(ext: &str) -> bool {
    matches!(
        ext,
        "jpg"
            | "jpeg"
            | "png"
            | "apng"
            | "webp"
            | "avif"
            | "gif"
            | "svg"
            | "bmp"
            | "ico"
            | "tiff"
            | "tif"
            | "psd"
            | "psb"
            | "ai"
            | "afphoto"
            | "afdesign"
            | "afpub"
            | "af"
            | "pdf"
            | "docx"
            | "md"
            | "txt"
            | "log"
            | "json"
            | "colour"
            | "zip"
            | "mp4"
            | "webm"
            | "mov"
            | "mkv"
            | "avi"
            | "mp3"
            | "wav"
            | "ogg"
            | "flac"
            | "m4a"
            | "glb"
            | "gltf"
            | "ttf"
            | "otf"
            | "woff"
            | "woff2"
            | "rs"
            | "ts"
            | "tsx"
            | "js"
            | "html"
            | "css"
            | "url"
    ) || mime_type_for_ext(ext) != "application/octet-stream"
}

fn eagle_icon_color_to_hex(name: Option<&str>) -> Option<String> {
    match name.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("red") => Some("#ef4444".into()),
        Some("orange") => Some("#f97316".into()),
        Some("yellow") => Some("#eab308".into()),
        Some("green") => Some("#22c55e".into()),
        Some("aqua") | Some("cyan") | Some("teal") => Some("#06b6d4".into()),
        Some("blue") => Some("#3b82f6".into()),
        Some("purple") | Some("violet") => Some("#a855f7".into()),
        Some("pink") => Some("#ec4899".into()),
        Some("grey") | Some("gray") => Some("#64748b".into()),
        Some(other) if other.starts_with('#') => Some(other.to_string()),
        _ => None,
    }
}

fn val_to_string_vec(v: Option<&Value>, quirk_log: &mut bool) -> Vec<String> {
    match v {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect(),
        Some(Value::String(s)) => {
            if s.is_empty() {
                *quirk_log = true;
            }
            vec![]
        }
        _ => vec![],
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EagleDiagnostic {
    pub severity: String,
    pub code: String,
    pub count: usize,
    pub eagle_id: Option<String>,
    pub rel_path: Option<String>,
    pub summary: String,
    pub raw_excerpt: Option<String>,
    pub recommendation: String,
}

#[derive(Debug, Clone)]
struct ParsedFolderDef {
    id: String,
    name: String,
    parent_id: Option<String>,
    description: String,
    color: Option<String>,
    icon_color_name: Option<String>,
    tags: Vec<String>,
    has_password: bool,
    children_ids: Vec<String>,
}

#[derive(Debug, Clone)]
struct ParsedEagleItem {
    id: String,
    info_dir_name: String,
    #[allow(dead_code)]
    info_dir_abs: PathBuf,
    media_abs: Option<PathBuf>,
    thumb_abs: Option<PathBuf>,
    name: String,
    ext: String,
    size_bytes: u64,
    width: u32,
    height: u32,
    duration_ms: Option<i64>,
    star: Option<i64>,
    text_content: Option<String>,
    font_metas_json: Option<String>,
    btime_ms: i64,
    mtime_ms: i64,
    mod_time_ms: i64,
    deleted_time_ms: Option<i64>,
    is_deleted: bool,
    no_thumbnail: bool,
    url: String,
    annotation: String,
    tags: Vec<String>,
    folders: Vec<String>,
    palettes: Vec<String>,
    used_id_filename_fallback: bool,
    unknown_keys: Vec<(String, String)>,
    extra_files: Vec<String>,
    hash_key_quirks: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EagleGhostFolder {
    pub id: String,
    pub name: String,
    pub description: String,
    pub color: Option<String>,
    pub icon_color_name: Option<String>,
    pub tags: Vec<String>,
    pub quick_access: bool,
    pub has_password: bool,
    pub direct_count: usize,
    pub recursive_count: usize,
    pub sample_items: Vec<Value>,
    pub children: Vec<EagleGhostFolder>,
}

#[derive(Debug, Clone)]
struct EagleRootBundle {
    application_version: String,
    folders_by_id: HashMap<String, ParsedFolderDef>,
    root_folder_ids: Vec<String>,
    tags_groups: Vec<(String, String, Vec<String>)>,
    quick_access_folder_ids: HashSet<String>,
    history_tags: Vec<String>,
    #[allow(dead_code)]
    starred_tags: Vec<String>,
    diagnostics: Vec<EagleDiagnostic>,
}

fn parse_eagle_root(lib_path: &Path) -> Result<EagleRootBundle, CoreError> {
    let meta_path = lib_path.join("metadata.json");
    if !meta_path.is_file() {
        return Err(CoreError::Validation(format!(
            "Not a valid Eagle library (metadata.json missing at {})",
            lib_path.display()
        )));
    }
    let images_dir = lib_path.join("images");
    if !images_dir.is_dir() {
        return Err(CoreError::Validation(format!(
            "Not a valid Eagle library (images/ missing at {})",
            lib_path.display()
        )));
    }

    let raw_text = fs::read_to_string(&meta_path)?;
    let root_val: Value = serde_json::from_str(&raw_text)
        .map_err(|e| CoreError::Validation(format!("Invalid Eagle metadata.json: {e}")))?;
    let root_obj = root_val
        .as_object()
        .ok_or_else(|| CoreError::Validation("Eagle metadata.json root must be a JSON object".into()))?;

    let mut diagnostics: Vec<EagleDiagnostic> = Vec::new();
    for (k, v) in root_obj {
        if !KNOWN_ROOT_KEYS.contains(&k.as_str()) {
            let excerpt = serde_json::to_string(v).unwrap_or_default();
            diagnostics.push(EagleDiagnostic {
                severity: "new_schema".into(),
                code: "UNKNOWN_ROOT_KEY".into(),
                count: 1,
                eagle_id: None,
                rel_path: Some("metadata.json".into()),
                summary: format!("Unrecognized root key '{k}' in Eagle metadata.json"),
                raw_excerpt: Some(excerpt.chars().take(240).collect()),
                recommendation: "Share this key + excerpt in developer diagnostics so vVault can map it cleanly.".into(),
            });
        }
    }

    let app_ver = root_obj
        .get("applicationVersion")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();

    if let Some(Value::Array(sf)) = root_obj.get("smartFolders") {
        if !sf.is_empty() {
            diagnostics.push(EagleDiagnostic {
                severity: "new_schema".into(),
                code: "NON_EMPTY_SMART_FOLDERS".into(),
                count: sf.len(),
                eagle_id: None,
                rel_path: Some("metadata.json".into()),
                summary: format!("{} Eagle smartFolder definition(s) found (not auto-converted into vVault saved searches)", sf.len()),
                raw_excerpt: serde_json::to_string(&sf[0]).ok().map(|s| s.chars().take(260).collect()),
                recommendation: "Use saved smart folder JSON excerpt to add saved-filter rules if needed.".into(),
            });
        }
    }

    let mut quick_access_ids = HashSet::new();
    if let Some(Value::Array(qa)) = root_obj.get("quickAccess") {
        for item in qa {
            if item.get("type").and_then(Value::as_str) == Some("folder") {
                if let Some(fid) = item.get("id").and_then(Value::as_str) {
                    quick_access_ids.insert(fid.to_string());
                }
            }
        }
    }

    let mut folders_by_id: HashMap<String, ParsedFolderDef> = HashMap::new();
    let mut root_folder_ids: Vec<String> = Vec::new();
    let mut empty_str_quirks = 0usize;
    let mut password_folders = 0usize;

    fn walk_folders(
        arr: &[Value],
        parent_id: Option<String>,
        folders_by_id: &mut HashMap<String, ParsedFolderDef>,
        empty_str_quirks: &mut usize,
        password_folders: &mut usize,
    ) -> Vec<String> {
        let mut ids = Vec::new();
        for fval in arr {
            let Some(fobj) = fval.as_object() else {
                continue;
            };
            let id = fobj
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let name = fobj
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Untitled Folder")
                .to_string();
            let description = fobj
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let icon_color_name = fobj
                .get("iconColor")
                .and_then(Value::as_str)
                .map(str::to_string);
            let color = eagle_icon_color_to_hex(icon_color_name.as_deref());
            let mut tags_quirk = false;
            let tags = val_to_string_vec(fobj.get("tags"), &mut tags_quirk);
            if tags_quirk {
                *empty_str_quirks += 1;
            }
            let has_password = !fobj
                .get("password")
                .and_then(Value::as_str)
                .unwrap_or("")
                .is_empty();
            if has_password {
                *password_folders += 1;
            }

            let children_ids = match fobj.get("children") {
                Some(Value::Array(ch)) => walk_folders(
                    ch,
                    Some(id.clone()),
                    folders_by_id,
                    empty_str_quirks,
                    password_folders,
                ),
                Some(Value::String(s)) if s.is_empty() => {
                    *empty_str_quirks += 1;
                    vec![]
                }
                _ => vec![],
            };

            ids.push(id.clone());
            folders_by_id.insert(
                id.clone(),
                ParsedFolderDef {
                    id,
                    name,
                    parent_id: parent_id.clone(),
                    description,
                    color,
                    icon_color_name,
                    tags,
                    has_password,
                    children_ids,
                },
            );
        }
        ids
    }

    if let Some(Value::Array(top_folders)) = root_obj.get("folders") {
        root_folder_ids = walk_folders(
            top_folders,
            None,
            &mut folders_by_id,
            &mut empty_str_quirks,
            &mut password_folders,
        );
    }

    if empty_str_quirks > 0 {
        diagnostics.push(EagleDiagnostic {
            severity: "quirk_handled".into(),
            code: "EMPTY_STRING_ARRAY_QUIRK".into(),
            count: empty_str_quirks,
            eagle_id: None,
            rel_path: Some("metadata.json".into()),
            summary: format!("Eagle serialized empty `children` or `tags` arrays as `\"\"` string in {empty_str_quirks} folder place(s)"),
            raw_excerpt: Some(r#""children": "", "tags": """#.into()),
            recommendation: "Normalized automatically to empty list []. Zero data loss.".into(),
        });
    }
    if password_folders > 0 {
        diagnostics.push(EagleDiagnostic {
            severity: "warning".into(),
            code: "PASSWORD_PROTECTED_FOLDER".into(),
            count: password_folders,
            eagle_id: None,
            rel_path: Some("metadata.json".into()),
            summary: format!("{password_folders} Eagle folder(s) had a folder password flag set (folder locks are not ported)"),
            raw_excerpt: None,
            recommendation: "Verify folder visibility inside vVault before retiring Eagle.".into(),
        });
    }

    let mut tags_groups = Vec::new();
    if let Some(Value::Array(tgs)) = root_obj.get("tagsGroups") {
        for tg in tgs {
            if let Some(obj) = tg.as_object() {
                let id = obj
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| Uuid::new_v4().to_string());
                let name = obj
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("Tag Group")
                    .to_string();
                let mut q = false;
                let tags = val_to_string_vec(obj.get("tags"), &mut q);
                tags_groups.push((id, name, tags));
            }
        }
    }

    let mut history_tags = Vec::new();
    let mut starred_tags = Vec::new();
    let tags_json_path = lib_path.join("tags.json");
    if tags_json_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&tags_json_path) {
            if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(&raw) {
                let mut q = false;
                history_tags = val_to_string_vec(obj.get("historyTags"), &mut q);
                starred_tags = val_to_string_vec(obj.get("starredTags"), &mut q);
            }
        }
    }

    for aux in ["actions.json", "saved-filters.json"] {
        let p = lib_path.join(aux);
        if p.is_file() {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&raw) {
                    if !arr.is_empty() {
                        diagnostics.push(EagleDiagnostic {
                            severity: "new_schema".into(),
                            code: "NON_EMPTY_AUXILIARY_FILE".into(),
                            count: arr.len(),
                            eagle_id: None,
                            rel_path: Some(aux.into()),
                            summary: format!("{aux} contains {} rule(s)/preset(s) in this Eagle library", arr.len()),
                            raw_excerpt: serde_json::to_string(&arr[0]).ok().map(|s| s.chars().take(240).collect()),
                            recommendation: "Export/save rule definitions if you want matching presets recreated in vVault.".into(),
                        });
                    }
                }
            }
        }
    }

    Ok(EagleRootBundle {
        application_version: app_ver,
        folders_by_id,
        root_folder_ids,
        tags_groups,
        quick_access_folder_ids: quick_access_ids,
        history_tags,
        starred_tags,
        diagnostics,
    })
}

fn parse_eagle_items(lib_path: &Path) -> Result<(Vec<ParsedEagleItem>, Vec<EagleDiagnostic>), CoreError> {
    let images_dir = lib_path.join("images");
    let info_dirs: Vec<PathBuf> = fs::read_dir(&images_dir)?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_dir()
                && p.file_name()
                    .and_then(|s| s.to_str())
                    .is_some_and(|n| n.ends_with(".info"))
        })
        .collect();

    let results: Vec<Result<ParsedEagleItem, Box<EagleDiagnostic>>> = info_dirs
        .par_iter()
        .map(|dir_path| {
            let dir_name = dir_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let dir_id = dir_name.trim_end_matches(".info").to_string();
            let meta_path = dir_path.join("metadata.json");
            if !meta_path.is_file() {
                return Err(Box::new(EagleDiagnostic {
                    severity: "warning".into(),
                    code: "INFO_MISSING_METADATA_JSON".into(),
                    count: 1,
                    eagle_id: Some(dir_id),
                    rel_path: Some(format!("images/{dir_name}")),
                    summary: format!(".info folder '{dir_name}' has no metadata.json"),
                    raw_excerpt: None,
                    recommendation: "Verify if this is an incomplete Eagle write or orphaned folder.".into(),
                }));
            }
            let raw = fs::read_to_string(&meta_path).map_err(|e| {
                Box::new(EagleDiagnostic {
                    severity: "error".into(),
                    code: "METADATA_READ_ERROR".into(),
                    count: 1,
                    eagle_id: Some(dir_id.clone()),
                    rel_path: Some(format!("images/{dir_name}/metadata.json")),
                    summary: format!("Failed reading metadata.json: {e}"),
                    raw_excerpt: None,
                    recommendation: "Check file permissions or disk health.".into(),
                })
            })?;
            let val: Value = serde_json::from_str(&raw).map_err(|e| {
                Box::new(EagleDiagnostic {
                    severity: "error".into(),
                    code: "METADATA_PARSE_ERROR".into(),
                    count: 1,
                    eagle_id: Some(dir_id.clone()),
                    rel_path: Some(format!("images/{dir_name}/metadata.json")),
                    summary: format!("Invalid JSON in metadata.json: {e}"),
                    raw_excerpt: Some(raw.chars().take(240).collect()),
                    recommendation: "Inspect malformed JSON snippet.".into(),
                })
            })?;
            let Some(obj) = val.as_object() else {
                return Err(Box::new(EagleDiagnostic {
                    severity: "error".into(),
                    code: "METADATA_NOT_OBJECT".into(),
                    count: 1,
                    eagle_id: Some(dir_id),
                    rel_path: Some(format!("images/{dir_name}/metadata.json")),
                    summary: "metadata.json root is not an object".into(),
                    raw_excerpt: None,
                    recommendation: "Inspect JSON structure.".into(),
                }));
            };

            let id = obj
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or(&dir_id)
                .to_string();
            let name = obj
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or(&id)
                .to_string();
            let ext = obj
                .get("ext")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .trim_start_matches('.')
                .to_ascii_lowercase();
            let size_bytes = obj.get("size").and_then(Value::as_u64).unwrap_or(0);
            let raw_width = obj.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
            let raw_height = obj.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
            let res_width = obj
                .get("resolutionWidth")
                .and_then(Value::as_u64)
                .unwrap_or(0) as u32;
            let res_height = obj
                .get("resolutionHeight")
                .and_then(Value::as_u64)
                .unwrap_or(0) as u32;
            let width = if raw_width > 0 { raw_width } else { res_width };
            let height = if raw_height > 0 { raw_height } else { res_height };
            let duration_ms = obj
                .get("duration")
                .and_then(Value::as_f64)
                .filter(|s| s.is_finite() && *s > 0.0)
                .map(|s| (s * 1000.0).round() as i64);
            let star = obj
                .get("star")
                .and_then(Value::as_i64)
                .filter(|v| *v > 0)
                .map(|v| v.clamp(1, 5));
            let text_content = obj
                .get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let font_metas_json = obj
                .get("fontMetas")
                .filter(|v| v.as_object().is_some_and(|m| !m.is_empty()))
                .and_then(|v| serde_json::to_string(v).ok());
            let btime_ms = obj.get("btime").and_then(Value::as_i64).unwrap_or(0);
            let mtime_ms = obj.get("mtime").and_then(Value::as_i64).unwrap_or(btime_ms);
            let mod_time_ms = obj
                .get("modificationTime")
                .and_then(Value::as_i64)
                .unwrap_or(mtime_ms);
            let deleted_time_ms = obj.get("deletedTime").and_then(Value::as_i64);
            let is_deleted = obj.get("isDeleted").and_then(Value::as_bool).unwrap_or(false);
            let no_thumbnail = obj
                .get("noThumbnail")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let url = obj
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let annotation = obj
                .get("annotation")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();

            let mut dummy_q = false;
            let tags = val_to_string_vec(obj.get("tags"), &mut dummy_q);
            let folders = val_to_string_vec(obj.get("folders"), &mut dummy_q);

            let mut hash_key_quirks = 0usize;
            let mut palettes = Vec::new();
            if let Some(Value::Array(pals)) = obj.get("palettes") {
                for p in pals {
                    if let Some(po) = p.as_object() {
                        if po.contains_key("$$hashKey") {
                            hash_key_quirks += 1;
                        }
                        if let Some(Value::Array(rgb)) = po.get("color") {
                            if rgb.len() >= 3 {
                                let r = rgb[0].as_u64().unwrap_or(0).min(255) as u8;
                                let g = rgb[1].as_u64().unwrap_or(0).min(255) as u8;
                                let b = rgb[2].as_u64().unwrap_or(0).min(255) as u8;
                                palettes.push(format!("#{r:02x}{g:02x}{b:02x}"));
                            }
                        }
                    }
                }
            }

            let mut unknown_keys = Vec::new();
            for (k, kv) in obj {
                if !KNOWN_ITEM_KEYS.contains(&k.as_str()) {
                    let excerpt = serde_json::to_string(kv).unwrap_or_default();
                    unknown_keys.push((k.clone(), excerpt.chars().take(180).collect()));
                }
            }

            // Resolve expected file paths & extra files inside `<id>.info/`
            let expected_by_name = if ext.is_empty() {
                dir_path.join(&name)
            } else {
                dir_path.join(format!("{name}.{ext}"))
            };
            let expected_by_id = if ext.is_empty() {
                dir_path.join(&id)
            } else {
                dir_path.join(format!("{id}.{ext}"))
            };
            let (mut media_abs, used_id_filename_fallback) = if expected_by_name.is_file() {
                (Some(expected_by_name.clone()), false)
            } else if expected_by_id.is_file() {
                (Some(expected_by_id.clone()), true)
            } else {
                (None, false)
            };

            let mut thumb_abs = None;
            let mut extra_files = Vec::new();
            if let Ok(rd) = fs::read_dir(dir_path) {
                for ent in rd.flatten() {
                    let p = ent.path();
                    if !p.is_file() {
                        continue;
                    }
                    let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                    let lower = fname.to_ascii_lowercase();
                    if lower == "metadata.json" {
                        continue;
                    }
                    if lower.ends_with("_thumbnail.png") {
                        if thumb_abs.is_none() {
                            thumb_abs = Some(p);
                        }
                        continue;
                    }
                    if media_abs.as_ref().is_some_and(|m| m == &p) {
                        continue;
                    }
                    if media_abs.is_none() {
                        let p_ext = p
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        if (!ext.is_empty() && p_ext == ext) || ext.is_empty() {
                            media_abs = Some(p);
                            continue;
                        }
                    }
                    extra_files.push(fname.to_string());
                }
            }

            Ok(ParsedEagleItem {
                id,
                info_dir_name: dir_name,
                info_dir_abs: dir_path.clone(),
                media_abs,
                thumb_abs,
                name,
                ext,
                size_bytes,
                width,
                height,
                duration_ms,
                star,
                text_content,
                font_metas_json,
                btime_ms,
                mtime_ms,
                mod_time_ms,
                deleted_time_ms,
                is_deleted,
                no_thumbnail,
                url,
                annotation,
                tags,
                folders,
                palettes,
                used_id_filename_fallback,
                unknown_keys,
                extra_files,
                hash_key_quirks,
            })
        })
        .collect();

    let mut items = Vec::with_capacity(results.len());
    let mut item_diags = Vec::new();
    for r in results {
        match r {
            Ok(it) => items.push(it),
            Err(d) => item_diags.push(*d),
        }
    }
    Ok((items, item_diags))
}

fn aggregate_item_diagnostics(items: &[ParsedEagleItem], raw_diags: Vec<EagleDiagnostic>) -> Vec<EagleDiagnostic> {
    let mut diags = raw_diags;

    let mut unknown_key_groups: BTreeMap<String, (usize, String, String, String)> = BTreeMap::new();
    let mut unsupported_ext_groups: BTreeMap<String, (usize, usize, String, String)> = BTreeMap::new();
    let mut extra_file_examples: Vec<(String, String, String)> = Vec::new();
    let mut missing_media_examples: Vec<(String, String, String)> = Vec::new();
    let mut no_thumb_count = 0usize;
    let mut hash_key_count = 0usize;
    let mut id_fallback_count = 0usize;

    for it in items {
        for (k, ex) in &it.unknown_keys {
            let entry = unknown_key_groups
                .entry(k.clone())
                .or_insert((0, it.id.clone(), it.info_dir_name.clone(), ex.clone()));
            entry.0 += 1;
        }
        if !it.ext.is_empty() && !is_natively_supported_ext(&it.ext) {
            let entry = unsupported_ext_groups.entry(it.ext.clone()).or_insert((
                0,
                0,
                it.id.clone(),
                it.info_dir_name.clone(),
            ));
            entry.0 += 1;
            if it.thumb_abs.is_some() {
                entry.1 += 1;
            }
        }
        if !it.extra_files.is_empty() && extra_file_examples.len() < 10 {
            extra_file_examples.push((
                it.id.clone(),
                it.info_dir_name.clone(),
                it.extra_files.join(", "),
            ));
        }
        if it.media_abs.is_none() && it.ext != "url" {
            missing_media_examples.push((it.id.clone(), it.info_dir_name.clone(), it.name.clone()));
        }
        if it.no_thumbnail && it.thumb_abs.is_none() && !it.is_deleted {
            no_thumb_count += 1;
        }
        if it.hash_key_quirks > 0 {
            hash_key_count += 1;
        }
        if it.used_id_filename_fallback {
            id_fallback_count += 1;
        }
    }

    for (k, (cnt, eid, dname, excerpt)) in unknown_key_groups {
        diags.push(EagleDiagnostic {
            severity: "new_schema".into(),
            code: "UNKNOWN_ITEM_KEY".into(),
            count: cnt,
            eagle_id: Some(eid),
            rel_path: Some(format!("images/{dname}/metadata.json")),
            summary: format!("Unmapped per-item metadata key '{k}' found across {cnt} Eagle asset(s)"),
            raw_excerpt: Some(format!(r#""{k}": {excerpt}"#)),
            recommendation: "Share Developer Context so we can promote this field to vVault schema or custom fields.".into(),
        });
    }

    for (ext, (cnt, bridged, eid, dname)) in unsupported_ext_groups {
        diags.push(EagleDiagnostic {
            severity: "unsupported_ext".into(),
            code: "UNSUPPORTED_PREVIEW_EXT".into(),
            count: cnt,
            eagle_id: Some(eid),
            rel_path: Some(format!("images/{dname}")),
            summary: format!("'.{ext}' has no native browser/Rust renderer ({cnt} item(s); {bridged} bridged via Eagle *_thumbnail.png)"),
            raw_excerpt: None,
            recommendation: "Thumbnail preview is preserved when *_thumbnail.png exists; full document editing opens externally.".into(),
        });
    }

    if !extra_file_examples.is_empty() {
        let (eid, dname, sample) = &extra_file_examples[0];
        diags.push(EagleDiagnostic {
            severity: "warning".into(),
            code: "EXTRA_INFO_FILE".into(),
            count: extra_file_examples.len(),
            eagle_id: Some(eid.clone()),
            rel_path: Some(format!("images/{dname}")),
            summary: format!("Unexpected extra file(s) inside .info folder (e.g. {sample})"),
            raw_excerpt: Some(sample.clone()),
            recommendation: "Inspect before running Eagle cleanup so extra files are not discarded.".into(),
        });
    }

    if !missing_media_examples.is_empty() {
        let (eid, dname, name) = &missing_media_examples[0];
        diags.push(EagleDiagnostic {
            severity: "warning".into(),
            code: "MISSING_MEDIA_FILE".into(),
            count: missing_media_examples.len(),
            eagle_id: Some(eid.clone()),
            rel_path: Some(format!("images/{dname}")),
            summary: format!("{} Eagle item(s) missing expected binary file (e.g. '{name}')", missing_media_examples.len()),
            raw_excerpt: None,
            recommendation: "Check if Eagle lost the binary or used an unexpected filename.".into(),
        });
    }

    if no_thumb_count > 0 {
        diags.push(EagleDiagnostic {
            severity: "quirk_handled".into(),
            code: "NO_THUMBNAIL_LAZY_GEN".into(),
            count: no_thumb_count,
            eagle_id: None,
            rel_path: Some("images/".into()),
            summary: format!("{no_thumb_count} active Eagle item(s) have `noThumbnail: true` and no `*_thumbnail.png`"),
            raw_excerpt: Some(r#""noThumbnail": true"#.into()),
            recommendation: "vVault queues background/on-demand WebP thumbnail generation automatically.".into(),
        });
    }

    if hash_key_count > 0 {
        diags.push(EagleDiagnostic {
            severity: "quirk_handled".into(),
            code: "ANGULAR_HASHKEY_STRIPPED".into(),
            count: hash_key_count,
            eagle_id: None,
            rel_path: Some("images/".into()),
            summary: format!("Stripped Angular `$$hashKey` artifact keys from `palettes` on {hash_key_count} item(s)"),
            raw_excerpt: Some(r#""$$hashKey": "object:...""#.into()),
            recommendation: "Cleaned automatically during OKLab palette import.".into(),
        });
    }

    if id_fallback_count > 0 {
        diags.push(EagleDiagnostic {
            severity: "quirk_handled".into(),
            code: "FALLBACK_ID_FILENAME".into(),
            count: id_fallback_count,
            eagle_id: None,
            rel_path: Some("images/".into()),
            summary: format!("{id_fallback_count} item(s) matched `<id>.<ext>` instead of `<name>.<ext>`"),
            raw_excerpt: None,
            recommendation: "Resolved automatically via ID filename fallback.".into(),
        });
    }

    diags
}

/// Non-destructive read-only Ghost Preview + Anomaly Profiler for an Eagle `.library`.
pub fn inspect_eagle_library(vault_dir: Option<&Path>, library_path: &Path) -> Result<Value, CoreError> {
    let root_bundle = parse_eagle_root(library_path)?;
    let (items, item_diags) = parse_eagle_items(library_path)?;

    let mut all_diags = root_bundle.diagnostics.clone();
    all_diags.extend(aggregate_item_diagnostics(&items, item_diags));

    let mut direct_counts: HashMap<String, usize> = HashMap::new();
    let mut folder_samples: HashMap<String, Vec<Value>> = HashMap::new();
    let mut ext_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut active_count = 0usize;
    let mut deleted_count = 0usize;
    let mut uncategorized_count = 0usize;
    let mut url_count = 0usize;
    let mut with_url_count = 0usize;
    let mut missing_media_count = 0usize;
    let mut total_size_bytes = 0u64;

    for it in &items {
        if it.is_deleted {
            deleted_count += 1;
        } else {
            active_count += 1;
        }
        if it.folders.is_empty() && !it.is_deleted {
            uncategorized_count += 1;
        }
        if it.ext == "url" {
            url_count += 1;
        }
        if !it.url.is_empty() {
            with_url_count += 1;
        }
        if it.media_abs.is_none() && it.ext != "url" {
            missing_media_count += 1;
        }
        total_size_bytes = total_size_bytes.saturating_add(it.size_bytes);
        *ext_counts
            .entry(if it.ext.is_empty() {
                "(none)".into()
            } else {
                it.ext.clone()
            })
            .or_insert(0) += 1;

        if !it.is_deleted {
            for fid in &it.folders {
                *direct_counts.entry(fid.clone()).or_insert(0) += 1;
                let samples = folder_samples.entry(fid.clone()).or_default();
                if samples.len() < 6 {
                    samples.push(json!({
                        "id": it.id,
                        "name": it.name,
                        "ext": it.ext,
                        "has_url": !it.url.is_empty(),
                    }));
                }
            }
        }
    }

    fn build_ghost_tree(
        folder_ids: &[String],
        bundle: &EagleRootBundle,
        direct_counts: &HashMap<String, usize>,
        folder_samples: &HashMap<String, Vec<Value>>,
    ) -> Vec<EagleGhostFolder> {
        let mut out = Vec::new();
        for fid in folder_ids {
            let Some(def) = bundle.folders_by_id.get(fid) else {
                continue;
            };
            let children = build_ghost_tree(&def.children_ids, bundle, direct_counts, folder_samples);
            let direct = direct_counts.get(fid).copied().unwrap_or(0);
            let child_sum: usize = children.iter().map(|c| c.recursive_count).sum();
            out.push(EagleGhostFolder {
                id: def.id.clone(),
                name: def.name.clone(),
                description: def.description.clone(),
                color: def.color.clone(),
                icon_color_name: def.icon_color_name.clone(),
                tags: def.tags.clone(),
                quick_access: bundle.quick_access_folder_ids.contains(fid),
                has_password: def.has_password,
                direct_count: direct,
                recursive_count: direct + child_sum,
                sample_items: folder_samples.get(fid).cloned().unwrap_or_default(),
                children,
            });
        }
        out
    }

    let folder_tree = build_ghost_tree(
        &root_bundle.root_folder_ids,
        &root_bundle,
        &direct_counts,
        &folder_samples,
    );

    let volume_check = vault_dir.map(|vd| shadow::check_same_volume(&library_path.join("images"), &vd.join("shadow")));
    let ext_list: Vec<Value> = ext_counts
        .into_iter()
        .map(|(ext, count)| json!({ "ext": ext, "count": count }))
        .collect();
    let tag_groups_json: Vec<Value> = root_bundle
        .tags_groups
        .into_iter()
        .map(|(id, name, tags)| json!({ "id": id, "name": name, "tags": tags }))
        .collect();

    Ok(json!({
        "library_path": library_path.to_string_lossy(),
        "library_name": library_path.file_name().and_then(|s| s.to_str()).unwrap_or("Eagle Library"),
        "application_version": root_bundle.application_version,
        "total_assets": items.len(),
        "active_assets": active_count,
        "deleted_assets": deleted_count,
        "uncategorized_count": uncategorized_count,
        "url_bookmarks": url_count,
        "with_source_url_count": with_url_count,
        "missing_media_count": missing_media_count,
        "total_size_bytes": total_size_bytes,
        "folder_count": root_bundle.folders_by_id.len(),
        "same_volume_check": volume_check,
        "ext_counts": ext_list,
        "tags_groups": tag_groups_json,
        "history_tags": root_bundle.history_tags,
        "folder_tree": folder_tree,
        "diagnostics": all_diags,
    }))
}

fn epoch_ms_to_iso(ms: i64) -> String {
    if ms <= 0 {
        return now_iso();
    }
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .map(|dt| dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_else(now_iso)
}

fn transcode_eagle_thumb_to_webp(src_thumb: &Path, dest_webp: &Path) -> bool {
    if dest_webp.is_file() || !src_thumb.is_file() {
        return dest_webp.is_file();
    }
    let Ok(img) = image::open(src_thumb) else {
        return false;
    };
    let tmp = dest_webp.with_extension("tmp.webp");
    if img.save_with_format(&tmp, ImageFormat::WebP).is_ok() {
        let _ = fs::rename(&tmp, dest_webp);
        let _ = fs::remove_file(&tmp);
        return dest_webp.is_file();
    }
    let _ = fs::remove_file(&tmp);
    false
}

/// Non-destructive chunked port of an Eagle `.library` into the currently open Visionary Vault.
pub fn port_eagle_library(
    vault: &mut VaultDb,
    library_path: &Path,
    port_mode: &str,
    excluded_folder_ids: &[String],
    include_trashed: bool,
) -> Result<(Value, StateDelta), CoreError> {
    let clean_mode = port_mode.trim().to_ascii_lowercase();
    if !matches!(
        clean_mode.as_str(),
        "hardlink_shadow" | "in_place_readonly" | "copy_to_vault"
    ) {
        return Err(CoreError::Validation(format!(
            "invalid port_mode '{port_mode}'; expected hardlink_shadow | in_place_readonly | copy_to_vault"
        )));
    }

    let clean_lib_path = fs::canonicalize(library_path).unwrap_or_else(|_| library_path.to_path_buf());
    let images_dir = clean_lib_path.join("images");
    let shadow_dir = vault.vault_dir.join("shadow");
    fs::create_dir_all(&shadow_dir)?;

    if clean_mode == "hardlink_shadow" {
        let vol = shadow::check_same_volume(&images_dir, &shadow_dir);
        if !vol.hardlink_supported {
            return Err(CoreError::Validation(vol.reason));
        }
    }

    let root_bundle = parse_eagle_root(&clean_lib_path)?;
    let (items, item_diags) = parse_eagle_items(&clean_lib_path)?;
    let mut all_diags = root_bundle.diagnostics.clone();
    all_diags.extend(aggregate_item_diagnostics(&items, item_diags));

    let excluded_set: HashSet<String> = excluded_folder_ids.iter().cloned().collect();
    let now = now_iso();
    let thumbs_dir = crate::storage::thumbs_dir(&vault.vault_dir);
    fs::create_dir_all(&thumbs_dir)?;

    // Ensure source `<lib>/images` is tracked as a non-watched root (unless copy_to_vault is independent)
    let root_id_opt: Option<i64> = if clean_mode == "copy_to_vault" {
        None
    } else {
        let abs_str = images_dir.to_string_lossy().to_string();
        let existing_rid: Option<i64> = vault
            .reader
            .query_row(
                "SELECT id FROM roots WHERE abs_path = ?1",
                params![abs_str],
                |r| r.get(0),
            )
            .ok();
        if let Some(rid) = existing_rid {
            Some(rid)
        } else {
            let label = format!(
                "Eagle: {}",
                library_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Library")
            );
            vault.writer.execute(
                "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, created_at)
                 VALUES (?1, ?2, 0, ?3, 0, ?4)",
                params![
                    label,
                    abs_str,
                    i64::from(clean_mode == "hardlink_shadow"),
                    now
                ],
            )?;
            Some(vault.writer.last_insert_rowid())
        }
    };

    // Insert Tag Groups + Folders inside a clean transaction
    let mut folders_created = 0usize;
    let mut tags_created = 0usize;
    let mut tag_id_by_slug: HashMap<String, i64> = HashMap::new();
    {
        let tx = vault.writer.transaction()?;
        {
            let mut stmt = tx.prepare("SELECT id, slug FROM tags")?;
            for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
                let (tid, slug) = row?;
                tag_id_by_slug.insert(slug, tid);
            }
        }

        let group_colors = ["#38bdf8", "#a855f7", "#22c55e", "#f59e0b", "#ec4899", "#06b6d4"];
        let mut group_id_for_tag_slug: HashMap<String, String> = HashMap::new();
        for (idx, (gid, gname, gtags)) in root_bundle.tags_groups.iter().enumerate() {
            let color = group_colors[idx % group_colors.len()];
            tx.execute(
                "INSERT OR IGNORE INTO tag_groups (id, name, color, sort_order) VALUES (?1, ?2, ?3, ?4)",
                params![gid, gname, color, idx as i64],
            )?;
            for t in gtags {
                let s = slugify_tag(t);
                if !s.is_empty() {
                    group_id_for_tag_slug.insert(s, gid.clone());
                }
            }
        }

        // Insert Eagle folders recursively (top-down so parent_id FK always resolves)
        fn insert_folder_rec(
            tx: &rusqlite::Transaction<'_>,
            ids: &[String],
            bundle: &EagleRootBundle,
            excluded: &HashSet<String>,
            folders_created: &mut usize,
        ) -> Result<(), CoreError> {
            for (idx, fid) in ids.iter().enumerate() {
                if excluded.contains(fid) {
                    continue;
                }
                let Some(def) = bundle.folders_by_id.get(fid) else {
                    continue;
                };
                let existing: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ?1)",
                    params![def.id],
                    |r| r.get(0),
                )?;
                if !existing {
                    tx.execute(
                        "INSERT INTO folders (id, name, parent_id, color, sort_order)
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![def.id, def.name, def.parent_id, def.color, idx as i64],
                    )?;
                    *folders_created += 1;
                }
                insert_folder_rec(tx, &def.children_ids, bundle, excluded, folders_created)?;
            }
            Ok(())
        }
        insert_folder_rec(
            &tx,
            &root_bundle.root_folder_ids,
            &root_bundle,
            &excluded_set,
            &mut folders_created,
        )?;

        // Pre-seed history & group tags cleanly
        let seed_tags: Vec<String> = root_bundle
            .history_tags
            .iter()
            .cloned()
            .chain(
                root_bundle
                    .tags_groups
                    .iter()
                    .flat_map(|(_, _, ts)| ts.iter().cloned()),
            )
            .collect();
        for tname in seed_tags {
            let slug = slugify_tag(&tname);
            if slug.is_empty() || tag_id_by_slug.contains_key(&slug) {
                continue;
            }
            let gid = group_id_for_tag_slug.get(&slug).cloned();
            tx.execute(
                "INSERT OR IGNORE INTO tags (name, slug, group_id, description) VALUES (?1, ?2, ?3, '')",
                params![tname.trim(), slug, gid],
            )?;
            if let Ok(tid) = tx.query_row("SELECT id FROM tags WHERE slug = ?1", params![slug], |r| {
                r.get::<_, i64>(0)
            }) {
                tag_id_by_slug.insert(slug, tid);
                tags_created += 1;
            }
        }
        tx.commit()?;
    }

    let mut existing_by_ext_id: HashMap<String, i64> = HashMap::new();
    {
        let mut stmt = vault
            .reader
            .prepare("SELECT id, source_external_id FROM entries WHERE source_external_id IS NOT NULL")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
            let (eid, sid) = row?;
            existing_by_ext_id.insert(sid, eid);
        }
    }

    let mut ported_count = 0usize;
    let mut updated_count = 0usize;
    let mut skipped_excluded = 0usize;
    let mut deleted_imported = 0usize;
    let mut links_imported = 0usize;
    let mut shadow_links_created = 0usize;
    let mut updated_ids = Vec::new();
    let mut eagle_thumb_transcodes: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut lazy_thumb_jobs: Vec<(PathBuf, String, String)> = Vec::new();

    for chunk in items.chunks(500) {
        // Compute quick hashes cleanly outside SQLite transaction via rayon
        let hashed_chunk: Vec<(&ParsedEagleItem, String)> = chunk
            .par_iter()
            .map(|it| {
                let qh = it
                    .media_abs
                    .as_ref()
                    .filter(|p| p.is_file())
                    .and_then(|p| compute_quick_hash_blake3(p).ok().map(|(h, _)| h))
                    .unwrap_or_else(|| format!("eagle_{}", it.id));
                (it, qh)
            })
            .collect();

        let tx = vault.writer.transaction()?;
        for (it, quick_hash) in hashed_chunk {
            let active_folders: Vec<String> = it
                .folders
                .iter()
                .filter(|fid| !excluded_set.contains(*fid))
                .cloned()
                .collect();
            if !it.folders.is_empty() && active_folders.is_empty() {
                skipped_excluded += 1;
                continue;
            }
            if it.is_deleted && !include_trashed {
                skipped_excluded += 1;
                continue;
            }

            let ext_key = format!("eagle:{}", it.id);
            let filename = it
                .media_abs
                .as_ref()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .map(str::to_string)
                .unwrap_or_else(|| {
                    if it.ext.is_empty() {
                        it.name.clone()
                    } else {
                        format!("{}.{}", it.name, it.ext)
                    }
                });
            let rel_path_opt = it.media_abs.as_ref().and_then(|p| {
                p.strip_prefix(&images_dir)
                    .ok()
                    .map(|rp| rp.to_string_lossy().replace('\\', "/"))
            });
            let (width, height) = if it.width > 0 || it.height > 0 {
                (it.width, it.height)
            } else {
                it.media_abs
                    .as_ref()
                    .and_then(|p| probe_dimensions(p, &it.ext))
                    .unwrap_or((0, 0))
            };
            let is_anim = it
                .media_abs
                .as_ref()
                .is_some_and(|p| is_animated_file(p, &it.ext));
            let created_iso = epoch_ms_to_iso(it.btime_ms);
            let modified_iso = epoch_ms_to_iso(it.mod_time_ms.max(it.mtime_ms));
            let deletion_date = if it.is_deleted {
                deleted_imported += 1;
                Some(epoch_ms_to_iso(it.deleted_time_ms.unwrap_or(it.mod_time_ms)))
            } else {
                None
            };
            let deletion_policy = if it.is_deleted {
                Some("14d".to_string())
            } else {
                None
            };

            let effective_note = if it.annotation.trim().is_empty() {
                it.text_content.as_deref().unwrap_or("").to_string()
            } else {
                it.annotation.clone()
            };

            let entry_id = if let Some(&existing_eid) = existing_by_ext_id.get(&ext_key) {
                tx.execute(
                    "UPDATE entries
                     SET title = ?1, note = CASE WHEN note = '' THEN ?2 ELSE note END,
                         size_bytes = ?3, width = ?4, height = ?5, duration_ms = COALESCE(duration_ms, ?6),
                         is_animated = ?7,
                         deletion_date = COALESCE(deletion_date, ?8),
                         deletion_policy = COALESCE(deletion_policy, ?9),
                         indexed_at = ?10
                     WHERE id = ?11",
                    params![
                        it.name,
                        effective_note,
                        it.size_bytes as i64,
                        width as i64,
                        height as i64,
                        it.duration_ms,
                        i64::from(is_anim),
                        deletion_date,
                        deletion_policy,
                        now,
                        existing_eid
                    ],
                )?;
                updated_count += 1;
                existing_eid
            } else {
                let db_root_id = if clean_mode == "copy_to_vault" {
                    None
                } else {
                    root_id_opt
                };
                let db_rel = if clean_mode == "copy_to_vault" {
                    None
                } else {
                    rel_path_opt.clone()
                };
                tx.execute(
                    "INSERT INTO entries (
                        root_id, rel_path, filename, ext, title, note, size_bytes, width, height,
                        duration_ms, file_mtime_ms, quick_hash_blake3, is_animated, link_status,
                        source_external_id, created_at, modified_at, indexed_at, deletion_date, deletion_policy
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'ok', ?14, ?15, ?16, ?17, ?18, ?19)",
                    params![
                        db_root_id,
                        db_rel,
                        filename,
                        it.ext,
                        it.name,
                        effective_note,
                        it.size_bytes as i64,
                        width as i64,
                        height as i64,
                        it.duration_ms,
                        it.mtime_ms,
                        quick_hash,
                        i64::from(is_anim),
                        ext_key,
                        created_iso,
                        modified_iso,
                        now,
                        deletion_date,
                        deletion_policy
                    ],
                )?;
                let eid = tx.last_insert_rowid();
                existing_by_ext_id.insert(ext_key, eid);
                ported_count += 1;
                eid
            };

            // Custom fields for Eagle star rating, extracted text (when annotation already present), and fontMetas
            if let Some(rating) = it.star {
                upsert_eagle_custom_field(
                    &tx,
                    entry_id,
                    "rating",
                    "Rating",
                    "number",
                    &json!(rating),
                    &now,
                )?;
            }
            if let Some(ref fmeta) = it.font_metas_json {
                upsert_eagle_custom_field(
                    &tx,
                    entry_id,
                    "font_meta",
                    "Font Metadata",
                    "text",
                    &Value::String(fmeta.clone()),
                    &now,
                )?;
            }
            if !it.annotation.trim().is_empty() {
                if let Some(ref extra_text) = it.text_content {
                    if extra_text != it.annotation.trim() {
                        upsert_eagle_custom_field(
                            &tx,
                            entry_id,
                            "extracted_text",
                            "Extracted Text",
                            "text",
                            &Value::String(extra_text.clone()),
                            &now,
                        )?;
                    }
                }
            }

            // Shadow hardlink / physical copy if requested
            if let Some(src_media) = it.media_abs.as_ref().filter(|p| p.is_file()) {
                if clean_mode == "hardlink_shadow" {
                    if let Ok(srel) = shadow::ensure_shadow_hardlink(
                        &vault.vault_dir,
                        entry_id,
                        src_media,
                        &it.ext,
                        &quick_hash,
                    ) {
                        tx.execute(
                            "UPDATE entries SET shadow_rel_path = ?1, shadow_mode = 'hardlink' WHERE id = ?2",
                            params![srel, entry_id],
                        )?;
                        shadow_links_created += 1;
                    }
                } else if clean_mode == "copy_to_vault" {
                    if let Ok(srel) = shadow::ensure_shadow_copy(
                        &vault.vault_dir,
                        entry_id,
                        src_media,
                        &it.ext,
                        &quick_hash,
                    ) {
                        tx.execute(
                            "UPDATE entries SET shadow_rel_path = ?1, shadow_mode = 'copy' WHERE id = ?2",
                            params![srel, entry_id],
                        )?;
                        shadow_links_created += 1;
                    }
                }
            }

            // Virtual Folder memberships
            for fid in &active_folders {
                if root_bundle.folders_by_id.contains_key(fid) {
                    tx.execute(
                        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                        params![entry_id, fid],
                    )?;
                }
            }

            // Tags (both item tags and folder default tags)
            let mut combined_tags: Vec<String> = it.tags.clone();
            for fid in &active_folders {
                if let Some(fdef) = root_bundle.folders_by_id.get(fid) {
                    for ft in &fdef.tags {
                        if !combined_tags.contains(ft) {
                            combined_tags.push(ft.clone());
                        }
                    }
                }
            }
            for tname in combined_tags {
                let slug = slugify_tag(&tname);
                if slug.is_empty() {
                    continue;
                }
                let tid = if let Some(&id) = tag_id_by_slug.get(&slug) {
                    id
                } else {
                    tx.execute(
                        "INSERT OR IGNORE INTO tags (name, slug, description) VALUES (?1, ?2, '')",
                        params![tname.trim(), slug],
                    )?;
                    let id = tx.query_row("SELECT id FROM tags WHERE slug = ?1", params![slug], |r| {
                        r.get::<_, i64>(0)
                    })?;
                    tag_id_by_slug.insert(slug, id);
                    tags_created += 1;
                    id
                };
                tx.execute(
                    "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at) VALUES (?1, ?2, ?3)",
                    params![entry_id, tid, now],
                )?;
            }

            // Source URL link
            if !it.url.is_empty() {
                let already_linked: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM entry_links WHERE entry_id = ?1 AND url = ?2)",
                    params![entry_id, it.url],
                    |r| r.get(0),
                )?;
                if !already_linked {
                    tx.execute(
                        "INSERT INTO entry_links (entry_id, url, label) VALUES (?1, ?2, 'Eagle Source')",
                        params![entry_id, it.url],
                    )?;
                    links_imported += 1;
                }
            }

            // Palettes directly from Eagle RGB metadata (0 image decode needed; skip fonts)
            if !it.palettes.is_empty()
                && !matches!(it.ext.as_str(), "ttf" | "otf" | "woff" | "woff2")
            {
                tx.execute(
                    "DELETE FROM entry_palettes WHERE entry_id = ?1",
                    params![entry_id],
                )?;
                for (rank, hex) in it.palettes.iter().take(7).enumerate() {
                    if let Ok((r, g, b, l, a, b_ok)) = hex_to_rgb_oklab(hex) {
                        tx.execute(
                            "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                            params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
                        )?;
                    }
                }
            }

            refresh_entry_fts(&tx, entry_id)?;
            updated_ids.push(entry_id);

            // Queue thumbnail copy/transcode or lazy generation outside tx
            if crate::storage::resolve_existing_thumb(&vault.vault_dir, &quick_hash).is_none() {
                let dest_webp = crate::storage::entry_thumb_path(&vault.vault_dir, &quick_hash);
                if let Some(src_t) = it.thumb_abs.as_ref().filter(|p| p.is_file()) {
                    eagle_thumb_transcodes.push((src_t.clone(), dest_webp));
                } else if let Some(src_m) = it.media_abs.as_ref().filter(|p| p.is_file()) {
                    lazy_thumb_jobs.push((src_m.clone(), it.ext.clone(), quick_hash));
                }
            }
        }
        tx.commit()?;
    }

    // Background thumbnail worker (reuse Eagle's *_thumbnail.png first, lazy-generate the rest)
    if !eagle_thumb_transcodes.is_empty() {
        std::thread::spawn(move || {
            eagle_thumb_transcodes
                .into_par_iter()
                .for_each(|(src, dst)| {
                    if let Some(parent) = dst.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    if !transcode_eagle_thumb_to_webp(&src, &dst) {
                        eprintln!("vvault-core eagle thumb transcode failed for {}", src.display());
                    }
                });
        });
    }
    if !lazy_thumb_jobs.is_empty() {
        spawn_background_thumb_worker(vault.vault_dir.clone(), lazy_thumb_jobs);
    }

    let report = json!({
        "library_path": library_path.to_string_lossy(),
        "port_mode": clean_mode,
        "ported_count": ported_count,
        "updated_count": updated_count,
        "skipped_excluded": skipped_excluded,
        "deleted_imported": deleted_imported,
        "folders_created": folders_created,
        "tags_created": tags_created,
        "links_imported": links_imported,
        "shadow_links_created": shadow_links_created,
        "diagnostics": all_diags,
    });

    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
    let log_path = vault.vault_dir.join("logs").join(format!("eagle_port_{stamp}.json"));
    let _ = fs::write(
        &log_path,
        serde_json::to_string_pretty(&report).unwrap_or_default(),
    );

    let mut payload = report;
    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "log_path".into(),
            Value::String(log_path.to_string_lossy().to_string()),
        );
    }

    Ok((
        payload,
        StateDelta {
            updated_entry_ids: updated_ids,
            facets_dirty: true,
            folders_dirty: true,
            ..Default::default()
        },
    ))
}

type CleanupAuditRow = (i64, String, String, i64, Option<String>, Option<String>, String);

/// Verifies every ported `eagle:<id>` entry before allowing optional source `.info` cleanup.
pub fn audit_eagle_cleanup(vault: &VaultDb, library_path: &Path) -> Result<Value, CoreError> {
    let images_dir = fs::canonicalize(library_path.join("images"))?;
    let mut stmt = vault.reader.prepare(
        "SELECT id, title, source_external_id, size_bytes, quick_hash_blake3, shadow_rel_path, shadow_mode
         FROM entries
         WHERE source_external_id LIKE 'eagle:%'",
    )?;
    let rows: Vec<CleanupAuditRow> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let shadow_dir = vault.vault_dir.join("shadow");
    let mut safe_items: Vec<Value> = Vec::new();
    let mut blocked_items: Vec<Value> = Vec::new();
    let mut reclaimable_bytes = 0u64;

    for (eid, title, src_ext_id, sz, qh, shadow_rel, shadow_mode) in rows {
        let eagle_id = src_ext_id.trim_start_matches("eagle:").to_string();
        let info_dir = images_dir.join(format!("{eagle_id}.info"));
        if !info_dir.is_dir() {
            continue;
        }
        let Some(srel) = shadow_rel else {
            blocked_items.push(json!({
                "entry_id": eid,
                "eagle_id": eagle_id,
                "title": title,
                "reason": "Ported in-place without a shadow hardlink or copy; deleting .info would delete your only file!",
            }));
            continue;
        };
        let shadow_path = shadow_dir.join(&srel);
        if !shadow_path.is_file() {
            blocked_items.push(json!({
                "entry_id": eid,
                "eagle_id": eagle_id,
                "title": title,
                "reason": "Shadow file missing in <vault_dir>/shadow/",
            }));
            continue;
        }
        let meta_len = fs::metadata(&shadow_path).map(|m| m.len()).unwrap_or(0);
        if sz > 0 && meta_len != sz as u64 {
            blocked_items.push(json!({
                "entry_id": eid,
                "eagle_id": eagle_id,
                "title": title,
                "reason": format!("Byte size mismatch (expected {sz}, shadow has {meta_len})"),
            }));
            continue;
        }
        if let Some(expected_hash) = qh.as_deref().filter(|h| !h.starts_with("eagle_")) {
            let actual = compute_quick_hash_blake3(&shadow_path)
                .map(|(h, _)| h)
                .unwrap_or_default();
            if actual != expected_hash {
                blocked_items.push(json!({
                    "entry_id": eid,
                    "eagle_id": eagle_id,
                    "title": title,
                    "reason": "BLAKE3 quick-hash mismatch on shadow file",
                }));
                continue;
            }
        }
        reclaimable_bytes = reclaimable_bytes.saturating_add(meta_len);
        safe_items.push(json!({
            "entry_id": eid,
            "eagle_id": eagle_id,
            "title": title,
            "shadow_mode": shadow_mode,
            "info_dir": info_dir.to_string_lossy(),
        }));
    }

    Ok(json!({
        "library_path": library_path.to_string_lossy(),
        "safe_to_delete_count": safe_items.len(),
        "blocked_count": blocked_items.len(),
        "reclaimable_bytes": reclaimable_bytes,
        "blocked_items": blocked_items,
        "safe_items": safe_items,
    }))
}

pub fn execute_eagle_cleanup(
    vault: &mut VaultDb,
    library_path: &Path,
    confirm_token: &str,
) -> Result<(Value, StateDelta), CoreError> {
    if confirm_token.trim() != "DELETE_VERIFIED_EAGLE_ORIGINALS" {
        return Err(CoreError::Validation(
            "cleanup refused: confirm_token must equal 'DELETE_VERIFIED_EAGLE_ORIGINALS'".into(),
        ));
    }
    let audit = audit_eagle_cleanup(vault, library_path)?;
    let safe_items = audit
        .get("safe_items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut removed = 0usize;
    let mut updated_ids = Vec::new();
    let tx = vault.writer.transaction()?;
    for item in safe_items {
        let Some(eid) = item.get("entry_id").and_then(Value::as_i64) else {
            continue;
        };
        let Some(info_dir) = item.get("info_dir").and_then(Value::as_str) else {
            continue;
        };
        if fs::remove_dir_all(info_dir).is_ok() {
            let preserved = crate::storage::strip_windows_verbatim(Path::new(info_dir));
            tx.execute(
                "UPDATE entries SET last_known_abs_path = COALESCE(last_known_abs_path, ?1), root_id = NULL, rel_path = NULL, link_status = 'ok', original_missing_since = NULL WHERE id = ?2",
                params![preserved, eid],
            )?;
            removed += 1;
            updated_ids.push(eid);
        }
    }
    tx.commit()?;

    Ok((
        json!({
            "removed_info_dirs": removed,
            "blocked_count": audit.get("blocked_count").and_then(Value::as_u64).unwrap_or(0),
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            facets_dirty: true,
            ..Default::default()
        },
    ))
}

fn upsert_eagle_custom_field(
    tx: &rusqlite::Transaction<'_>,
    entry_id: i64,
    key: &str,
    label: &str,
    field_type: &str,
    value: &Value,
    now: &str,
) -> Result<(), CoreError> {
    tx.execute(
        "INSERT OR IGNORE INTO field_defs (key, label, field_type, options_json, searchable, sort_order)
         VALUES (?1, ?2, ?3, '[]', 1, 0)",
        params![key, label, field_type],
    )?;
    let field_def_id: i64 = tx.query_row(
        "SELECT id FROM field_defs WHERE key = ?1",
        params![key],
        |r| r.get(0),
    )?;
    let val_json = serde_json::to_string(value)?;
    tx.execute(
        "INSERT INTO entry_fields (entry_id, field_def_id, value_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(entry_id, field_def_id)
         DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![entry_id, field_def_id, val_json, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eagle_new_schema_keys_produce_no_unknown_diagnostics_and_map_fields() {
        let base = std::env::temp_dir().join(format!("vvault_eagle_test_{}", Uuid::new_v4()));
        let lib_dir = base.join("Test.library");
        let images_dir = lib_dir.join("images");
        let item_dir = images_dir.join("ITEM1.info");
        let vault_dir = base.join("vault");
        fs::create_dir_all(&item_dir).unwrap();

        fs::write(
            lib_dir.join("metadata.json"),
            json!({
                "applicationVersion": "4.0.0",
                "folders": [],
                "modificationTime": 1700000000000i64,
                "quickAccess": [],
                "smartFolders": [],
                "tagsGroups": []
            })
            .to_string(),
        )
        .unwrap();

        fs::write(item_dir.join("clip.mp4"), b"dummy mp4").unwrap();
        fs::write(
            item_dir.join("metadata.json"),
            json!({
                "id": "ITEM1",
                "name": "clip",
                "ext": "mp4",
                "size": 9,
                "btime": 1700000000000i64,
                "mtime": 1700000000000i64,
                "modificationTime": 1700000000000i64,
                "isDeleted": false,
                "tags": [],
                "folders": [],
                "palettes": [],
                "duration": 3,
                "resolutionWidth": 1120,
                "resolutionHeight": 840,
                "noPreview": true,
                "star": 3,
                "text": "Extracted clip text",
                "fontMetas": { "designer": { "en": "Test" } }
            })
            .to_string(),
        )
        .unwrap();

        let report = inspect_eagle_library(None, &lib_dir).unwrap();
        let diags = report["diagnostics"].as_array().unwrap();
        assert!(
            !diags.iter().any(|d| d["code"] == "UNKNOWN_ITEM_KEY"),
            "unexpected UNKNOWN_ITEM_KEY diagnostics: {diags:?}"
        );

        let mut db = VaultDb::create(&vault_dir, "EagleTest").unwrap();
        let (port_res, _) =
            port_eagle_library(&mut db, &lib_dir, "in_place_readonly", &[], false).unwrap();
        assert_eq!(port_res["ported_count"], 1);

        let (w, h, dur, note): (i64, i64, Option<i64>, String) = db
            .reader
            .query_row(
                "SELECT width, height, duration_ms, note FROM entries LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(w, 1120);
        assert_eq!(h, 840);
        assert_eq!(dur, Some(3000));
        assert_eq!(note, "Extracted clip text");

        let rating: String = db
            .reader
            .query_row(
                "SELECT ef.value_json FROM entry_fields ef JOIN field_defs fd ON fd.id = ef.field_def_id WHERE fd.key = 'rating'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rating, "3");

        let font_meta: String = db
            .reader
            .query_row(
                "SELECT ef.value_json FROM entry_fields ef JOIN field_defs fd ON fd.id = ef.field_def_id WHERE fd.key = 'font_meta'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(font_meta.contains("designer"));

        let _ = fs::remove_dir_all(&base);
    }
}
