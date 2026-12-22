use regex::RegexBuilder;
use rusqlite::types::Value as SqlValue;
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, VaultDb};
use crate::handlers::entries::attach_top_colors;
use crate::messages::{EntryCardDto, SearchQuery, SearchWindowParams};
use crate::CoreError;

#[derive(Debug, Default)]
struct ParsedHybridQuery {
    fts_expr: Option<String>,
    excluded_fts_terms: Vec<String>,
    include_tags: Vec<String>,
    exclude_tags: Vec<String>,
    include_exts: Vec<String>,
    path_globs: Vec<String>,
    field_filters: Vec<(String, String)>,
    regex_filters: Vec<regex::Regex>,
}

fn split_query_tokens(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut in_regex = false;

    for ch in input.chars() {
        match ch {
            '"' if !in_regex => {
                in_quotes = !in_quotes;
                current.push(ch);
            }
            '/' if !in_quotes && (current.is_empty() || in_regex) => {
                in_regex = !in_regex;
                current.push(ch);
            }
            c if c.is_whitespace() && !in_quotes && !in_regex => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn parse_hybrid_query(input: &str) -> Result<ParsedHybridQuery, CoreError> {
    let mut parsed = ParsedHybridQuery::default();
    let tokens = split_query_tokens(input);
    let mut fts_parts: Vec<String> = Vec::new();
    let mut expect_not = false;

    for tok in tokens {
        let upper = tok.to_ascii_uppercase();
        if upper == "AND" {
            if !fts_parts.is_empty() && fts_parts.last().map(String::as_str) != Some("AND") {
                fts_parts.push("AND".into());
            }
            continue;
        }
        if upper == "OR" {
            if !fts_parts.is_empty() && fts_parts.last().map(String::as_str) != Some("OR") {
                fts_parts.push("OR".into());
            }
            continue;
        }
        if upper == "NOT" {
            expect_not = true;
            continue;
        }

        // Regex token: /pattern/ or /pattern/i
        if tok.starts_with('/') && tok.len() >= 2 {
            if let Some(last_slash) = tok.rfind('/') {
                if last_slash > 0 {
                    let pattern = &tok[1..last_slash];
                    let flags = &tok[last_slash + 1..];
                    let ci = flags.contains('i');
                    let re = RegexBuilder::new(pattern)
                        .case_insensitive(ci)
                        .build()
                        .map_err(|e| CoreError::Validation(format!("invalid regex /{pattern}/: {e}")))?;
                    parsed.regex_filters.push(re);
                    expect_not = false;
                    continue;
                }
            }
        }

        let (negated, body) = if let Some(rest) = tok.strip_prefix('-') {
            (true, rest)
        } else {
            (expect_not, tok.as_str())
        };
        expect_not = false;

        if let Some((qual, val)) = body.split_once(':') {
            let q_lower = qual.to_ascii_lowercase();
            let clean_val = val.trim_matches('"').trim().to_string();
            if !clean_val.is_empty() {
                match q_lower.as_str() {
                    "tag" => {
                        if negated {
                            parsed.exclude_tags.push(clean_val);
                        } else {
                            parsed.include_tags.push(clean_val);
                        }
                        continue;
                    }
                    "ext" => {
                        parsed
                            .include_exts
                            .push(clean_val.trim_start_matches('.').to_ascii_lowercase());
                        continue;
                    }
                    "path" => {
                        parsed.path_globs.push(clean_val);
                        continue;
                    }
                    "field" => {
                        if let Some((fk, fv)) = clean_val.split_once('=') {
                            parsed
                                .field_filters
                                .push((fk.trim().to_string(), fv.trim().to_string()));
                            continue;
                        }
                    }
                    _ => {}
                }
            }
        }

        let clean = body.trim().replace('"', "");
        if clean.is_empty() {
            continue;
        }
        if negated {
            parsed.excluded_fts_terms.push(format!("\"{clean}\"*"));
        } else {
            if !fts_parts.is_empty()
                && !matches!(fts_parts.last().map(String::as_str), Some("AND" | "OR"))
            {
                fts_parts.push("AND".into());
            }
            if body.starts_with('"') && body.ends_with('"') {
                fts_parts.push(format!("\"{clean}\""));
            } else {
                fts_parts.push(format!("\"{clean}\"*"));
            }
        }
    }

    while matches!(fts_parts.last().map(String::as_str), Some("AND" | "OR")) {
        fts_parts.pop();
    }
    if !fts_parts.is_empty() {
        parsed.fts_expr = Some(fts_parts.join(" "));
    }
    Ok(parsed)
}

/// Sanitizes arbitrary user search input into safe quoted FTS5 prefix terms.
pub fn build_safe_fts_query(input: &str) -> Option<String> {
    parse_hybrid_query(input).ok().and_then(|p| p.fts_expr)
}

pub fn query_search(db: Option<&VaultDb>, q: SearchQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SearchQuery::Window(params) => {
            let SearchWindowParams {
                text,
                folder_id,
                folder_ids,
                include_subfolders,
                tags,
                file_types,
                color_hex,
                color_tolerance,
                shape,
                min_width,
                max_width,
                min_height,
                max_height,
                min_size_bytes,
                max_size_bytes,
                has_note,
                has_links,
                has_comments,
                special_view,
                sort_field,
                sort_order,
                sort_seed,
                offset,
                limit,
                query_seq,
            } = *params;
            let capped_limit = limit.clamp(1, 500) as i64;
            let parsed = match text.as_deref() {
                Some(t) if !t.trim().is_empty() => parse_hybrid_query(t)?,
                _ => ParsedHybridQuery::default(),
            };

            let mut ctes: Vec<String> = Vec::new();
            let mut joins: Vec<String> = Vec::new();
            let mut wheres: Vec<String> = vec!["e.deletion_date IS NULL".to_string()];
            let mut bind_params: Vec<SqlValue> = Vec::new();

            if let Some(ref fts_expr) = parsed.fts_expr {
                joins.push("JOIN entries_fts fts ON fts.entry_id = e.id".to_string());
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Text(fts_expr.clone()));
                wheres.push(format!("entries_fts MATCH ?{idx}"));
            }

            for excl in &parsed.excluded_fts_terms {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Text(excl.clone()));
                wheres.push(format!(
                    "e.id NOT IN (SELECT entry_id FROM entries_fts WHERE entries_fts MATCH ?{idx})"
                ));
            }

            if let Some(ref sv) = special_view {
                match sv.to_ascii_lowercase().as_str() {
                    "uncategorized" => {
                        wheres.push(
                            "NOT EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id)"
                                .into(),
                        );
                    }
                    "untagged" => {
                        wheres.push(
                            "NOT EXISTS (SELECT 1 FROM entry_tags et WHERE et.entry_id = e.id)"
                                .into(),
                        );
                    }
                    _ => {}
                }
            }

            let mut target_folder_ids = folder_ids;
            if let Some(ref fid) = folder_id {
                if !fid.trim().is_empty() && !target_folder_ids.contains(fid) {
                    target_folder_ids.push(fid.clone());
                }
            }
            if !target_folder_ids.is_empty() {
                let start_idx = bind_params.len() + 1;
                for fid in &target_folder_ids {
                    bind_params.push(SqlValue::Text(fid.clone()));
                }
                let f_ph = (start_idx..start_idx + target_folder_ids.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                if include_subfolders {
                    ctes.push(format!(
                        "target_folders(id) AS (
                            SELECT id FROM folders WHERE id IN ({f_ph}) AND deletion_date IS NULL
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
                        "EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id AND ef.folder_id IN ({f_ph}))"
                    ));
                }
            }

            // Combine explicit tags param + inline `tag:...` qualifiers
            let mut all_inc_tags = tags;
            all_inc_tags.extend(parsed.include_tags);
            if !all_inc_tags.is_empty() {
                let start_idx = bind_params.len() + 1;
                for t in &all_inc_tags {
                    bind_params.push(SqlValue::Text(t.trim().to_string()));
                }
                let tag_placeholders = (start_idx..start_idx + all_inc_tags.len())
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

            if !parsed.exclude_tags.is_empty() {
                let start_idx = bind_params.len() + 1;
                for t in &parsed.exclude_tags {
                    bind_params.push(SqlValue::Text(t.trim().to_string()));
                }
                let ex_ph = (start_idx..start_idx + parsed.exclude_tags.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                ctes.push(format!(
                    "excluded_tags(tid) AS (
                        SELECT id FROM tags WHERE name IN ({ex_ph}) OR slug IN ({ex_ph})
                        UNION
                        SELECT tp.child_tag_id FROM tag_parents tp JOIN excluded_tags et ON tp.parent_tag_id = et.tid
                    )"
                ));
                wheres.push(
                    "NOT EXISTS (SELECT 1 FROM entry_tags et WHERE et.entry_id = e.id AND et.tag_id IN (SELECT tid FROM excluded_tags))"
                        .to_string(),
                );
            }

            let mut all_exts = file_types;
            all_exts.extend(parsed.include_exts);
            if !all_exts.is_empty() {
                let start_idx = bind_params.len() + 1;
                for ft in &all_exts {
                    bind_params.push(SqlValue::Text(
                        ft.trim().trim_start_matches('.').to_ascii_lowercase(),
                    ));
                }
                let ext_placeholders = (start_idx..start_idx + all_exts.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                wheres.push(format!("LOWER(e.ext) IN ({ext_placeholders})"));
            }

            for pg in &parsed.path_globs {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Text(format!("%{pg}%")));
                wheres.push(format!("COALESCE(e.rel_path, e.filename) LIKE ?{idx}"));
            }

            for (fk, fv) in &parsed.field_filters {
                let k_idx = bind_params.len() + 1;
                let v_idx = bind_params.len() + 2;
                bind_params.push(SqlValue::Text(fk.clone()));
                bind_params.push(SqlValue::Text(format!("%{fv}%")));
                wheres.push(format!(
                    "EXISTS (
                        SELECT 1 FROM entry_fields ef
                        JOIN field_defs fd ON fd.id = ef.field_def_id
                        WHERE ef.entry_id = e.id
                          AND (LOWER(fd.key) = LOWER(?{k_idx}) OR LOWER(fd.label) = LOWER(?{k_idx}))
                          AND LOWER(ef.value_json) LIKE LOWER(?{v_idx})
                    )"
                ));
            }

            // Perceptual OKLab color tolerance filter
            if let Some(ref hex) = color_hex {
                let (_, _, _, tl, ta, tb) = hex_to_rgb_oklab(hex)?;
                let tol = color_tolerance.unwrap_or(25.0).clamp(0.0, 100.0);
                let max_dist = (tol / 100.0) * 0.45;
                let max_dist_sq = max_dist * max_dist;
                let l_idx = bind_params.len() + 1;
                let a_idx = bind_params.len() + 2;
                let b_idx = bind_params.len() + 3;
                let d_idx = bind_params.len() + 4;
                bind_params.push(SqlValue::Real(tl));
                bind_params.push(SqlValue::Real(ta));
                bind_params.push(SqlValue::Real(tb));
                bind_params.push(SqlValue::Real(max_dist_sq));
                wheres.push(format!(
                    "EXISTS (
                        SELECT 1 FROM entry_palettes ep
                        WHERE ep.entry_id = e.id
                          AND ((ep.l - ?{l_idx})*(ep.l - ?{l_idx}) + (ep.a - ?{a_idx})*(ep.a - ?{a_idx}) + (ep.b_ok - ?{b_idx})*(ep.b_ok - ?{b_idx})) <= ?{d_idx}
                    )"
                ));
            }

            // Shape ratios (exact match with useViewController.ts: square 0.95..=1.05)
            if let Some(ref shp) = shape {
                match shp.to_ascii_lowercase().as_str() {
                    "square" => wheres.push(
                        "e.height > 0 AND (CAST(e.width AS REAL) / e.height) BETWEEN 0.95 AND 1.05"
                            .into(),
                    ),
                    "horizontal" => wheres.push(
                        "e.height > 0 AND (CAST(e.width AS REAL) / e.height) > 1.05".into(),
                    ),
                    "vertical" => wheres.push(
                        "e.height > 0 AND (CAST(e.width AS REAL) / e.height) < 0.95".into(),
                    ),
                    _ => {}
                }
            }

            if let Some(mw) = min_width {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(mw as i64));
                wheres.push(format!("e.width >= ?{idx}"));
            }
            if let Some(mw) = max_width {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(mw as i64));
                wheres.push(format!("e.width <= ?{idx}"));
            }
            if let Some(mh) = min_height {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(mh as i64));
                wheres.push(format!("e.height >= ?{idx}"));
            }
            if let Some(mh) = max_height {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(mh as i64));
                wheres.push(format!("e.height <= ?{idx}"));
            }
            if let Some(ms) = min_size_bytes {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(ms as i64));
                wheres.push(format!("e.size_bytes >= ?{idx}"));
            }
            if let Some(ms) = max_size_bytes {
                let idx = bind_params.len() + 1;
                bind_params.push(SqlValue::Integer(ms as i64));
                wheres.push(format!("e.size_bytes <= ?{idx}"));
            }

            if let Some(ref hn) = has_note {
                match hn.to_ascii_lowercase().as_str() {
                    "yes" => wheres.push("LENGTH(TRIM(e.note)) > 0".into()),
                    "no" => wheres.push("LENGTH(TRIM(e.note)) = 0".into()),
                    _ => {}
                }
            }
            if let Some(ref hl) = has_links {
                match hl.to_ascii_lowercase().as_str() {
                    "yes" => wheres.push("EXISTS (SELECT 1 FROM entry_links el WHERE el.entry_id = e.id)".into()),
                    "no" => wheres.push("NOT EXISTS (SELECT 1 FROM entry_links el WHERE el.entry_id = e.id)".into()),
                    _ => {}
                }
            }
            if let Some(ref hc) = has_comments {
                match hc.to_ascii_lowercase().as_str() {
                    "yes" => wheres.push("EXISTS (SELECT 1 FROM entry_comments ec WHERE ec.entry_id = e.id)".into()),
                    "no" => wheres.push("NOT EXISTS (SELECT 1 FROM entry_comments ec WHERE ec.entry_id = e.id)".into()),
                    _ => {}
                }
            }

            let order_col = match sort_field.as_deref() {
                Some("title") => "LOWER(e.title)",
                Some("id") => "e.id",
                Some("size") => "e.size_bytes",
                Some("width") => "e.width",
                Some("height") => "e.height",
                Some("dateCreated") | Some("created_at") => "e.created_at",
                Some("fileType") | Some("ext") => "LOWER(e.ext)",
                _ => "e.modified_at",
            };
            let order_dir = match sort_order.as_deref() {
                Some("asc") => "ASC",
                _ => "DESC",
            };
            let order_sql = if sort_field.as_deref() == Some("random") {
                let seed = (sort_seed.unwrap_or(1) % 2_147_483_647).max(1);
                format!(
                    "ORDER BY ((e.id * {seed}) % 2147483647) ASC, e.id ASC"
                )
            } else {
                format!("ORDER BY {order_col} {order_dir}, e.id {order_dir}")
            };

            let cte_sql = if ctes.is_empty() {
                String::new()
            } else {
                format!("WITH RECURSIVE {} ", ctes.join(", "))
            };
            let join_sql = joins.join(" ");
            let where_sql = wheres.join(" AND ");

            // If `/regex/` filters exist, evaluate regex against SQL-narrowed candidates cleanly
            if !parsed.regex_filters.is_empty() {
                let sql = format!(
                    "{cte_sql}SELECT e.id, e.title, e.ext, e.width, e.height, e.is_animated,
                            COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)), e.size_bytes, e.link_status, e.duration_ms,
                            e.created_at, e.modified_at,
                            (SELECT ef.folder_id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id
                             WHERE ef.entry_id = e.id AND f.deletion_date IS NULL
                             ORDER BY f.sort_order, f.name LIMIT 1),
                            e.filename, COALESCE(e.rel_path, ''), e.note
                     FROM entries e {join_sql}
                     WHERE {where_sql}
                     {order_sql}"
                );
                let mut stmt = vault.reader.prepare(&sql)?;
                let mut matched: Vec<EntryCardDto> = Vec::new();
                for row in stmt.query_map(rusqlite::params_from_iter(bind_params.iter()), |r| {
                    Ok((
                        EntryCardDto {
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
                            created_at: r.get(10)?,
                            modified_at: r.get(11)?,
                            primary_folder_id: r.get(12)?,
                        },
                        r.get::<_, String>(13)?,
                        r.get::<_, String>(14)?,
                        r.get::<_, String>(15)?,
                    ))
                })? {
                    let (card, fname, rpath, note) = row?;
                    let all_match = parsed.regex_filters.iter().all(|re| {
                        re.is_match(&card.title)
                            || re.is_match(&fname)
                            || re.is_match(&rpath)
                            || re.is_match(&note)
                    });
                    if all_match {
                        matched.push(card);
                    }
                }
                let total_count = matched.len() as i64;
                let start = (offset as usize).min(matched.len());
                let end = (start + capped_limit as usize).min(matched.len());
                let mut window = matched[start..end].to_vec();
                attach_top_colors(&vault.reader, &mut window)?;
                return Ok(json!({
                    "total_count": total_count,
                    "query_seq": query_seq,
                    "offset": offset,
                    "limit": capped_limit,
                    "window": window,
                }));
            }

            let count_sql =
                format!("{cte_sql}SELECT COUNT(*) FROM entries e {join_sql} WHERE {where_sql}");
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
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)), e.size_bytes, e.link_status, e.duration_ms,
                        e.created_at, e.modified_at,
                        (SELECT ef.folder_id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id
                         WHERE ef.entry_id = e.id AND f.deletion_date IS NULL
                         ORDER BY f.sort_order, f.name LIMIT 1)
                 FROM entries e {join_sql}
                 WHERE {where_sql}
                 {order_sql}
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
                        created_at: r.get(10)?,
                        modified_at: r.get(11)?,
                        primary_folder_id: r.get(12)?,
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
            let total_trashed_folders: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM folders WHERE deletion_date IS NOT NULL",
                [],
                |r| r.get(0),
            )?;
            let total_salvage: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM salvage_palettes",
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

            let mut color_stmt = vault.reader.prepare(
                "SELECT ep.hex
                 FROM entry_palettes ep
                 JOIN entries e ON e.id = ep.entry_id AND e.deletion_date IS NULL
                 GROUP BY ep.hex
                 ORDER BY COUNT(*) DESC
                 LIMIT 16",
            )?;
            let common_colors: Vec<String> = color_stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;

            Ok(json!({
                "total_active": total_active,
                "total_trashed": total_trashed,
                "total_trashed_folders": total_trashed_folders,
                "total_salvage": total_salvage,
                "uncategorized_count": uncategorized_count,
                "untagged_count": untagged_count,
                "file_types": file_types,
                "tags": tags,
                "common_colors": common_colors,
            }))
        }
    }
}
