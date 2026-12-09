use rusqlite::types::Value as SqlValue;
use serde_json::{json, Value};

use crate::db::VaultDb;
use crate::handlers::entries::attach_top_colors;
use crate::messages::{EntryCardDto, SearchQuery};
use crate::CoreError;

/// Sanitizes arbitrary user search input into safe quoted FTS5 prefix terms so punctuation
/// (e.g. `my-file.psd`, `C++`, `foo:bar`) never triggers FTS5 syntax errors.
pub fn build_safe_fts_query(input: &str) -> Option<String> {
    let tokens: Vec<String> = input
        .split_whitespace()
        .filter_map(|raw| {
            let cleaned = raw.trim().replace('"', "");
            if cleaned.is_empty() {
                None
            } else {
                Some(format!("\"{cleaned}\"*"))
            }
        })
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

pub fn query_search(db: Option<&VaultDb>, q: SearchQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SearchQuery::Window {
            text,
            folder_id,
            include_subfolders,
            tags,
            file_types,
            offset,
            limit,
            query_seq,
        } => {
            let capped_limit = limit.clamp(1, 500) as i64;
            let mut ctes: Vec<String> = Vec::new();
            let mut joins: Vec<String> = Vec::new();
            let mut wheres: Vec<String> = vec!["e.deletion_date IS NULL".to_string()];
            let mut bind_params: Vec<SqlValue> = Vec::new();

            if let Some(ref raw_text) = text {
                if let Some(fts_expr) = build_safe_fts_query(raw_text) {
                    joins.push("JOIN entries_fts fts ON fts.entry_id = e.id".to_string());
                    let idx = bind_params.len() + 1;
                    bind_params.push(SqlValue::Text(fts_expr));
                    wheres.push(format!("entries_fts MATCH ?{idx}"));
                }
            }

            if let Some(ref fid) = folder_id {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Text(fid.clone()));
                if include_subfolders {
                    ctes.push(format!(
                        "target_folders(id) AS (
                            SELECT id FROM folders WHERE id = ?{idx} AND deletion_date IS NULL
                            UNION ALL
                            SELECT f.id FROM folders f JOIN target_folders tf ON f.parent_id = tf.id WHERE f.deletion_date IS NULL
                        )"
                    ));
                    wheres.push(
                        "EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id AND ef.folder_id IN (SELECT id FROM target_folders))"
                            .to_string(),
                    );
                } else {
                    wheres.push(format!(
                        "EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id AND ef.folder_id = ?{idx})"
                    ));
                }
            }

            if !tags.is_empty() {
                let start_idx = bind_params.len() + 1;
                for t in &tags {
                    bind_params.push(SqlValue::Text(t.trim().to_string()));
                }
                let tag_placeholders = (start_idx..start_idx + tags.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                ctes.push(format!(
                    "target_tags(tid) AS (
                        SELECT id FROM tags WHERE name IN ({tag_placeholders}) OR slug IN ({tag_placeholders})
                        UNION
                        SELECT tp.child_tag_id FROM tag_parents tp JOIN target_tags tt ON tp.parent_tag_id = tt.tid
                    )"
                ));
                wheres.push(
                    "EXISTS (SELECT 1 FROM entry_tags et WHERE et.entry_id = e.id AND et.tag_id IN (SELECT tid FROM target_tags))"
                        .to_string(),
                );
            }

            if !file_types.is_empty() {
                let start_idx = bind_params.len() + 1;
                for ft in &file_types {
                    bind_params.push(SqlValue::Text(ft.trim().trim_start_matches('.').to_ascii_lowercase()));
                }
                let ext_placeholders = (start_idx..start_idx + file_types.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                wheres.push(format!("LOWER(e.ext) IN ({ext_placeholders})"));
            }

            let cte_sql = if ctes.is_empty() {
                String::new()
            } else {
                format!("WITH RECURSIVE {} ", ctes.join(", "))
            };
            let join_sql = joins.join(" ");
            let where_sql = wheres.join(" AND ");

            let count_sql = format!("{cte_sql}SELECT COUNT(*) FROM entries e {join_sql} WHERE {where_sql}");
            let total_count: i64 = vault.reader.query_row(
                &count_sql,
                rusqlite::params_from_iter(bind_params.iter()),
                |r| r.get(0),
            )?;

            let limit_idx = bind_params.len() + 1;
            let offset_idx = bind_params.len() + 2;
            let mut window_params = bind_params;
            window_params.push(SqlValue::Integer(capped_limit));
            window_params.push(SqlValue::Integer(offset as i64));

            let window_sql = format!(
                "{cte_sql}SELECT e.id, e.title, e.ext, e.width, e.height, e.is_animated,
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)), e.size_bytes, e.link_status, e.duration_ms
                 FROM entries e {join_sql}
                 WHERE {where_sql}
                 ORDER BY e.modified_at DESC, e.id DESC
                 LIMIT ?{limit_idx} OFFSET ?{offset_idx}"
            );

            let mut stmt = vault.reader.prepare(&window_sql)?;
            let mut cards: Vec<EntryCardDto> = stmt
                .query_map(rusqlite::params_from_iter(window_params.iter()), |r| {
                    Ok(EntryCardDto {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        ext: r.get(2)?,
                        w: r.get::<_, i64>(3)?.max(0) as u32,
                        h: r.get::<_, i64>(4)?.max(0) as u32,
                        is_animated: r.get::<_, i64>(5)? != 0,
                        thumb_key: r.get(6)?,
                        size_bytes: r.get::<_, i64>(7)?.max(0) as u64,
                        top_colors: vec![],
                        link_status: r.get(8)?,
                        duration_ms: r.get::<_, Option<i64>>(9)?.map(|d| d.max(0) as u64),
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;

            attach_top_colors(&vault.reader, &mut cards)?;

            Ok(json!({
                "total_count": total_count,
                "query_seq": query_seq,
                "offset": offset,
                "limit": capped_limit,
                "window": cards,
            }))
        }
        SearchQuery::Facets => {
            let total_active: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL",
                [],
                |r| r.get(0),
            )?;
            let total_trashed: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries WHERE deletion_date IS NOT NULL",
                [],
                |r| r.get(0),
            )?;
            let uncategorized_count: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries e
                 WHERE e.deletion_date IS NULL
                   AND NOT EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id)",
                [],
                |r| r.get(0),
            )?;
            let untagged_count: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries e
                 WHERE e.deletion_date IS NULL
                   AND NOT EXISTS (SELECT 1 FROM entry_tags et WHERE et.entry_id = e.id)",
                [],
                |r| r.get(0),
            )?;

            let mut ext_stmt = vault.reader.prepare(
                "SELECT UPPER(ext), COUNT(*) FROM entries WHERE deletion_date IS NULL GROUP BY UPPER(ext) ORDER BY COUNT(*) DESC",
            )?;
            let file_types: Vec<Value> = ext_stmt
                .query_map([], |r| {
                    Ok(json!({ "ext": r.get::<_, String>(0)?, "count": r.get::<_, i64>(1)? }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut tag_stmt = vault.reader.prepare(
                "SELECT t.id, t.name, COUNT(et.entry_id) AS cnt
                 FROM tags t
                 LEFT JOIN entry_tags et ON et.tag_id = t.id
                 LEFT JOIN entries e ON e.id = et.entry_id AND e.deletion_date IS NULL
                 GROUP BY t.id
                 ORDER BY cnt DESC, t.name",
            )?;
            let tags: Vec<Value> = tag_stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "count": r.get::<_, i64>(2)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            Ok(json!({
                "total_active": total_active,
                "total_trashed": total_trashed,
                "uncategorized_count": uncategorized_count,
                "untagged_count": untagged_count,
                "file_types": file_types,
                "tags": tags,
            }))
        }
    }
}
