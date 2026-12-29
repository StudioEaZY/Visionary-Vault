use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, normalize_hex, now_iso, refresh_entry_fts, slugify_tag, VaultDb};
use crate::messages::{SnapshotFormat, StateDelta};
use crate::CoreError;

#[derive(Debug, Serialize, Deserialize)]
struct SnapshotEntryData {
    key: String,
    root_label: Option<String>,
    rel_path: Option<String>,
    filename: String,
    ext: String,
    title: String,
    note: String,
    size_bytes: i64,
    width: i64,
    height: i64,
    quick_hash_blake3: Option<String>,
    is_animated: bool,
    link_status: String,
    created_at: String,
    modified_at: String,
    deletion_date: Option<String>,
    deletion_policy: Option<String>,
    tags: Vec<String>,
    folders: Vec<String>,
    links: Vec<String>,
    palette: Vec<String>,
    fields: BTreeMap<String, Value>,
    #[serde(default)]
    hidden_fields: Vec<String>,
    comments: Vec<SnapshotComment>,
    #[serde(default)]
    annotations: Vec<SnapshotAnnotation>,
    #[serde(default)]
    ai_knowledge: Option<SnapshotAiKnowledge>,
    #[serde(default)]
    external_metadata: Option<SnapshotExternalMetadata>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SnapshotAnnotation {
    id: String,
    kind: String,
    text: String,
    geometry: Value,
    style: Value,
    time_start_ms: Option<i64>,
    time_end_ms: Option<i64>,
    frame_index: Option<i64>,
    frame_end: Option<i64>,
    fps: Option<f64>,
    page_index: Option<i64>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct SnapshotAiKnowledge {
    summary: String,
    keywords: Vec<String>,
    objects: Vec<String>,
    style_mood: String,
    asset_type: String,
    visible_text: String,
    detail_tier: String,
    source: String,
    model_id: String,
    confidence: f64,
    source_hash: Option<String>,
    updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct SnapshotExternalMetadata {
    exif: Value,
    xmp: Value,
    source_hash: Option<String>,
    extracted_at: Option<String>,
    error: Option<String>,
}

fn is_sensitive_setting_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    let looks_sensitive = lower.contains("secret")
        || lower.contains("password")
        || lower.contains("passwd")
        || lower.contains("api_key")
        || lower.contains("apikey")
        || lower.contains("private_key")
        || lower.contains("access_token")
        || lower.contains("refresh_token")
        || lower.ends_with("token")
        || lower.contains("_token")
        || lower.starts_with("token_");
    looks_sensitive && !lower.ends_with("_ref") && !lower.ends_with("ref")
}

fn redact_snapshot_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, item)| {
                    if is_sensitive_setting_key(key) {
                        (key.clone(), json!("[redacted]"))
                    } else {
                        (key.clone(), redact_snapshot_value(item))
                    }
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(redact_snapshot_value).collect()),
        other => other.clone(),
    }
}

fn contains_redacted(value: &Value) -> bool {
    match value {
        Value::String(text) => text == "[redacted]",
        Value::Array(items) => items.iter().any(contains_redacted),
        Value::Object(map) => map.values().any(contains_redacted),
        _ => false,
    }
}

fn snapshot_true() -> bool {
    true
}

fn snapshot_storage_policy() -> String {
    "reference".into()
}

fn snapshot_ok_status() -> String {
    "ok".into()
}

fn snapshot_empty_array() -> Value {
    json!([])
}

#[allow(clippy::large_enum_variant)]
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum SnapshotRecord {
    VaultMeta {
        key: String,
        value: String,
    },
    Root {
        label: String,
        abs_path: String,
        #[serde(default = "snapshot_true")]
        watch_enabled: bool,
        #[serde(default)]
        shadow_enabled: bool,
        #[serde(default = "snapshot_true")]
        mirror_folders: bool,
        #[serde(default = "snapshot_storage_policy")]
        storage_policy: String,
        #[serde(default)]
        cloud_provider: Option<String>,
        #[serde(default = "snapshot_empty_array")]
        ignore_globs: Value,
        #[serde(default = "snapshot_ok_status")]
        status: String,
    },
    Folder {
        id: String,
        name: String,
        parent_id: Option<String>,
        icon: String,
        color: Option<String>,
        line_color: Option<String>,
        sort_order: i64,
        deletion_date: Option<String>,
        deletion_policy: Option<String>,
    },
    TagGroup {
        id: String,
        name: String,
        color: String,
        sort_order: i64,
    },
    Tag {
        slug: String,
        name: String,
        group_id: Option<String>,
        color: Option<String>,
        icon: Option<String>,
        description: String,
        aliases: Vec<String>,
        parents: Vec<String>,
    },
    FieldDef {
        key: String,
        label: String,
        field_type: String,
        options: Vec<String>,
        searchable: bool,
        sort_order: i64,
    },
    SmartFolder {
        id: String,
        name: String,
        icon: String,
        color: Option<String>,
        filter: Value,
        sort_order: i64,
        created_at: String,
        updated_at: String,
    },
    Entry(Box<SnapshotEntryData>),
    Relation {
        subject_kind: String,
        subject_ref: String,
        predicate: String,
        object_kind: String,
        object_ref: String,
    },
    Setting {
        key: String,
        value: Value,
    },
    Theme {
        id: String,
        name: String,
        tokens: Value,
    },
}

#[derive(Debug, Serialize, Deserialize)]
struct SnapshotComment {
    id: String,
    text: String,
    rect_x: f64,
    rect_y: f64,
    rect_w: f64,
    rect_h: f64,
    created_at: String,
}

fn collect_sorted_records(vault: &VaultDb) -> Result<Vec<SnapshotRecord>, CoreError> {
    let mut records = Vec::new();
    let r = &vault.reader;

    // 1. vault_meta
    {
        let mut stmt = r.prepare("SELECT key, value FROM vault_meta ORDER BY key")?;
        for row in stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))? {
            let (key, value) = row?;
            records.push(SnapshotRecord::VaultMeta { key, value });
        }
    }

    // 2. roots
    let mut root_id_to_label: HashMap<i64, String> = HashMap::new();
    {
        let mut stmt = r.prepare(
            "SELECT id, label, abs_path, watch_enabled, shadow_enabled, mirror_folders,
                    storage_policy, cloud_provider, ignore_globs, status
             FROM roots ORDER BY label, id",
        )?;
        for row in stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)? != 0,
                row.get::<_, i64>(4)? != 0,
                row.get::<_, i64>(5)? != 0,
                row.get::<_, String>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, String>(9)?,
            ))
        })? {
            let (
                id,
                label,
                abs_path,
                watch_enabled,
                shadow_enabled,
                mirror_folders,
                storage_policy,
                cloud_provider,
                ignore_globs_raw,
                status,
            ) = row?;
            root_id_to_label.insert(id, label.clone());
            records.push(SnapshotRecord::Root {
                label,
                abs_path,
                watch_enabled,
                shadow_enabled,
                mirror_folders,
                storage_policy,
                cloud_provider,
                ignore_globs: serde_json::from_str(&ignore_globs_raw)
                    .unwrap_or_else(|_| json!([])),
                status,
            });
        }
    }

    // 3. folders
    {
        let mut stmt = r.prepare(
            "SELECT id, name, parent_id, icon, color, line_color, sort_order, deletion_date, deletion_policy
             FROM folders ORDER BY id",
        )?;
        for row in stmt.query_map([], |row| {
            Ok(SnapshotRecord::Folder {
                id: row.get(0)?,
                name: row.get(1)?,
                parent_id: row.get(2)?,
                icon: row.get(3)?,
                color: row.get(4)?,
                line_color: row.get(5)?,
                sort_order: row.get(6)?,
                deletion_date: row.get(7)?,
                deletion_policy: row.get(8)?,
            })
        })? {
            records.push(row?);
        }
    }

    // 4. tag_groups
    {
        let mut stmt = r.prepare("SELECT id, name, color, sort_order FROM tag_groups ORDER BY id")?;
        for row in stmt.query_map([], |row| {
            Ok(SnapshotRecord::TagGroup {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                sort_order: row.get(3)?,
            })
        })? {
            records.push(row?);
        }
    }

    // 5. tags (+ aliases + parents)
    let mut tag_id_to_slug: HashMap<i64, String> = HashMap::new();
    {
        let mut stmt = r.prepare("SELECT id, slug, name, group_id, color, icon, description FROM tags ORDER BY slug")?;
        let mut tag_rows = Vec::new();
        for row in stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, String>(6)?,
            ))
        })? {
            let item = row?;
            tag_id_to_slug.insert(item.0, item.1.clone());
            tag_rows.push(item);
        }

        let mut alias_stmt = r.prepare("SELECT alias FROM tag_aliases WHERE tag_id = ?1 ORDER BY alias")?;
        let mut parent_stmt = r.prepare(
            "SELECT p.slug FROM tag_parents tp JOIN tags p ON p.id = tp.parent_tag_id WHERE tp.child_tag_id = ?1 ORDER BY p.slug",
        )?;
        for (tid, slug, name, group_id, color, icon, description) in tag_rows {
            let aliases = alias_stmt
                .query_map(params![tid], |row| row.get(0))?
                .collect::<Result<Vec<String>, _>>()?;
            let parents = parent_stmt
                .query_map(params![tid], |row| row.get(0))?
                .collect::<Result<Vec<String>, _>>()?;
            records.push(SnapshotRecord::Tag {
                slug,
                name,
                group_id,
                color,
                icon,
                description,
                aliases,
                parents,
            });
        }
    }

    // 6. field_defs
    {
        let mut stmt = r.prepare(
            "SELECT key, label, field_type, options_json, searchable, sort_order FROM field_defs ORDER BY key",
        )?;
        for row in stmt.query_map([], |row| {
            let opts_raw: String = row.get(3)?;
            let options: Vec<String> = serde_json::from_str(&opts_raw).unwrap_or_default();
            Ok(SnapshotRecord::FieldDef {
                key: row.get(0)?,
                label: row.get(1)?,
                field_type: row.get(2)?,
                options,
                searchable: row.get::<_, i64>(4)? != 0,
                sort_order: row.get(5)?,
            })
        })? {
            records.push(row?);
        }
    }

    // 6b. smart folders
    {
        let mut stmt = r.prepare(
            "SELECT id, name, icon, color, filter_json, sort_order, created_at, updated_at
             FROM smart_folders ORDER BY sort_order, id",
        )?;
        for row in stmt.query_map([], |row| {
            let filter_raw: String = row.get(4)?;
            Ok(SnapshotRecord::SmartFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                icon: row.get(2)?,
                color: row.get(3)?,
                filter: serde_json::from_str(&filter_raw).unwrap_or_else(|_| json!({})),
                sort_order: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })? {
            records.push(row?);
        }
    }

    // 7. entries (deterministic stable key: root_label:rel_path or virtual:title#id)
    let mut entry_id_to_key: HashMap<i64, String> = HashMap::new();
    {
        let mut stmt = r.prepare(
            "SELECT id, root_id, rel_path, filename, ext, title, note, size_bytes, width, height,
                    quick_hash_blake3, is_animated, link_status, created_at, modified_at, deletion_date, deletion_policy
             FROM entries
             ORDER BY COALESCE(rel_path, title), id",
        )?;
        let mut e_rows = Vec::new();
        for row in stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, i64>(7)?,
                row.get::<_, i64>(8)?,
                row.get::<_, i64>(9)?,
                row.get::<_, Option<String>>(10)?,
                row.get::<_, i64>(11)? != 0,
                row.get::<_, String>(12)?,
                row.get::<_, String>(13)?,
                row.get::<_, String>(14)?,
                row.get::<_, Option<String>>(15)?,
                row.get::<_, Option<String>>(16)?,
            ))
        })? {
            e_rows.push(row?);
        }

        let mut tags_q = r.prepare("SELECT t.slug FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 ORDER BY t.slug")?;
        let mut folders_q = r.prepare("SELECT folder_id FROM entry_folders WHERE entry_id = ?1 ORDER BY folder_id")?;
        let mut links_q = r.prepare("SELECT url FROM entry_links WHERE entry_id = ?1 ORDER BY id")?;
        let mut pal_q = r.prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
        let mut fields_q = r.prepare("SELECT fd.key, ef.value_json FROM entry_fields ef JOIN field_defs fd ON fd.id = ef.field_def_id WHERE ef.entry_id = ?1 ORDER BY fd.key")?;
        let mut hidden_q = r.prepare(
            "SELECT fd.key FROM entry_field_visibility efv
             JOIN field_defs fd ON fd.id = efv.field_def_id
             WHERE efv.entry_id = ?1 AND efv.is_hidden != 0
             ORDER BY fd.key",
        )?;
        let mut comments_q = r.prepare("SELECT id, text, rect_x, rect_y, rect_w, rect_h, created_at FROM entry_comments WHERE entry_id = ?1 ORDER BY id")?;
        let mut annotations_q = r.prepare(
            "SELECT id, kind, text, geometry_json, style_json, time_start_ms, time_end_ms,
                    frame_index, frame_end, fps, page_index, created_at, updated_at
             FROM entry_annotations
             WHERE entry_id = ?1
             ORDER BY COALESCE(time_start_ms, -1), created_at, id",
        )?;
        let mut knowledge_q = r.prepare(
            "SELECT summary, keywords_json, objects_json, style_mood, asset_type,
                    visible_text, detail_tier, source, model_id, confidence, source_hash, updated_at
             FROM entry_ai_knowledge WHERE entry_id = ?1",
        )?;
        let mut external_q = r.prepare(
            "SELECT exif_json, xmp_json, source_hash, extracted_at, error
             FROM entry_external_metadata WHERE entry_id = ?1",
        )?;

        for row in e_rows {
            let (eid, rid, rel_path, filename, ext, title, note, size_bytes, width, height, qh, is_anim, link_status, created_at, modified_at, del_date, del_pol) = row;
            let root_label = rid.and_then(|id| root_id_to_label.get(&id).cloned());
            let key = match (&root_label, &rel_path) {
                (Some(rl), Some(rp)) => format!("disk:{rl}/{rp}"),
                _ => format!("virtual:{title}:{ext}:{created_at}"),
            };
            entry_id_to_key.insert(eid, key.clone());

            let tags = tags_q.query_map(params![eid], |r| r.get(0))?.collect::<Result<Vec<String>, _>>()?;
            let folders = folders_q.query_map(params![eid], |r| r.get(0))?.collect::<Result<Vec<String>, _>>()?;
            let links = links_q.query_map(params![eid], |r| r.get(0))?.collect::<Result<Vec<String>, _>>()?;
            let palette = pal_q.query_map(params![eid], |r| r.get(0))?.collect::<Result<Vec<String>, _>>()?;
            let mut fields = BTreeMap::new();
            for fr in fields_q.query_map(params![eid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
                let (fk, fv_raw) = fr?;
                let fv: Value = serde_json::from_str(&fv_raw).unwrap_or(Value::String(fv_raw));
                fields.insert(fk, fv);
            }
            let hidden_fields = hidden_q
                .query_map(params![eid], |r| r.get(0))?
                .collect::<Result<Vec<String>, _>>()?;
            let comments = comments_q
                .query_map(params![eid], |r| {
                    Ok(SnapshotComment {
                        id: r.get(0)?,
                        text: r.get(1)?,
                        rect_x: r.get(2)?,
                        rect_y: r.get(3)?,
                        rect_w: r.get(4)?,
                        rect_h: r.get(5)?,
                        created_at: r.get(6)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let annotations = annotations_q
                .query_map(params![eid], |r| {
                    let geometry_raw: String = r.get(3)?;
                    let style_raw: String = r.get(4)?;
                    Ok(SnapshotAnnotation {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        text: r.get(2)?,
                        geometry: serde_json::from_str(&geometry_raw)
                            .unwrap_or_else(|_| json!({})),
                        style: serde_json::from_str(&style_raw)
                            .unwrap_or_else(|_| json!({})),
                        time_start_ms: r.get(5)?,
                        time_end_ms: r.get(6)?,
                        frame_index: r.get(7)?,
                        frame_end: r.get(8)?,
                        fps: r.get(9)?,
                        page_index: r.get(10)?,
                        created_at: r.get(11)?,
                        updated_at: r.get(12)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let ai_knowledge = knowledge_q
                .query_row(params![eid], |r| {
                    let keywords_raw: String = r.get(1)?;
                    let objects_raw: String = r.get(2)?;
                    Ok(SnapshotAiKnowledge {
                        summary: r.get(0)?,
                        keywords: serde_json::from_str(&keywords_raw).unwrap_or_default(),
                        objects: serde_json::from_str(&objects_raw).unwrap_or_default(),
                        style_mood: r.get(3)?,
                        asset_type: r.get(4)?,
                        visible_text: r.get(5)?,
                        detail_tier: r.get(6)?,
                        source: r.get(7)?,
                        model_id: r.get(8)?,
                        confidence: r.get(9)?,
                        source_hash: r.get(10)?,
                        updated_at: r.get(11)?,
                    })
                })
                .ok();
            let external_metadata = external_q
                .query_row(params![eid], |r| {
                    let exif_raw: String = r.get(0)?;
                    let xmp_raw: String = r.get(1)?;
                    Ok(SnapshotExternalMetadata {
                        exif: serde_json::from_str(&exif_raw).unwrap_or_else(|_| json!({})),
                        xmp: serde_json::from_str(&xmp_raw).unwrap_or_else(|_| json!({})),
                        source_hash: r.get(2)?,
                        extracted_at: r.get(3)?,
                        error: r.get(4)?,
                    })
                })
                .ok();

            records.push(SnapshotRecord::Entry(Box::new(SnapshotEntryData {
                key,
                root_label,
                rel_path,
                filename,
                ext,
                title,
                note,
                size_bytes,
                width,
                height,
                quick_hash_blake3: qh,
                is_animated: is_anim,
                link_status,
                created_at,
                modified_at,
                deletion_date: del_date,
                deletion_policy: del_pol,
                tags,
                folders,
                links,
                palette,
                fields,
                hidden_fields,
                comments,
                annotations,
                ai_knowledge,
                external_metadata,
            })));
        }
    }

    // 8. relations (mapped to stable keys so IDs stay portable across vaults!)
    {
        let map_ref = |kind: &str, id: &str| -> String {
            match kind {
                "entry" => id
                    .parse::<i64>()
                    .ok()
                    .and_then(|eid| entry_id_to_key.get(&eid).cloned())
                    .unwrap_or_else(|| id.to_string()),
                "tag" => id
                    .parse::<i64>()
                    .ok()
                    .and_then(|tid| tag_id_to_slug.get(&tid).cloned())
                    .unwrap_or_else(|| id.to_string()),
                _ => id.to_string(),
            }
        };
        let mut stmt = r.prepare(
            "SELECT subject_kind, subject_id, predicate, object_kind, object_id
             FROM relations ORDER BY subject_kind, subject_id, predicate, object_kind, object_id",
        )?;
        for row in stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })? {
            let (sk, sid, pred, ok, oid) = row?;
            records.push(SnapshotRecord::Relation {
                subject_kind: sk.clone(),
                subject_ref: map_ref(&sk, &sid),
                predicate: pred,
                object_kind: ok.clone(),
                object_ref: map_ref(&ok, &oid),
            });
        }
    }

    // 9. settings & themes
    {
        let mut stmt = r.prepare("SELECT key, value_json FROM settings ORDER BY key")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (key, raw) = row?;
            let parsed = serde_json::from_str(&raw).unwrap_or(Value::String(raw));
            let value = if is_sensitive_setting_key(&key) {
                json!("[redacted]")
            } else {
                redact_snapshot_value(&parsed)
            };
            records.push(SnapshotRecord::Setting { key, value });
        }
    }
    {
        let mut stmt = r.prepare("SELECT id, name, tokens_json FROM themes ORDER BY id")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))? {
            let (id, name, raw) = row?;
            let tokens = serde_json::from_str(&raw).unwrap_or(json!({}));
            records.push(SnapshotRecord::Theme { id, name, tokens });
        }
    }

    Ok(records)
}

fn render_jsonl(records: &[SnapshotRecord]) -> Result<String, CoreError> {
    let mut lines = Vec::with_capacity(records.len());
    for rec in records {
        lines.push(serde_json::to_string(rec)?);
    }
    Ok(if lines.is_empty() {
        String::new()
    } else {
        format!("{}\n", lines.join("\n"))
    })
}

fn ttl_escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
}

fn render_turtle(records: &[SnapshotRecord]) -> Result<String, CoreError> {
    let mut out = String::new();
    out.push_str("@prefix vv: <https://studioeazy.dev/vvault#> .\n");
    out.push_str("@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .\n\n");

    let mut rel_idx = 0usize;
    for (idx, rec) in records.iter().enumerate() {
        let json_line = serde_json::to_string(rec)?;
        match rec {
            SnapshotRecord::Entry(e) => {
                let SnapshotEntryData {
                    key,
                    title,
                    ext,
                    tags,
                    ..
                } = &**e;
                out.push_str(&format!(
                    "<urn:vvault:entry:{idx}> a vv:Entry ;\n  vv:key \"{}\" ;\n  vv:title \"{}\" ;\n  vv:ext \"{}\" ;\n",
                    ttl_escape(key),
                    ttl_escape(title),
                    ttl_escape(ext),
                ));
                for t in tags {
                    out.push_str(&format!("  vv:hasTag \"{}\" ;\n", ttl_escape(t)));
                }
                out.push_str(&format!("  vv:record \"{}\" .\n\n", ttl_escape(&json_line)));
            }
            SnapshotRecord::Relation {
                subject_kind,
                subject_ref,
                predicate,
                object_kind,
                object_ref,
            } => {
                rel_idx += 1;
                out.push_str(&format!(
                    "<urn:vvault:relation:{rel_idx}> a vv:Relation ;\n  vv:subjectKind \"{}\" ;\n  vv:subjectRef \"{}\" ;\n  vv:predicate \"{}\" ;\n  vv:objectKind \"{}\" ;\n  vv:objectRef \"{}\" ;\n  vv:record \"{}\" .\n\n",
                    ttl_escape(subject_kind),
                    ttl_escape(subject_ref),
                    ttl_escape(predicate),
                    ttl_escape(object_kind),
                    ttl_escape(object_ref),
                    ttl_escape(&json_line),
                ));
            }
            _ => {
                out.push_str(&format!(
                    "<urn:vvault:rec:{idx}> a vv:SnapshotRecord ;\n  vv:record \"{}\" .\n\n",
                    ttl_escape(&json_line)
                ));
            }
        }
    }
    Ok(out)
}

fn ttl_unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn parse_turtle_records(ttl: &str) -> Result<Vec<SnapshotRecord>, CoreError> {
    let mut records = Vec::new();
    for line in ttl.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("vv:record \"") {
            let end = rest
                .rfind("\" .")
                .or_else(|| rest.rfind("\" ;"))
                .ok_or_else(|| CoreError::Validation("malformed vv:record line in Turtle snapshot".into()))?;
            let unescaped = ttl_unescape(&rest[..end]);
            let rec: SnapshotRecord = serde_json::from_str(&unescaped)?;
            records.push(rec);
        }
    }
    Ok(records)
}

pub fn export_snapshot(
    vault: &VaultDb,
    format: SnapshotFormat,
    out_path: Option<&str>,
) -> Result<Value, CoreError> {
    let default_name = match format {
        SnapshotFormat::Jsonl => "vault.jsonl",
        SnapshotFormat::Turtle => "vault.ttl",
    };
    let dest = out_path
        .map(PathBuf::from)
        .unwrap_or_else(|| vault.vault_dir.join("snapshots").join(default_name));
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let records = collect_sorted_records(vault)?;
    let content = match format {
        SnapshotFormat::Jsonl => render_jsonl(&records)?,
        SnapshotFormat::Turtle => render_turtle(&records)?,
    };
    let file_name = dest
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("snapshot");
    let tmp = dest.with_file_name(format!(".{file_name}.tmp"));
    fs::write(&tmp, content.as_bytes())?;
    if let Err(err) = fs::rename(&tmp, &dest) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }

    Ok(json!({
        "exported": true,
        "format": format,
        "path": dest.to_string_lossy().to_string(),
        "record_count": records.len(),
        "bytes": content.len()
    }))
}

fn snapshot_change_summary(
    vault: &VaultDb,
    records: &[SnapshotRecord],
) -> Result<Value, CoreError> {
    let old_records = collect_sorted_records(vault)?;
    let old_text = render_jsonl(&old_records)?;
    let new_text = render_jsonl(records)?;
    let old_lines: HashSet<&str> = old_text.lines().filter(|line| !line.trim().is_empty()).collect();
    let new_lines: HashSet<&str> = new_text.lines().filter(|line| !line.trim().is_empty()).collect();
    let added = new_lines.difference(&old_lines).count();
    let removed = old_lines.difference(&new_lines).count();
    let unchanged = new_lines.intersection(&old_lines).count();
    let mut by_kind: BTreeMap<String, usize> = BTreeMap::new();
    for record in records {
        let value = serde_json::to_value(record)?;
        let kind = value
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        *by_kind.entry(kind).or_default() += 1;
    }
    Ok(json!({
        "added": added,
        "removed": removed,
        "unchanged": unchanged,
        "records": records.len(),
        "by_kind": by_kind,
    }))
}

fn clear_snapshot_content(tx: &rusqlite::Transaction<'_>) -> Result<(), CoreError> {
    tx.execute_batch(
        "DELETE FROM deletion_review_entries;
         DELETE FROM deletion_reviews;
         DELETE FROM entry_embeddings;
         DELETE FROM entry_visual_hashes;
         DELETE FROM semantic_index_queue;
         DELETE FROM heavy_thumb_queue;
         DELETE FROM entry_annotations;
         DELETE FROM entry_comments;
         DELETE FROM entry_external_metadata;
         DELETE FROM entry_ai_knowledge;
         DELETE FROM entry_field_visibility;
         DELETE FROM entry_fields;
         DELETE FROM entry_links;
         DELETE FROM entry_palettes;
         DELETE FROM entry_folders;
         DELETE FROM entry_tags;
         DELETE FROM relations;
         DELETE FROM entries;
         DELETE FROM tag_parents;
         DELETE FROM tag_aliases;
         DELETE FROM tags;
         DELETE FROM tag_groups;
         DELETE FROM field_defs;
         DELETE FROM folders;
         DELETE FROM smart_folders;
         DELETE FROM roots;",
    )?;
    Ok(())
}

pub fn import_snapshot(
    vault: &mut VaultDb,
    format: SnapshotFormat,
    in_path: &str,
    mode: Option<&str>,
    dry_run: bool,
) -> Result<(Value, StateDelta), CoreError> {
    let content = fs::read_to_string(Path::new(in_path))?;
    let records: Vec<SnapshotRecord> = match format {
        SnapshotFormat::Jsonl => content
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(serde_json::from_str)
            .collect::<Result<Vec<_>, _>>()?,
        SnapshotFormat::Turtle => parse_turtle_records(&content)?,
    };

    let import_mode = match mode.unwrap_or("merge").trim().to_ascii_lowercase().as_str() {
        "merge" => "merge",
        "replace" => "replace",
        other => {
            return Err(CoreError::Validation(format!(
                "snapshot import mode must be merge or replace, got {other}"
            )))
        }
    };
    let mut summary = snapshot_change_summary(vault, &records)?;
    if let Some(obj) = summary.as_object_mut() {
        obj.insert("dry_run".into(), json!(dry_run));
        obj.insert("mode".into(), json!(import_mode));
    }
    if dry_run {
        return Ok((summary, StateDelta::default()));
    }

    let tx = vault.writer.transaction()?;
    if import_mode == "replace" {
        clear_snapshot_content(&tx)?;
    }
    let mut root_label_to_id: HashMap<String, i64> = HashMap::new();
    let mut tag_slug_to_id: HashMap<String, i64> = HashMap::new();
    let mut pending_tag_parents: Vec<(String, Vec<String>)> = Vec::new();
    let mut field_key_to_id: HashMap<String, i64> = HashMap::new();
    let mut entry_key_to_id: HashMap<String, i64> = HashMap::new();
    let mut pending_relations = Vec::new();
    let mut imported_entry_ids = Vec::new();

    for rec in &records {
        match rec {
            SnapshotRecord::VaultMeta { key, value } => {
                tx.execute(
                    "INSERT OR REPLACE INTO vault_meta (key, value) VALUES (?1, ?2)",
                    params![key, value],
                )?;
            }
            SnapshotRecord::Root {
                label,
                abs_path,
                watch_enabled,
                shadow_enabled,
                mirror_folders,
                storage_policy,
                cloud_provider,
                ignore_globs,
                status,
            } => {
                let globs_json = serde_json::to_string(ignore_globs)?;
                tx.execute(
                    "INSERT INTO roots
                        (label, abs_path, watch_enabled, shadow_enabled, mirror_folders,
                         storage_policy, cloud_provider, ignore_globs, status, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                     ON CONFLICT(abs_path) DO UPDATE SET
                        label = excluded.label,
                        watch_enabled = excluded.watch_enabled,
                        shadow_enabled = excluded.shadow_enabled,
                        mirror_folders = excluded.mirror_folders,
                        storage_policy = excluded.storage_policy,
                        cloud_provider = excluded.cloud_provider,
                        ignore_globs = excluded.ignore_globs,
                        status = excluded.status",
                    params![
                        label,
                        abs_path,
                        i64::from(*watch_enabled),
                        i64::from(*shadow_enabled),
                        i64::from(*mirror_folders),
                        storage_policy,
                        cloud_provider,
                        globs_json,
                        status,
                        now_iso()
                    ],
                )?;
                let rid: i64 = tx.query_row(
                    "SELECT id FROM roots WHERE abs_path = ?1",
                    params![abs_path],
                    |r| r.get(0),
                )?;
                root_label_to_id.insert(label.clone(), rid);
            }
            SnapshotRecord::Folder {
                id,
                name,
                parent_id,
                icon,
                color,
                line_color,
                sort_order,
                deletion_date,
                deletion_policy,
            } => {
                // Insert parent_id null first? Folders are sorted by id; disable FK or defer by two passes.
                let _ = (parent_id, id, name, icon, color, line_color, sort_order, deletion_date, deletion_policy);
            }
            SnapshotRecord::TagGroup {
                id,
                name,
                color,
                sort_order,
            } => {
                tx.execute(
                    "INSERT OR REPLACE INTO tag_groups (id, name, color, sort_order) VALUES (?1, ?2, ?3, ?4)",
                    params![id, name, color, sort_order],
                )?;
            }
            _ => {}
        }
    }

    // Two-pass folders (all folders first with parent_id = NULL, then set parent_id)
    for rec in &records {
        if let SnapshotRecord::Folder {
            id,
            name,
            icon,
            color,
            line_color,
            sort_order,
            deletion_date,
            deletion_policy,
            ..
        } = rec
        {
            tx.execute(
                "INSERT OR REPLACE INTO folders (id, name, parent_id, icon, color, line_color, sort_order, deletion_date, deletion_policy)
                 VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![id, name, icon, color, line_color, sort_order, deletion_date, deletion_policy],
            )?;
        }
    }
    for rec in &records {
        if let SnapshotRecord::Folder { id, parent_id, .. } = rec {
            if parent_id.is_some() {
                tx.execute(
                    "UPDATE folders SET parent_id = ?1 WHERE id = ?2",
                    params![parent_id, id],
                )?;
            }
        }
    }

    for rec in &records {
        match rec {
            SnapshotRecord::Tag {
                slug,
                name,
                group_id,
                color,
                icon,
                description,
                aliases,
                parents,
            } => {
                let effective_slug = if slug.is_empty() { slugify_tag(name) } else { slug.clone() };
                tx.execute(
                    "INSERT INTO tags (name, slug, group_id, color, icon, description)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(slug) DO UPDATE SET name = excluded.name, group_id = excluded.group_id, color = excluded.color, icon = excluded.icon, description = excluded.description",
                    params![name, effective_slug, group_id, color, icon, description],
                )?;
                let tid: i64 = tx.query_row(
                    "SELECT id FROM tags WHERE slug = ?1",
                    params![effective_slug],
                    |r| r.get(0),
                )?;
                tag_slug_to_id.insert(effective_slug.clone(), tid);
                for a in aliases {
                    tx.execute(
                        "INSERT OR IGNORE INTO tag_aliases (tag_id, alias) VALUES (?1, ?2)",
                        params![tid, a],
                    )?;
                }
                if !parents.is_empty() {
                    pending_tag_parents.push((effective_slug, parents.clone()));
                }
            }
            SnapshotRecord::FieldDef {
                key,
                label,
                field_type,
                options,
                searchable,
                sort_order,
            } => {
                let opts_json = serde_json::to_string(options)?;
                tx.execute(
                    "INSERT INTO field_defs (key, label, field_type, options_json, searchable, sort_order)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(key) DO UPDATE SET label = excluded.label, field_type = excluded.field_type, options_json = excluded.options_json, searchable = excluded.searchable, sort_order = excluded.sort_order",
                    params![key, label, field_type, opts_json, i64::from(*searchable), sort_order],
                )?;
                let fid: i64 = tx.query_row(
                    "SELECT id FROM field_defs WHERE key = ?1",
                    params![key],
                    |r| r.get(0),
                )?;
                field_key_to_id.insert(key.clone(), fid);
            }
            SnapshotRecord::SmartFolder {
                id,
                name,
                icon,
                color,
                filter,
                sort_order,
                created_at,
                updated_at,
            } => {
                let filter_json = serde_json::to_string(filter)?;
                tx.execute(
                    "INSERT OR REPLACE INTO smart_folders
                        (id, name, icon, color, filter_json, sort_order, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        id,
                        name,
                        icon,
                        color,
                        filter_json,
                        sort_order,
                        created_at,
                        updated_at
                    ],
                )?;
            }
            _ => {}
        }
    }

    for (child_slug, parents) in pending_tag_parents {
        if let Some(&cid) = tag_slug_to_id.get(&child_slug) {
            for p_slug in parents {
                if let Some(&pid) = tag_slug_to_id.get(&p_slug) {
                    if cid != pid {
                        tx.execute(
                            "INSERT OR IGNORE INTO tag_parents (child_tag_id, parent_tag_id) VALUES (?1, ?2)",
                            params![cid, pid],
                        )?;
                    }
                }
            }
        }
    }

    let now = now_iso();
    for rec in &records {
        match rec {
            SnapshotRecord::Entry(e) => {
                let SnapshotEntryData {
                    key,
                    root_label,
                    rel_path,
                    filename,
                    ext,
                    title,
                    note,
                    size_bytes,
                    width,
                    height,
                    quick_hash_blake3,
                    is_animated,
                    link_status,
                    created_at,
                    modified_at,
                    deletion_date,
                    deletion_policy,
                    tags,
                    folders,
                    links,
                    palette,
                    fields,
                    hidden_fields,
                    comments,
                    annotations,
                    ai_knowledge,
                    external_metadata,
                } = &**e;
                let rid = root_label
                    .as_ref()
                    .and_then(|rl| root_label_to_id.get(rl).copied());

                let existing_id: Option<i64> = match (rid, rel_path) {
                    (Some(r_id), Some(rp)) => tx
                        .query_row(
                            "SELECT id FROM entries WHERE root_id = ?1 AND rel_path = ?2",
                            params![r_id, rp],
                            |r| r.get(0),
                        )
                        .ok(),
                    _ => tx
                        .query_row(
                            "SELECT id FROM entries WHERE root_id IS NULL AND title = ?1 AND ext = ?2 AND created_at = ?3",
                            params![title, ext, created_at],
                            |r| r.get(0),
                        )
                        .ok(),
                };

                let eid = if let Some(id) = existing_id {
                    tx.execute(
                        "UPDATE entries SET filename = ?1, ext = ?2, title = ?3, note = ?4,
                         size_bytes = ?5, width = ?6, height = ?7, quick_hash_blake3 = ?8,
                         is_animated = ?9, link_status = ?10, modified_at = ?11, indexed_at = ?12,
                         deletion_date = ?13, deletion_policy = ?14
                         WHERE id = ?15",
                        params![
                            filename,
                            ext,
                            title,
                            note,
                            size_bytes,
                            width,
                            height,
                            quick_hash_blake3,
                            i64::from(*is_animated),
                            link_status,
                            modified_at,
                            now,
                            deletion_date,
                            deletion_policy,
                            id
                        ],
                    )?;
                    id
                } else {
                    tx.execute(
                        "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, width, height, quick_hash_blake3, is_animated, link_status, created_at, modified_at, indexed_at, deletion_date, deletion_policy)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                        params![
                            rid,
                            rel_path,
                            filename,
                            ext,
                            title,
                            note,
                            size_bytes,
                            width,
                            height,
                            quick_hash_blake3,
                            i64::from(*is_animated),
                            link_status,
                            created_at,
                            modified_at,
                            now,
                            deletion_date,
                            deletion_policy
                        ],
                    )?;
                    tx.last_insert_rowid()
                };

                entry_key_to_id.insert(key.clone(), eid);
                imported_entry_ids.push(eid);

                tx.execute("DELETE FROM entry_tags WHERE entry_id = ?1", params![eid])?;
                for t_slug in tags {
                    if let Some(&tid) = tag_slug_to_id.get(t_slug) {
                        tx.execute(
                            "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at) VALUES (?1, ?2, ?3)",
                            params![eid, tid, now],
                        )?;
                    }
                }

                tx.execute("DELETE FROM entry_folders WHERE entry_id = ?1", params![eid])?;
                for fid in folders {
                    tx.execute(
                        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                        params![eid, fid],
                    )?;
                }

                tx.execute("DELETE FROM entry_links WHERE entry_id = ?1", params![eid])?;
                for url in links {
                    tx.execute(
                        "INSERT INTO entry_links (entry_id, url, label) VALUES (?1, ?2, '')",
                        params![eid, url],
                    )?;
                }

                tx.execute("DELETE FROM entry_palettes WHERE entry_id = ?1", params![eid])?;
                for (rank, raw_hex) in palette.iter().enumerate() {
                    if let Ok(hex) = normalize_hex(raw_hex) {
                        let (r, g, b, l, a, b_ok) = hex_to_rgb_oklab(&hex)?;
                        tx.execute(
                            "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                            params![eid, rank as i64, hex, r, g, b, l, a, b_ok],
                        )?;
                    }
                }

                tx.execute("DELETE FROM entry_fields WHERE entry_id = ?1", params![eid])?;
                for (fk, fv) in fields {
                    if let Some(&fd_id) = field_key_to_id.get(fk) {
                        let fv_json = serde_json::to_string(fv)?;
                        tx.execute(
                            "INSERT INTO entry_fields (entry_id, field_def_id, value_json, updated_at) VALUES (?1, ?2, ?3, ?4)",
                            params![eid, fd_id, fv_json, now],
                        )?;
                    }
                }

                tx.execute("DELETE FROM entry_comments WHERE entry_id = ?1", params![eid])?;
                for c in comments {
                    tx.execute(
                        "INSERT INTO entry_comments (id, entry_id, text, rect_x, rect_y, rect_w, rect_h, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![c.id, eid, c.text, c.rect_x, c.rect_y, c.rect_w, c.rect_h, c.created_at],
                    )?;
                }

                tx.execute(
                    "DELETE FROM entry_field_visibility WHERE entry_id = ?1",
                    params![eid],
                )?;
                for field_key in hidden_fields {
                    if let Some(&fd_id) = field_key_to_id.get(field_key) {
                        tx.execute(
                            "INSERT OR REPLACE INTO entry_field_visibility
                                (entry_id, field_def_id, is_hidden)
                             VALUES (?1, ?2, 1)",
                            params![eid, fd_id],
                        )?;
                    }
                }

                tx.execute(
                    "DELETE FROM entry_annotations WHERE entry_id = ?1",
                    params![eid],
                )?;
                let effective_annotations: Vec<SnapshotAnnotation> = if annotations.is_empty() {
                    comments
                        .iter()
                        .map(|comment| SnapshotAnnotation {
                            id: comment.id.clone(),
                            kind: "region_note".into(),
                            text: comment.text.clone(),
                            geometry: json!({
                                "x": comment.rect_x,
                                "y": comment.rect_y,
                                "w": comment.rect_w,
                                "h": comment.rect_h,
                            }),
                            style: json!({}),
                            time_start_ms: None,
                            time_end_ms: None,
                            frame_index: None,
                            frame_end: None,
                            fps: None,
                            page_index: None,
                            created_at: comment.created_at.clone(),
                            updated_at: comment.created_at.clone(),
                        })
                        .collect()
                } else {
                    annotations.clone()
                };
                for annotation in &effective_annotations {
                    tx.execute(
                        "INSERT OR REPLACE INTO entry_annotations
                            (id, entry_id, kind, text, geometry_json, style_json, time_start_ms,
                             time_end_ms, frame_index, frame_end, fps, page_index, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                        params![
                            annotation.id,
                            eid,
                            annotation.kind,
                            annotation.text,
                            serde_json::to_string(&annotation.geometry)?,
                            serde_json::to_string(&annotation.style)?,
                            annotation.time_start_ms,
                            annotation.time_end_ms,
                            annotation.frame_index,
                            annotation.frame_end,
                            annotation.fps,
                            annotation.page_index,
                            annotation.created_at,
                            annotation.updated_at
                        ],
                    )?;
                }

                if let Some(knowledge) = ai_knowledge {
                    tx.execute(
                        "INSERT INTO entry_ai_knowledge
                            (entry_id, summary, keywords_json, objects_json, style_mood, asset_type,
                             visible_text, detail_tier, source, model_id, confidence, source_hash, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                         ON CONFLICT(entry_id) DO UPDATE SET
                            summary = excluded.summary,
                            keywords_json = excluded.keywords_json,
                            objects_json = excluded.objects_json,
                            style_mood = excluded.style_mood,
                            asset_type = excluded.asset_type,
                            visible_text = excluded.visible_text,
                            detail_tier = excluded.detail_tier,
                            source = excluded.source,
                            model_id = excluded.model_id,
                            confidence = excluded.confidence,
                            source_hash = excluded.source_hash,
                            updated_at = excluded.updated_at",
                        params![
                            eid,
                            knowledge.summary,
                            serde_json::to_string(&knowledge.keywords)?,
                            serde_json::to_string(&knowledge.objects)?,
                            knowledge.style_mood,
                            knowledge.asset_type,
                            knowledge.visible_text,
                            knowledge.detail_tier,
                            knowledge.source,
                            knowledge.model_id,
                            knowledge.confidence,
                            knowledge.source_hash,
                            knowledge.updated_at
                        ],
                    )?;
                }

                if let Some(metadata) = external_metadata {
                    tx.execute(
                        "INSERT OR REPLACE INTO entry_external_metadata
                            (entry_id, exif_json, xmp_json, source_hash, extracted_at, error)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![
                            eid,
                            serde_json::to_string(&metadata.exif)?,
                            serde_json::to_string(&metadata.xmp)?,
                            metadata.source_hash,
                            metadata.extracted_at,
                            metadata.error
                        ],
                    )?;
                }

                refresh_entry_fts(&tx, eid)?;
            }
            SnapshotRecord::Relation { .. } => {
                pending_relations.push(rec);
            }
            SnapshotRecord::Setting { key, value } => {
                if is_sensitive_setting_key(key) || contains_redacted(value) {
                    continue;
                }
                let raw = serde_json::to_string(value)?;
                tx.execute(
                    "INSERT OR REPLACE INTO settings (key, value_json) VALUES (?1, ?2)",
                    params![key, raw],
                )?;
            }
            SnapshotRecord::Theme { id, name, tokens } => {
                let raw = serde_json::to_string(tokens)?;
                tx.execute(
                    "INSERT OR REPLACE INTO themes (id, name, tokens_json) VALUES (?1, ?2, ?3)",
                    params![id, name, raw],
                )?;
            }
            _ => {}
        }
    }

    for rec in pending_relations {
        if let SnapshotRecord::Relation {
            subject_kind,
            subject_ref,
            predicate,
            object_kind,
            object_ref,
        } = rec
        {
            let resolve = |kind: &str, r: &str| -> String {
                match kind {
                    "entry" => entry_key_to_id
                        .get(r)
                        .map(|id| id.to_string())
                        .unwrap_or_else(|| r.to_string()),
                    "tag" => tag_slug_to_id
                        .get(r)
                        .map(|id| id.to_string())
                        .unwrap_or_else(|| r.to_string()),
                    _ => r.to_string(),
                }
            };
            tx.execute(
                "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    subject_kind,
                    resolve(subject_kind, subject_ref),
                    predicate,
                    object_kind,
                    resolve(object_kind, object_ref),
                    now
                ],
            )?;
        }
    }

    tx.commit()?;

    let mut payload = summary;
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("imported".into(), json!(true));
        obj.insert("format".into(), json!(format));
        obj.insert("record_count".into(), json!(records.len()));
        obj.insert("entries_imported".into(), json!(imported_entry_ids.len()));
    }
    Ok((
        payload,
        StateDelta {
            updated_entry_ids: imported_entry_ids,
            facets_dirty: true,
            folders_dirty: true,
            ..Default::default()
        },
    ))
}

pub fn diff_snapshot(vault: &VaultDb) -> Result<Value, CoreError> {
    let snap_path = vault.vault_dir.join("snapshots").join("vault.jsonl");
    if !snap_path.exists() {
        return Ok(json!({
            "snapshot_exists": false,
            "added": 0,
            "removed": 0,
            "unchanged": 0
        }));
    }
    let old_text = fs::read_to_string(&snap_path)?;
    let old_lines: HashSet<&str> = old_text.lines().filter(|l| !l.trim().is_empty()).collect();

    let records = collect_sorted_records(vault)?;
    let cur_text = render_jsonl(&records)?;
    let cur_lines: HashSet<&str> = cur_text.lines().filter(|l| !l.trim().is_empty()).collect();

    let added = cur_lines.difference(&old_lines).count();
    let removed = old_lines.difference(&cur_lines).count();
    let unchanged = cur_lines.intersection(&old_lines).count();

    Ok(json!({
        "snapshot_exists": true,
        "added": added,
        "removed": removed,
        "unchanged": unchanged,
    }))
}
