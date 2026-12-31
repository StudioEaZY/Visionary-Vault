use regex::RegexBuilder;
use rusqlite::types::Value as SqlValue;
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, VaultDb};
use crate::handlers::entries::{attach_duplicate_counts, attach_top_colors};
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
                            let clean_k = fk.trim().trim_matches('"').to_string();
                            let clean_v = fv.trim().trim_matches('"').to_string();
                            if !clean_k.is_empty() && !clean_v.is_empty() {
                                parsed.field_filters.push((clean_k, clean_v));
                                continue;
                            }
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
                has_relations,
                special_view,
                sort_field,
                sort_order,
                sort_seed,
                offset,
                limit,
                query_seq,
                group_by,
                search_mode,
                skip_semantic,
                custom_fields,
            } = *params;
            let capped_limit = limit.clamp(1, 500) as i64;
            let req_mode = search_mode
                .as_deref()
                .unwrap_or("auto")
                .trim()
                .to_ascii_lowercase();
            let tuning = load_brain_tuning(&vault.reader);
            let parsed = match text.as_deref() {
                Some(t) if !t.trim().is_empty() => parse_hybrid_query(t)?,
                _ => ParsedHybridQuery::default(),
            };

            let mut ctes: Vec<String> = Vec::new();
            let mut joins: Vec<String> = Vec::new();
            let mut wheres: Vec<String> = vec![
                "e.deletion_date IS NULL".to_string(),
                "COALESCE(e.link_status, 'ok') != 'missing'".to_string(),
            ];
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

            if let Some(ref cf_list) = custom_fields {
                for cf in cf_list {
                    let key = cf.key.trim();
                    let val = cf.value.trim();
                    if key.is_empty() {
                        continue;
                    }
                    let op = cf
                        .op
                        .as_deref()
                        .unwrap_or("contains")
                        .trim()
                        .to_ascii_lowercase();
                    if op == "exists" {
                        let k_idx = bind_params.len() + 1;
                        bind_params.push(SqlValue::Text(key.to_string()));
                        wheres.push(format!(
                            "EXISTS (
                                SELECT 1 FROM entry_fields ef
                                JOIN field_defs fd ON fd.id = ef.field_def_id
                                WHERE ef.entry_id = e.id
                                  AND (LOWER(fd.key) = LOWER(?{k_idx}) OR LOWER(fd.label) = LOWER(?{k_idx}))
                                  AND TRIM(ef.value_json) NOT IN ('', '\"\"', 'null')
                            )"
                        ));
                        continue;
                    }
                    if val.is_empty() {
                        continue;
                    }
                    if matches!(op.as_str(), "gt" | "gte" | "lt" | "lte") {
                        if let Ok(num) = val.parse::<f64>() {
                            let cmp = match op.as_str() {
                                "gt" => ">",
                                "gte" => ">=",
                                "lt" => "<",
                                _ => "<=",
                            };
                            let k_idx = bind_params.len() + 1;
                            let v_idx = bind_params.len() + 2;
                            bind_params.push(SqlValue::Text(key.to_string()));
                            bind_params.push(SqlValue::Real(num));
                            wheres.push(format!(
                                "EXISTS (
                                    SELECT 1 FROM entry_fields ef
                                    JOIN field_defs fd ON fd.id = ef.field_def_id
                                    WHERE ef.entry_id = e.id
                                      AND (LOWER(fd.key) = LOWER(?{k_idx}) OR LOWER(fd.label) = LOWER(?{k_idx}))
                                      AND CAST(REPLACE(ef.value_json, '\"', '') AS REAL) {cmp} ?{v_idx}
                                )"
                            ));
                            continue;
                        }
                    }
                    let k_idx = bind_params.len() + 1;
                    let v_idx = bind_params.len() + 2;
                    bind_params.push(SqlValue::Text(key.to_string()));
                    if op == "eq" {
                        let json_like = format!("\"{val}\"");
                        bind_params.push(SqlValue::Text(json_like));
                        let raw_idx = bind_params.len() + 1;
                        bind_params.push(SqlValue::Text(val.to_string()));
                        wheres.push(format!(
                            "EXISTS (
                                SELECT 1 FROM entry_fields ef
                                JOIN field_defs fd ON fd.id = ef.field_def_id
                                WHERE ef.entry_id = e.id
                                  AND (LOWER(fd.key) = LOWER(?{k_idx}) OR LOWER(fd.label) = LOWER(?{k_idx}))
                                  AND (LOWER(ef.value_json) = LOWER(?{v_idx}) OR LOWER(ef.value_json) = LOWER(?{raw_idx}))
                            )"
                        ));
                    } else {
                        bind_params.push(SqlValue::Text(format!("%{val}%")));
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
                }
            }

            // Perceptual OKLab color tolerance filter
            if let Some(ref hex) = color_hex {
                let (_, _, _, tl, ta, tb) = hex_to_rgb_oklab(hex)?;
                let raw_tol = color_tolerance.unwrap_or(0.18);
                let max_dist = normalize_color_tolerance(raw_tol);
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
                    "yes" => wheres.push(
                        "(EXISTS (SELECT 1 FROM entry_comments ec WHERE ec.entry_id = e.id) OR EXISTS (SELECT 1 FROM entry_annotations ea WHERE ea.entry_id = e.id))".into(),
                    ),
                    "no" => wheres.push(
                        "(NOT EXISTS (SELECT 1 FROM entry_comments ec WHERE ec.entry_id = e.id) AND NOT EXISTS (SELECT 1 FROM entry_annotations ea WHERE ea.entry_id = e.id))".into(),
                    ),
                    _ => {}
                }
            }
            if let Some(ref hr) = has_relations {
                match hr.to_ascii_lowercase().as_str() {
                    "yes" => wheres.push(
                        "(EXISTS (SELECT 1 FROM relations r WHERE r.subject_kind = 'entry' AND r.subject_id = CAST(e.id AS TEXT)) OR EXISTS (SELECT 1 FROM relations r WHERE r.object_kind = 'entry' AND r.object_id = CAST(e.id AS TEXT)))".into(),
                    ),
                    "no" => wheres.push(
                        "(NOT EXISTS (SELECT 1 FROM relations r WHERE r.subject_kind = 'entry' AND r.subject_id = CAST(e.id AS TEXT)) AND NOT EXISTS (SELECT 1 FROM relations r WHERE r.object_kind = 'entry' AND r.object_id = CAST(e.id AS TEXT)))".into(),
                    ),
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
            let group_expr: Option<(&str, &str)> = match group_by.as_deref() {
                Some("fileType") => Some(("UPPER(e.ext)", "UPPER(e.ext)")),
                Some("folder") => Some((
                    "COALESCE((SELECT ef.folder_id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = e.id AND f.deletion_date IS NULL ORDER BY f.sort_order, f.name LIMIT 1), '__uncategorized__')",
                    "COALESCE((SELECT f.name FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = e.id AND f.deletion_date IS NULL ORDER BY f.sort_order, f.name LIMIT 1), 'Uncategorized')",
                )),
                Some("dateModified") => Some(("SUBSTR(e.modified_at, 1, 7)", "SUBSTR(e.modified_at, 1, 7)")),
                Some("dateCreated") => Some(("SUBSTR(e.created_at, 1, 7)", "SUBSTR(e.created_at, 1, 7)")),
                Some("size") => Some((
                    "CASE WHEN e.size_bytes < 102400 THEN '0_tiny' WHEN e.size_bytes < 1048576 THEN '1_small' WHEN e.size_bytes < 26214400 THEN '2_medium' ELSE '3_large' END",
                    "CASE WHEN e.size_bytes < 102400 THEN 'Tiny (< 100 KB)' WHEN e.size_bytes < 1048576 THEN 'Small (100 KB - 1 MB)' WHEN e.size_bytes < 26214400 THEN 'Medium (1 - 25 MB)' ELSE 'Large (> 25 MB)' END",
                )),
                Some("name") => Some((
                    "CASE WHEN UPPER(SUBSTR(e.title, 1, 1)) BETWEEN 'A' AND 'Z' THEN UPPER(SUBSTR(e.title, 1, 1)) WHEN SUBSTR(e.title, 1, 1) BETWEEN '0' AND '9' THEN '0-9' ELSE '#' END",
                    "CASE WHEN UPPER(SUBSTR(e.title, 1, 1)) BETWEEN 'A' AND 'Z' THEN UPPER(SUBSTR(e.title, 1, 1)) WHEN SUBSTR(e.title, 1, 1) BETWEEN '0' AND '9' THEN '0-9' ELSE '#' END",
                )),
                _ => None,
            };

            let order_sql = if let Some((g_key_sql, _)) = group_expr {
                let g_dir = if matches!(group_by.as_deref(), Some("dateModified") | Some("dateCreated")) {
                    "DESC"
                } else {
                    "ASC"
                };
                format!("ORDER BY ({g_key_sql}) {g_dir}, {order_col} {order_dir}, e.id {order_dir}")
            } else if parsed.fts_expr.is_some()
                && matches!(sort_field.as_deref(), None | Some("") | Some("relevance"))
            {
                "ORDER BY bm25(entries_fts) ASC, e.modified_at DESC, e.id DESC".to_string()
            } else if sort_field.as_deref() == Some("random") {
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
                            duplicate_count: 0,
                            matched_timestamp_ms: None,
                            match_confidence: None,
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
                attach_duplicate_counts(&vault.reader, &mut window)?;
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

            // Auto/Fuzzy/Semantic routing: check whether active local RaBitQ embeddings exist.
            let semantic_available: bool = vault
                .reader
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM entry_embeddings emb JOIN entries e ON e.id = emb.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing' LIMIT 1)",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                != 0;
            let raw_text = text.as_deref().unwrap_or("").trim();
            let route = vvault_brain::route_query(
                &tuning,
                &vvault_brain::QuerySignals {
                    text: raw_text,
                    has_image: false,
                    has_structured_syntax: raw_text.contains(':'),
                    exact_hit_count: total_count as usize,
                    semantic_available,
                    requested_mode: &req_mode,
                },
            );

            // Compute allowed entry set for non-text filters so fuzzy and semantic lanes respect active filters.
            let has_non_text_filters = special_view.is_some()
                || !target_folder_ids.is_empty()
                || !all_inc_tags.is_empty()
                || !parsed.exclude_tags.is_empty()
                || !all_exts.is_empty()
                || !parsed.path_globs.is_empty()
                || !parsed.field_filters.is_empty()
                || custom_fields.as_ref().is_some_and(|v| !v.is_empty())
                || color_hex.is_some()
                || shape.is_some()
                || min_width.is_some()
                || max_width.is_some()
                || min_height.is_some()
                || max_height.is_some()
                || min_size_bytes.is_some()
                || max_size_bytes.is_some()
                || has_note.is_some()
                || has_links.is_some()
                || has_comments.is_some();

            let load_allowed_ids = || -> Option<std::collections::HashSet<i64>> {
                if !has_non_text_filters {
                    return None;
                }
                let base_joins = joins
                    .iter()
                    .filter(|j| !j.contains("entries_fts"))
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ");
                let base_wheres = wheres
                    .iter()
                    .filter(|w| !w.contains("entries_fts"))
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" AND ");
                // Rebuild bind params without FTS bindings by stripping leading MATCH params.
                let fts_bind_count = usize::from(parsed.fts_expr.is_some()) + parsed.excluded_fts_terms.len();
                let mut f_params: Vec<SqlValue> = Vec::new();
                let mut adjusted_wheres = base_wheres.clone();
                if fts_bind_count > 0 && bind_params.len() >= fts_bind_count {
                    f_params.extend_from_slice(&bind_params[fts_bind_count..]);
                    // Shift placeholder indices ?N -> ?(N - fts_bind_count)
                    let mut shifted = String::with_capacity(adjusted_wheres.len());
                    let bytes = adjusted_wheres.as_bytes();
                    let mut i = 0;
                    while i < bytes.len() {
                        if bytes[i] == b'?' {
                            let start = i + 1;
                            let mut end = start;
                            while end < bytes.len() && bytes[end].is_ascii_digit() {
                                end += 1;
                            }
                            if end > start {
                                if let Ok(n) = adjusted_wheres[start..end].parse::<usize>() {
                                    if n > fts_bind_count {
                                        shifted.push('?');
                                        shifted.push_str(&(n - fts_bind_count).to_string());
                                        i = end;
                                        continue;
                                    }
                                }
                            }
                        }
                        shifted.push(bytes[i] as char);
                        i += 1;
                    }
                    adjusted_wheres = shifted;
                } else {
                    f_params.clone_from(&bind_params);
                }
                let f_sql = format!("{cte_sql}SELECT e.id FROM entries e {base_joins} WHERE {adjusted_wheres}");
                let mut stmt = vault.reader.prepare(&f_sql).ok()?;
                let set: std::collections::HashSet<i64> = stmt
                    .query_map(rusqlite::params_from_iter(f_params.iter()), |r| r.get::<_, i64>(0))
                    .ok()?
                    .flatten()
                    .collect();
                Some(set)
            };

            // Live RaBitQ hybrid fusion when semantic mode/routing is active and local text worker is installed.
            if !skip_semantic.unwrap_or(false)
                && semantic_available
                && !raw_text.is_empty()
                && route.w_semantic > 0.0
                && matches!(req_mode.as_str(), "semantic" | "hybrid" | "auto")
                && group_expr.is_none()
            {
                if let Some(q_vec) = crate::handlers::semantic::embed_text_via_worker(raw_text) {
                    let allowed_ids = load_allowed_ids();
                    let model_id = crate::handlers::semantic::DEFAULT_SIGLIP_MODEL_ID;
                    let raw_sem_limit = if allowed_ids.is_some() { 260 } else { (capped_limit as usize + offset as usize).max(60) };
                    let mut semantic_ids = run_rabitq_search(
                        &vault.reader,
                        &q_vec,
                        model_id,
                        None,
                        &tuning,
                        raw_sem_limit,
                    )?;
                    let video_frame_hits = run_video_frame_rabitq_search(
                        &vault.reader,
                        &q_vec,
                        model_id,
                        &tuning,
                        raw_sem_limit,
                    )
                    .unwrap_or_default();
                    let mut matched_ts_by_entry: std::collections::HashMap<i64, i64> =
                        std::collections::HashMap::new();
                    for (eid, _score, ts_ms) in video_frame_hits {
                        matched_ts_by_entry.entry(eid).or_insert(ts_ms);
                        if !semantic_ids.contains(&eid) {
                            semantic_ids.push(eid);
                        }
                    }
                    if let Some(ref allowed) = allowed_ids {
                        semantic_ids.retain(|id| allowed.contains(id));
                    }
                    if !semantic_ids.is_empty() {
                        let exact_ids: Vec<i64> = if total_count > 0 {
                            let esql = format!(
                                "{cte_sql}SELECT e.id FROM entries e {join_sql} WHERE {where_sql} {order_sql} LIMIT 200"
                            );
                            vault
                                .reader
                                .prepare(&esql)
                                .ok()
                                .and_then(|mut s| {
                                    s.query_map(rusqlite::params_from_iter(bind_params.iter()), |r| {
                                        r.get::<_, i64>(0)
                                    })
                                    .ok()
                                    .map(|rows| rows.flatten().collect())
                                })
                                .unwrap_or_default()
                        } else {
                            vec![]
                        };
                        let mut fuzzy_ids = if route.w_fuzzy > 0.0 {
                            run_fuzzy_and_trigram_search(
                                &vault.reader,
                                &vault.vault_dir,
                                raw_text,
                                &tuning,
                                if allowed_ids.is_some() { 260 } else { 120 },
                            )
                            .unwrap_or_default()
                        } else {
                            vec![]
                        };
                        if let Some(ref allowed) = allowed_ids {
                            fuzzy_ids.retain(|id| allowed.contains(id));
                        }
                        let mut fused = vvault_brain::fuse_rrf(
                            &[
                                (route.w_exact, exact_ids),
                                (route.w_fuzzy, fuzzy_ids),
                                (route.w_semantic, semantic_ids),
                            ],
                            tuning.rrf_k,
                        );
                        let seed_ids: Vec<i64> = fused.iter().take(12).map(|x| x.0).collect();
                        let neighbors = load_entry_relation_neighbors(&vault.reader, &seed_ids);
                        vvault_brain::apply_graph_boost(
                            &mut fused,
                            &neighbors,
                            route.w_graph_boost,
                            tuning.rrf_k,
                        );
                        // Confidence drop-off cutoff: prune tail noise below 32% of top fused score
                        // when we already have enough strong matches.
                        if fused.len() > 24 {
                            let top_score = fused[0].1;
                            let floor = top_score * 0.32;
                            let keep = fused.iter().take_while(|x| x.1 >= floor).count().max(24);
                            fused.truncate(keep);
                        }
                        let h_total = fused.len() as i64;
                        let mut combined_ids: Vec<i64> = fused.iter().map(|x| x.0).collect();
                        let mut extra_set: std::collections::HashSet<i64> =
                            std::collections::HashSet::new();
                        let mut low_conf_count = 0usize;
                        let mut expanded_concepts: Vec<String> = Vec::new();
                        if req_mode != "exact" && h_total < CONCEPTUAL_FALLBACK_THRESHOLD as i64 {
                            let existing_ids: std::collections::HashSet<i64> =
                                combined_ids.iter().copied().collect();
                            let (extra_ids, terms) = run_conceptual_fallback(
                                &vault.reader,
                                raw_text,
                                &existing_ids,
                                allowed_ids.as_ref(),
                                24,
                            );
                            if !extra_ids.is_empty() {
                                low_conf_count = extra_ids.len();
                                expanded_concepts = terms;
                                extra_set.extend(extra_ids.iter().copied());
                                combined_ids.extend(extra_ids);
                            }
                        }
                        let start = (offset as usize).min(combined_ids.len());
                        let end = (start + capped_limit as usize).min(combined_ids.len());
                        let mut h_cards =
                            fetch_cards_ordered(&vault.reader, &combined_ids[start..end])?;
                        for card in &mut h_cards {
                            if let Some(&ts_ms) = matched_ts_by_entry.get(&card.id) {
                                card.matched_timestamp_ms = Some(ts_ms);
                            }
                            if extra_set.contains(&card.id) {
                                card.match_confidence = Some("low".to_string());
                            }
                        }
                        attach_top_colors(&vault.reader, &mut h_cards)?;
                        attach_duplicate_counts(&vault.reader, &mut h_cards)?;
                        return Ok(json!({
                            "total_count": combined_ids.len() as i64,
                            "query_seq": query_seq,
                            "offset": offset,
                            "limit": capped_limit,
                            "window": h_cards,
                            "route_profile": route.profile,
                            "semantic_fused": true,
                            "low_confidence_count": low_conf_count,
                            "expanded_concepts": expanded_concepts,
                        }));
                    }
                }
            }

            // Always blend Exact (FTS5) + Fuzzy (Levenshtein/trigram/synonym/phoneme/color/notes/knowledge)
            // in Auto / Hybrid mode when exact hits fit within the blend window (< 200),
            // so small exact result sets are enriched with fuzzy/synonym/color matches without
            // truncating large paginated exact queries (e.g. 1,000 hits in a 10k vault).
            let should_auto_blend = !raw_text.is_empty()
                && parsed.fts_expr.is_some()
                && matches!(req_mode.as_str(), "auto" | "hybrid")
                && group_expr.is_none()
                && total_count < 200;
            if should_auto_blend {
                let allowed_ids = load_allowed_ids();
                let exact_ids: Vec<i64> = if total_count > 0 {
                    let esql = format!(
                        "{cte_sql}SELECT e.id FROM entries e {join_sql} WHERE {where_sql} {order_sql} LIMIT 200"
                    );
                    vault
                        .reader
                        .prepare(&esql)
                        .ok()
                        .and_then(|mut s| {
                            s.query_map(rusqlite::params_from_iter(bind_params.iter()), |r| {
                                r.get::<_, i64>(0)
                            })
                            .ok()
                            .map(|rows| rows.flatten().collect())
                        })
                        .unwrap_or_default()
                } else {
                    vec![]
                };
                let mut fuzzy_ids = run_fuzzy_and_trigram_search(
                    &vault.reader,
                    &vault.vault_dir,
                    raw_text,
                    &tuning,
                    if allowed_ids.is_some() { 260 } else { 140 },
                )
                .unwrap_or_default();
                if let Some(ref allowed) = allowed_ids {
                    fuzzy_ids.retain(|id| allowed.contains(id));
                }
                if !exact_ids.is_empty() || !fuzzy_ids.is_empty() {
                    let w_ex = route.w_exact.max(0.6);
                    let w_fz = route.w_fuzzy.max(0.45);
                    let mut fused = vvault_brain::fuse_rrf(
                        &[(w_ex, exact_ids), (w_fz, fuzzy_ids)],
                        tuning.rrf_k,
                    );
                    let seed_ids: Vec<i64> = fused.iter().take(12).map(|x| x.0).collect();
                    let neighbors = load_entry_relation_neighbors(&vault.reader, &seed_ids);
                    vvault_brain::apply_graph_boost(
                        &mut fused,
                        &neighbors,
                        route.w_graph_boost,
                        tuning.rrf_k,
                    );
                    if fused.len() > 20 {
                        let top_score = fused[0].1;
                        let floor = top_score * 0.32;
                        let keep = fused.iter().take_while(|x| x.1 >= floor).count().max(20);
                        fused.truncate(keep);
                    }
                    let b_total = fused.len() as i64;
                    let mut combined_ids: Vec<i64> = fused.iter().map(|x| x.0).collect();
                    let mut extra_set: std::collections::HashSet<i64> =
                        std::collections::HashSet::new();
                    let mut low_conf_count = 0usize;
                    let mut expanded_concepts: Vec<String> = Vec::new();
                    if req_mode != "exact" && b_total < CONCEPTUAL_FALLBACK_THRESHOLD as i64 {
                        let existing_ids: std::collections::HashSet<i64> =
                            combined_ids.iter().copied().collect();
                        let (extra_ids, terms) = run_conceptual_fallback(
                            &vault.reader,
                            raw_text,
                            &existing_ids,
                            allowed_ids.as_ref(),
                            24,
                        );
                        if !extra_ids.is_empty() {
                            low_conf_count = extra_ids.len();
                            expanded_concepts = terms;
                            extra_set.extend(extra_ids.iter().copied());
                            combined_ids.extend(extra_ids);
                        }
                    }
                    let start = (offset as usize).min(combined_ids.len());
                    let end = (start + capped_limit as usize).min(combined_ids.len());
                    let mut b_cards =
                        fetch_cards_ordered(&vault.reader, &combined_ids[start..end])?;
                    for card in &mut b_cards {
                        if extra_set.contains(&card.id) {
                            card.match_confidence = Some("low".to_string());
                        }
                    }
                    attach_top_colors(&vault.reader, &mut b_cards)?;
                    attach_duplicate_counts(&vault.reader, &mut b_cards)?;
                    return Ok(json!({
                        "total_count": combined_ids.len() as i64,
                        "query_seq": query_seq,
                        "offset": offset,
                        "limit": capped_limit,
                        "window": b_cards,
                        "route_profile": route.profile,
                        "auto_blended": true,
                        "low_confidence_count": low_conf_count,
                        "expanded_concepts": expanded_concepts,
                    }));
                }
            }

            let should_fuzzy_rescue = !raw_text.is_empty()
                && parsed.fts_expr.is_some()
                && (req_mode == "fuzzy"
                    || (req_mode != "exact" && total_count == 0 && route.w_fuzzy > 0.0));
            if should_fuzzy_rescue {
                let allowed_ids = load_allowed_ids();
                let mut fuzzy_ids = run_fuzzy_and_trigram_search(
                    &vault.reader,
                    &vault.vault_dir,
                    raw_text,
                    &tuning,
                    if allowed_ids.is_some() { 300 } else { capped_limit as usize + offset as usize },
                )?;
                if let Some(ref allowed) = allowed_ids {
                    fuzzy_ids.retain(|id| allowed.contains(id));
                }
                if !fuzzy_ids.is_empty() {
                    let f_total = fuzzy_ids.len() as i64;
                    let mut combined_ids = fuzzy_ids;
                    let mut extra_set: std::collections::HashSet<i64> =
                        std::collections::HashSet::new();
                    let mut low_conf_count = 0usize;
                    let mut expanded_concepts: Vec<String> = Vec::new();
                    if f_total < CONCEPTUAL_FALLBACK_THRESHOLD as i64 {
                        let existing_ids: std::collections::HashSet<i64> =
                            combined_ids.iter().copied().collect();
                        let (extra_ids, terms) = run_conceptual_fallback(
                            &vault.reader,
                            raw_text,
                            &existing_ids,
                            allowed_ids.as_ref(),
                            24,
                        );
                        if !extra_ids.is_empty() {
                            low_conf_count = extra_ids.len();
                            expanded_concepts = terms;
                            extra_set.extend(extra_ids.iter().copied());
                            combined_ids.extend(extra_ids);
                        }
                    }
                    let start = (offset as usize).min(combined_ids.len());
                    let end = (start + capped_limit as usize).min(combined_ids.len());
                    let mut f_cards =
                        fetch_cards_ordered(&vault.reader, &combined_ids[start..end])?;
                    for card in &mut f_cards {
                        if extra_set.contains(&card.id) {
                            card.match_confidence = Some("low".to_string());
                        }
                    }
                    attach_top_colors(&vault.reader, &mut f_cards)?;
                    attach_duplicate_counts(&vault.reader, &mut f_cards)?;
                    return Ok(json!({
                        "total_count": combined_ids.len() as i64,
                        "query_seq": query_seq,
                        "offset": offset,
                        "limit": capped_limit,
                        "window": f_cards,
                        "route_profile": route.profile,
                        "fuzzy_rescued": true,
                        "low_confidence_count": low_conf_count,
                        "expanded_concepts": expanded_concepts,
                    }));
                }
            }

            // Zero-hit last-resort conceptual fallback (e.g. searching "angel" when assets are tagged "humanoid"/"wings").
            if total_count == 0
                && !raw_text.is_empty()
                && req_mode != "exact"
                && group_expr.is_none()
            {
                let allowed_ids = load_allowed_ids();
                let (extra_ids, terms) = run_conceptual_fallback(
                    &vault.reader,
                    raw_text,
                    &std::collections::HashSet::new(),
                    allowed_ids.as_ref(),
                    24,
                );
                if !extra_ids.is_empty() {
                    let e_total = extra_ids.len() as i64;
                    let start = (offset as usize).min(extra_ids.len());
                    let end = (start + capped_limit as usize).min(extra_ids.len());
                    let mut e_cards = fetch_cards_ordered(&vault.reader, &extra_ids[start..end])?;
                    for card in &mut e_cards {
                        card.match_confidence = Some("low".to_string());
                    }
                    attach_top_colors(&vault.reader, &mut e_cards)?;
                    attach_duplicate_counts(&vault.reader, &mut e_cards)?;
                    return Ok(json!({
                        "total_count": e_total,
                        "query_seq": query_seq,
                        "offset": offset,
                        "limit": capped_limit,
                        "window": e_cards,
                        "route_profile": route.profile,
                        "fuzzy_rescued": true,
                        "low_confidence_count": extra_ids.len(),
                        "expanded_concepts": terms,
                    }));
                }
            }

            let mut group_headers: Vec<Value> = Vec::new();
            if let Some((g_key_sql, g_label_sql)) = group_expr {
                let g_dir = if matches!(group_by.as_deref(), Some("dateModified") | Some("dateCreated")) {
                    "DESC"
                } else {
                    "ASC"
                };
                let grp_sql = format!(
                    "{cte_sql}SELECT {g_key_sql} AS gkey, {g_label_sql} AS glabel, COUNT(*) AS gcnt
                     FROM entries e {join_sql}
                     WHERE {where_sql}
                     GROUP BY gkey
                     ORDER BY gkey {g_dir}"
                );
                let mut gstmt = vault.reader.prepare(&grp_sql)?;
                let mut cursor = 0i64;
                for row in gstmt.query_map(rusqlite::params_from_iter(bind_params.iter()), |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                })? {
                    let (key, label, count) = row?;
                    group_headers.push(json!({
                        "key": key,
                        "label": label,
                        "count": count,
                        "start_index": cursor,
                    }));
                    cursor += count;
                }
            }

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
                        duplicate_count: 0,
                        matched_timestamp_ms: None,
                        match_confidence: None,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;

            attach_top_colors(&vault.reader, &mut cards)?;
            attach_duplicate_counts(&vault.reader, &mut cards)?;

            Ok(json!({
                "total_count": total_count,
                "query_seq": query_seq,
                "offset": offset,
                "limit": capped_limit,
                "window": cards,
                "group_headers": group_headers,
                "route_profile": route.profile,
            }))
        }
        SearchQuery::ReverseImage {
            entry_id,
            image_path,
            image_base64,
            mode,
            limit,
        } => {
            let max_results = limit.unwrap_or(60).clamp(1, 200) as usize;
            let search_mode = mode.unwrap_or_else(|| "all".into()).to_ascii_lowercase();
            let tuning = load_brain_tuning(&vault.reader);

            let query_img = if let Some(eid) = entry_id {
                let tkey: String = vault
                    .reader
                    .query_row(
                        "SELECT COALESCE(quick_hash_blake3, CAST(id AS TEXT)) FROM entries WHERE id = ?1",
                        rusqlite::params![eid],
                        |r| r.get(0),
                    )
                    .map_err(|_| CoreError::NotFound(format!("entry {eid} not found")))?;
                if let Some(thumb) = crate::storage::resolve_existing_thumb(&vault.vault_dir, &tkey)
                {
                    crate::media::open_image_sniffed(&thumb).map_err(|e| CoreError::Validation(e.to_string()))?
                } else if let Some((src, _)) = crate::dispatcher::resolve_asset_file_for_db(vault, eid)? {
                    crate::media::open_image_sniffed(&src).map_err(|e| CoreError::Validation(e.to_string()))?
                } else {
                    return Err(CoreError::NotFound("no readable image found for entry".into()));
                }
            } else if let Some(ref p) = image_path {
                crate::media::open_image_sniffed(std::path::Path::new(p)).map_err(|e| CoreError::Validation(e.to_string()))?
            } else if let Some(ref b64) = image_base64 {
                let raw = b64.split_once(',').map(|(_, d)| d).unwrap_or(b64);
                let bytes = decode_base64_simple(raw)
                    .ok_or_else(|| CoreError::Validation("invalid base64 image data".into()))?;
                image::load_from_memory(&bytes)
                    .map_err(|e| CoreError::Validation(e.to_string()))?
            } else {
                return Err(CoreError::Validation(
                    "reverse_image requires entry_id, image_path, or image_base64".into(),
                ));
            };

            let (q_dihedral, _) = vvault_brain::compute_pdq_dihedral(&query_img);
            let q_fp = vvault_brain::compute_visual_fingerprint(&query_img);

            let mut pdq_hits: Vec<(i64, u32)> = Vec::new();
            let mut tile_hits: Vec<(i64, u32)> = Vec::new();
            let mut stmt = vault.reader.prepare(
                "SELECT vh.entry_id, vh.pdq_hash, vh.tile_dhashes
                 FROM entry_visual_hashes vh
                 JOIN entries e ON e.id = vh.entry_id
                 WHERE e.deletion_date IS NULL
                   AND COALESCE(e.link_status, 'ok') != 'missing'",
            )?;
            for row in stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, Vec<u8>>(1)?,
                    r.get::<_, Vec<u8>>(2)?,
                ))
            })? {
                let (eid, pdq_bytes, tile_bytes) = row?;
                if entry_id == Some(eid) {
                    continue;
                }
                if let Some(stored_pdq) = vvault_brain::PdqHash::from_slice(&pdq_bytes) {
                    let dist = vvault_brain::min_dihedral_hamming(&q_dihedral, &stored_pdq);
                    if dist <= tuning.pdq_max_hamming {
                        pdq_hits.push((eid, dist));
                    }
                }
                if let Some(stored_tiles) = vvault_brain::VisualFingerprint::tiles_from_bytes(&tile_bytes) {
                    let dist = vvault_brain::best_tile_hamming(&q_fp.tile_dhashes, &stored_tiles);
                    if dist <= tuning.tile_dhash_max_hamming {
                        tile_hits.push((eid, dist));
                    }
                }
            }
            pdq_hits.sort_by_key(|x| x.1);
            tile_hits.sort_by_key(|x| x.1);

            let pdq_ids: Vec<i64> = pdq_hits.iter().map(|x| x.0).collect();
            let tile_ids: Vec<i64> = tile_hits.iter().map(|x| x.0).collect();

            // Fuse RaBitQ semantic neighbors for both stored entries and cropped image regions.
            let semantic_ids: Vec<i64> = if search_mode == "all" {
                if let Some(eid) = entry_id {
                    let stored: Option<(String, Vec<u8>, f64)> = vault
                        .reader
                        .query_row(
                            "SELECT model_id, vec_int8, vec_scale FROM entry_embeddings WHERE entry_id = ?1",
                            rusqlite::params![eid],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .ok();
                    if let Some((model_id, raw_int8, scale)) = stored {
                        let q_vec: Vec<f32> = raw_int8
                            .into_iter()
                            .map(|b| (b as i8 as f32) * (scale as f32))
                            .collect();
                        run_rabitq_search(
                            &vault.reader,
                            &q_vec,
                            &model_id,
                            Some(eid),
                            &tuning,
                            max_results,
                        )
                        .unwrap_or_default()
                    } else {
                        vec![]
                    }
                } else {
                    let tmp_crop = std::env::temp_dir().join(format!(
                        "vvault_crop_search_{}_{}.png",
                        std::process::id(),
                        chrono::Utc::now().timestamp_millis()
                    ));
                    let embedded = if query_img.save_with_format(&tmp_crop, image::ImageFormat::Png).is_ok() {
                        crate::handlers::semantic::embed_image_path_ephemeral(&tmp_crop)
                    } else {
                        None
                    };
                    let _ = std::fs::remove_file(&tmp_crop);
                    if let Some((model_id, q_vec)) = embedded {
                        run_rabitq_search(
                            &vault.reader,
                            &q_vec,
                            &model_id,
                            None,
                            &tuning,
                            max_results,
                        )
                        .unwrap_or_default()
                    } else {
                        vec![]
                    }
                }
            } else {
                vec![]
            };
            let semantic_match_count = semantic_ids.len();

            let mut fused = match search_mode.as_str() {
                "duplicates" => vvault_brain::fuse_rrf(&[(tuning.w_pdq, pdq_ids)], tuning.rrf_k),
                "cropped" => vvault_brain::fuse_rrf(&[(tuning.w_tile_dhash, tile_ids)], tuning.rrf_k),
                _ => vvault_brain::fuse_rrf(
                    &[
                        (tuning.w_pdq, pdq_ids),
                        (tuning.w_tile_dhash, tile_ids),
                        (tuning.w_semantic, semantic_ids),
                    ],
                    tuning.rrf_k,
                ),
            };
            let seed_ids: Vec<i64> = fused.iter().take(12).map(|x| x.0).collect();
            let neighbors = load_entry_relation_neighbors(&vault.reader, &seed_ids);
            vvault_brain::apply_graph_boost(
                &mut fused,
                &neighbors,
                tuning.w_graph_boost * 0.5,
                tuning.rrf_k,
            );
            let top_ids: Vec<i64> = fused.iter().take(max_results).map(|x| x.0).collect();
            let mut cards = fetch_cards_ordered(&vault.reader, &top_ids)?;
            attach_top_colors(&vault.reader, &mut cards)?;

            Ok(json!({
                "total_count": fused.len(),
                "mode": search_mode,
                "pdq_matches": pdq_hits.len(),
                "tile_matches": tile_hits.len(),
                "semantic_matches": semantic_match_count,
                "window": cards,
            }))
        }
        SearchQuery::Facets => {
            let total_active: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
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
                   AND COALESCE(e.link_status, 'ok') != 'missing'
                   AND NOT EXISTS (SELECT 1 FROM entry_folders ef WHERE ef.entry_id = e.id)",
                [],
                |r| r.get(0),
            )?;
            let untagged_count: i64 = vault.reader.query_row(
                "SELECT COUNT(*) FROM entries e
                 WHERE e.deletion_date IS NULL
                   AND COALESCE(e.link_status, 'ok') != 'missing'
                   AND NOT EXISTS (SELECT 1 FROM entry_tags et WHERE et.entry_id = e.id)",
                [],
                |r| r.get(0),
            )?;

            let mut ext_stmt = vault.reader.prepare(
                "SELECT UPPER(ext), COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing' GROUP BY UPPER(ext) ORDER BY COUNT(*) DESC",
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
                 LEFT JOIN entries e ON e.id = et.entry_id AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'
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
                "SELECT ep.hex, ep.l, ep.a, ep.b_ok, COUNT(*) AS cnt
                 FROM entry_palettes ep
                 JOIN entries e ON e.id = ep.entry_id AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'
                 GROUP BY LOWER(ep.hex)
                 ORDER BY cnt DESC
                 LIMIT 240",
            )?;
            let raw_colors: Vec<(String, f64, f64, f64, i64)> = color_stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, f64>(1)?,
                        r.get::<_, f64>(2)?,
                        r.get::<_, f64>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let common_colors = cluster_common_colors_oklab(&raw_colors, 16, 0.11);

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

fn load_brain_tuning(conn: &rusqlite::Connection) -> vvault_brain::BrainTuningConfig {
    #[cfg(feature = "nightly")]
    {
        return conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'brain_tuning_dev'",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .and_then(|raw| serde_json::from_str::<vvault_brain::BrainTuningConfig>(&raw).ok())
            .map(vvault_brain::BrainTuningConfig::sanitized)
            .unwrap_or_default();
    }
    #[cfg(not(feature = "nightly"))]
    {
        let _ = conn;
        vvault_brain::BrainTuningConfig::default()
    }
}

struct CachedFuzzyVocab {
    vault_key: String,
    max_edit_distance: usize,
    counts: (i64, i64, i64),
    built_at: std::time::Instant,
    vocab: vvault_brain::FuzzyVocab,
}

static FUZZY_VOCAB_CACHE: std::sync::OnceLock<std::sync::Mutex<Option<CachedFuzzyVocab>>> =
    std::sync::OnceLock::new();

fn build_or_get_fuzzy_vocab(
    conn: &rusqlite::Connection,
    vault_dir: &std::path::Path,
    max_edit_distance: usize,
) -> vvault_brain::FuzzyVocab {
    let vault_key = vault_dir.to_string_lossy().to_string();
    let e_cnt: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let t_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM tags", [], |r| r.get(0))
        .unwrap_or(0);
    let f_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM folders WHERE deletion_date IS NULL", [], |r| r.get(0))
        .unwrap_or(0);
    let counts = (e_cnt, t_cnt, f_cnt);

    let cache = FUZZY_VOCAB_CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(ref c) = *guard {
            if c.vault_key == vault_key
                && c.max_edit_distance == max_edit_distance
                && c.counts == counts
                && c.built_at.elapsed() < std::time::Duration::from_secs(60)
            {
                return c.vocab.clone();
            }
        }
    }

    let mut vocab = vvault_brain::FuzzyVocab::new(max_edit_distance);
    if let Ok(mut stmt) = conn.prepare(
        "SELECT e.title, e.filename, COALESCE(e.note, ''), COALESCE(e.ocr_text, ''), COALESCE(ak.summary, '')
         FROM entries e
         LEFT JOIN entry_ai_knowledge ak ON ak.entry_id = e.id
         WHERE e.deletion_date IS NULL
           AND COALESCE(e.link_status, 'ok') != 'missing'
         LIMIT 20000",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        }) {
            for (t, f, n, o, a) in rows.flatten() {
                vocab.insert_text(&t);
                vocab.insert_text(&f);
                if !n.is_empty() {
                    vocab.insert_text(&n);
                }
                if !o.is_empty() {
                    vocab.insert_text(&o);
                }
                if !a.is_empty() {
                    vocab.insert_text(&a);
                }
            }
        }
    }
    if let Ok(mut stmt) = conn.prepare("SELECT name FROM tags") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for n in rows.flatten() {
                vocab.insert_text(&n);
            }
        }
    }
    if let Ok(mut stmt) = conn.prepare("SELECT name FROM folders WHERE deletion_date IS NULL") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for n in rows.flatten() {
                vocab.insert_text(&n);
            }
        }
    }

    if let Ok(mut guard) = cache.lock() {
        *guard = Some(CachedFuzzyVocab {
            vault_key,
            max_edit_distance,
            counts,
            built_at: std::time::Instant::now(),
            vocab: vocab.clone(),
        });
    }
    vocab
}

pub fn cluster_common_colors_oklab(
    raw: &[(String, f64, f64, f64, i64)],
    max_colors: usize,
    min_dist: f64,
) -> Vec<String> {
    if raw.is_empty() || max_colors == 0 {
        return vec![];
    }
    let min_sq = min_dist * min_dist;
    struct Cluster {
        hex: String,
        l: f64,
        a: f64,
        b: f64,
        count: i64,
    }
    let mut clusters: Vec<Cluster> = Vec::new();
    for (hex, l, a, b, cnt) in raw {
        if let Some(c) = clusters.iter_mut().find(|c| {
            let dl = c.l - l;
            let da = c.a - a;
            let db = c.b - b;
            dl * dl + da * da + db * db <= min_sq
        }) {
            c.count += *cnt;
        } else {
            clusters.push(Cluster {
                hex: hex.clone(),
                l: *l,
                a: *a,
                b: *b,
                count: *cnt,
            });
        }
    }
    // Sort by frequency first, take top pool, then pick most contrasty/diverse start.
    clusters.sort_by_key(|x| std::cmp::Reverse(x.count));
    clusters.truncate(max_colors * 2);
    if clusters.is_empty() {
        return vec![];
    }
    // Start with the highest-chroma frequent color so neutrals do not dominate slot 1.
    let mut remaining = clusters;
    let first_idx = remaining
        .iter()
        .enumerate()
        .max_by(|(_, x), (_, y)| {
            let cx = (x.a * x.a + x.b * x.b).sqrt() * (x.count as f64).ln_1p();
            let cy = (y.a * y.a + y.b * y.b).sqrt() * (y.count as f64).ln_1p();
            cx.partial_cmp(&cy).unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|(i, _)| i)
        .unwrap_or(0);
    let mut picked: Vec<Cluster> = vec![remaining.remove(first_idx)];
    while picked.len() < max_colors && !remaining.is_empty() {
        // Greedy farthest-point weighted gently by log count for visual contrast across the bar.
        let next_idx = remaining
            .iter()
            .enumerate()
            .max_by(|(_, x), (_, y)| {
                let dx = picked
                    .iter()
                    .map(|p| (p.l - x.l).powi(2) + (p.a - x.a).powi(2) + (p.b - x.b).powi(2))
                    .fold(f64::MAX, f64::min)
                    .sqrt();
                let dy = picked
                    .iter()
                    .map(|p| (p.l - y.l).powi(2) + (p.a - y.a).powi(2) + (p.b - y.b).powi(2))
                    .fold(f64::MAX, f64::min)
                    .sqrt();
                let sx = dx * (1.0 + 0.12 * (x.count as f64).ln_1p());
                let sy = dy * (1.0 + 0.12 * (y.count as f64).ln_1p());
                sx.partial_cmp(&sy).unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|(i, _)| i)
            .unwrap_or(0);
        picked.push(remaining.remove(next_idx));
    }
    picked.into_iter().map(|c| c.hex).collect()
}

fn run_fuzzy_and_trigram_search(
    conn: &rusqlite::Connection,
    vault_dir: &std::path::Path,
    raw_query: &str,
    tuning: &vvault_brain::BrainTuningConfig,
    limit: usize,
) -> Result<Vec<i64>, CoreError> {
    let vocab = build_or_get_fuzzy_vocab(conn, vault_dir, tuning.max_edit_distance);

    let mut expanded_terms: Vec<String> = Vec::new();
    let mut color_query_hexes: Vec<String> = Vec::new();
    for tok in raw_query
        .split(|c: char| !c.is_alphanumeric() && c != '#')
        .filter(|t| t.chars().count() >= tuning.trigram_min_len.min(3))
    {
        let lc = tok.to_ascii_lowercase();
        if let Some(hex) = named_color_to_hex(&lc) {
            color_query_hexes.push(hex.to_string());
        }
        if lc.starts_with('#') && (lc.len() == 4 || lc.len() == 7) {
            color_query_hexes.push(lc.clone());
        }
        for m in vocab.lookup(&lc, tuning.max_edit_distance, 4) {
            if !expanded_terms.contains(&m.term) {
                expanded_terms.push(m.term);
            }
        }
    }

    let mut color_ids: Vec<i64> = Vec::new();
    for hex in color_query_hexes.into_iter().take(2) {
        if let Ok((_, _, _, tl, ta, tb)) = hex_to_rgb_oklab(&hex) {
            let max_sq = 0.22 * 0.22;
            if let Ok(mut stmt) = conn.prepare(
                "SELECT DISTINCT e.id FROM entries e
                 JOIN entry_palettes ep ON ep.entry_id = e.id
                 WHERE e.deletion_date IS NULL
                   AND COALESCE(e.link_status, 'ok') != 'missing'
                   AND ((ep.l - ?1)*(ep.l - ?1)
                      + (ep.a - ?2)*(ep.a - ?2)
                      + (ep.b_ok - ?3)*(ep.b_ok - ?3)) <= ?4
                 LIMIT ?5",
            ) {
                if let Ok(rows) = stmt.query_map(rusqlite::params![tl, ta, tb, max_sq, limit as i64], |r| r.get::<_, i64>(0)) {
                    color_ids.extend(rows.flatten());
                }
            }
        }
    }

    let mut fuzzy_ids: Vec<i64> = Vec::new();
    if !expanded_terms.is_empty() {
        let fts_q = expanded_terms
            .iter()
            .map(|t| format!("\"{}\"*", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" OR ");
        if let Ok(mut stmt) = conn.prepare(
            "SELECT e.id FROM entries_fts fts JOIN entries e ON e.id = fts.entry_id
             WHERE entries_fts MATCH ?1 AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing' LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(rusqlite::params![fts_q, limit as i64], |r| r.get::<_, i64>(0)) {
                fuzzy_ids.extend(rows.flatten());
            }
        }
    }

    let mut trigram_ids: Vec<i64> = Vec::new();
    let clean_tri = raw_query.replace('"', "").trim().to_string();
    if clean_tri.chars().count() >= 3 {
        let tri_q = format!("\"{clean_tri}\"");
        if let Ok(mut stmt) = conn.prepare(
            "SELECT e.id FROM entries_trigram t JOIN entries e ON e.id = t.entry_id
             WHERE entries_trigram MATCH ?1 AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing' LIMIT ?2",
        ) {
            if let Ok(rows) = stmt.query_map(rusqlite::params![tri_q, limit as i64], |r| r.get::<_, i64>(0)) {
                trigram_ids.extend(rows.flatten());
            }
        }
    }

    let fused = vvault_brain::fuse_rrf(
        &[
            (tuning.w_fuzzy, fuzzy_ids),
            (tuning.w_exact * 0.8, trigram_ids),
            (tuning.w_color, color_ids),
        ],
        tuning.rrf_k,
    );
    Ok(fused.into_iter().take(limit).map(|x| x.0).collect())
}

fn named_color_to_hex(word: &str) -> Option<&'static str> {
    match word {
        "red" | "crimson" | "scarlet" => Some("#dc2626"),
        "orange" | "amber" => Some("#f97316"),
        "yellow" | "gold" => Some("#eab308"),
        "green" | "emerald" | "lime" => Some("#16a34a"),
        "teal" | "cyan" | "aqua" | "turquoise" => Some("#06b6d4"),
        "blue" | "azure" | "cobalt" | "navy" => Some("#2563eb"),
        "purple" | "violet" | "indigo" | "lavender" => Some("#7c3aed"),
        "pink" | "magenta" | "rose" => Some("#ec4899"),
        "brown" | "tan" | "ochre" => Some("#92400e"),
        "black" | "obsidian" => Some("#111111"),
        "white" | "ivory" => Some("#f5f5f5"),
        "gray" | "grey" | "silver" => Some("#6b7280"),
        _ => None,
    }
}

fn fetch_cards_ordered(
    conn: &rusqlite::Connection,
    ids: &[i64],
) -> Result<Vec<EntryCardDto>, CoreError> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut stmt = conn.prepare(
        "SELECT e.id, e.title, e.ext, e.width, e.height, e.is_animated,
                COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)), e.size_bytes, e.link_status, e.duration_ms,
                e.created_at, e.modified_at,
                (SELECT ef.folder_id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id
                 WHERE ef.entry_id = e.id AND f.deletion_date IS NULL
                 ORDER BY f.sort_order, f.name LIMIT 1)
         FROM entries e
         WHERE e.id = ?1 AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
    )?;
    let mut out = Vec::with_capacity(ids.len());
    for &id in ids {
        if let Ok(card) = stmt.query_row(rusqlite::params![id], |r| {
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
                duplicate_count: 0,
                matched_timestamp_ms: None,
                match_confidence: None,
            })
        }) {
            out.push(card);
        }
    }
    Ok(out)
}

const CONCEPTUAL_FALLBACK_THRESHOLD: usize = 6;

/// Zero-AI last-resort conceptual fallback across all FTS5-indexed sources
/// (filename, path, tags, folders, notes, AI descriptions/keywords/visible_text, OCR, custom fields).
/// Only called when primary search lanes return fewer than `CONCEPTUAL_FALLBACK_THRESHOLD` hits.
fn run_conceptual_fallback(
    conn: &rusqlite::Connection,
    raw_query: &str,
    existing_ids: &std::collections::HashSet<i64>,
    allowed_ids: Option<&std::collections::HashSet<i64>>,
    cap: usize,
) -> (Vec<i64>, Vec<String>) {
    let expansion = vvault_brain::expand_conceptual_terms(raw_query, 24);
    if expansion.terms.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let fts_q = expansion
        .terms
        .iter()
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect::<Vec<_>>()
        .join(" OR ");
    let fetch_lim = (cap * 3).max(60) as i64;
    let mut ids = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT e.id
         FROM entries_fts fts
         JOIN entries e ON e.id = fts.entry_id
         WHERE entries_fts MATCH ?1
           AND e.deletion_date IS NULL
           AND COALESCE(e.link_status, 'ok') != 'missing'
         ORDER BY bm25(entries_fts) ASC
         LIMIT ?2",
    ) {
        if let Ok(rows) = stmt.query_map(rusqlite::params![fts_q, fetch_lim], |r| r.get::<_, i64>(0))
        {
            for id in rows.flatten() {
                if existing_ids.contains(&id) {
                    continue;
                }
                if let Some(allowed) = allowed_ids {
                    if !allowed.contains(&id) {
                        continue;
                    }
                }
                ids.push(id);
                if ids.len() >= cap {
                    break;
                }
            }
        }
    }
    if ids.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let preview_terms = expansion.terms.into_iter().take(6).collect();
    (ids, preview_terms)
}

/// Two-stage RaBitQ vector search over `entry_embeddings`:
/// Stage 1 scans compact 1-bit codes via 4-bit-plane POPCNT, Stage 2 rescores top
/// candidates using exact `int8` vectors stored in SQLite.
fn run_rabitq_search(
    conn: &rusqlite::Connection,
    query_vec: &[f32],
    model_id: &str,
    exclude_entry_id: Option<i64>,
    tuning: &vvault_brain::BrainTuningConfig,
    limit: usize,
) -> Result<Vec<i64>, CoreError> {
    if query_vec.is_empty() || limit == 0 {
        return Ok(vec![]);
    }
    let dim = query_vec.len();
    let space = vvault_brain::RabitqSpace::from_model_id(dim, model_id);
    let q = space.prepare_query(query_vec);

    let mut stmt = conn.prepare(
        "SELECT emb.entry_id, emb.rabitq_bits, emb.rabitq_corr
         FROM entry_embeddings emb
         JOIN entries e ON e.id = emb.entry_id
         WHERE emb.model_id = ?1 AND emb.dim = ?2 AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
    )?;
    let mut ram_entries = Vec::new();
    for row in stmt.query_map(rusqlite::params![model_id, dim as i64], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, Vec<u8>>(1)?,
            r.get::<_, f64>(2)?,
        ))
    })? {
        let (eid, bits, corr) = row?;
        if exclude_entry_id == Some(eid) {
            continue;
        }
        ram_entries.push(space.pack_ram_entry(eid, &bits, corr as f32));
    }
    if ram_entries.is_empty() {
        return Ok(vec![]);
    }

    let oversample = tuning.oversample_k.max(limit * 4).min(ram_entries.len());
    let stage1 = space.stage1_top_k(&q, &ram_entries, oversample);

    let mut vec_stmt = conn.prepare(
        "SELECT vec_int8, vec_scale FROM entry_embeddings WHERE entry_id = ?1",
    )?;
    let mut rescored: Vec<(i64, f32)> = Vec::with_capacity(stage1.len());
    for (eid, approx) in stage1 {
        if let Ok((raw_bytes, scale)) = vec_stmt.query_row(rusqlite::params![eid], |r| {
            Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, f64>(1)?))
        }) {
            let ints = vvault_brain::bytes_to_int8(&raw_bytes);
            let exact = space.stage2_rescore_int8(&q.orig_unit, &ints, scale as f32);
            if exact >= tuning.min_semantic_cosine {
                rescored.push((eid, exact));
            }
        } else {
            rescored.push((eid, approx));
        }
    }
    rescored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    Ok(rescored.into_iter().take(limit).map(|x| x.0).collect())
}

/// Scans `entry_video_frames` for matching keyframe moments and returns best `(entry_id, score, timestamp_ms)` per video.
fn run_video_frame_rabitq_search(
    conn: &rusqlite::Connection,
    query_vec: &[f32],
    model_id: &str,
    tuning: &vvault_brain::BrainTuningConfig,
    limit: usize,
) -> Result<Vec<(i64, f32, i64)>, CoreError> {
    if query_vec.is_empty() || limit == 0 {
        return Ok(vec![]);
    }
    let dim = query_vec.len();
    let space = vvault_brain::RabitqSpace::from_model_id(dim, model_id);
    let q = space.prepare_query(query_vec);

    let mut stmt = conn.prepare(
        "SELECT vf.id, vf.entry_id, vf.timestamp_ms, vf.rabitq_bits, vf.rabitq_corr
         FROM entry_video_frames vf
         JOIN entries e ON e.id = vf.entry_id
         WHERE vf.model_id = ?1 AND vf.dim = ?2 AND e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
    )?;
    let mut frame_meta: std::collections::HashMap<i64, (i64, i64)> = std::collections::HashMap::new();
    let mut ram_entries = Vec::new();
    for row in stmt.query_map(rusqlite::params![model_id, dim as i64], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, Vec<u8>>(3)?,
            r.get::<_, f64>(4)?,
        ))
    })? {
        let (frame_id, eid, ts_ms, bits, corr) = row?;
        frame_meta.insert(frame_id, (eid, ts_ms));
        ram_entries.push(space.pack_ram_entry(frame_id, &bits, corr as f32));
    }
    if ram_entries.is_empty() {
        return Ok(vec![]);
    }
    let oversample = tuning.oversample_k.max(limit * 4).min(ram_entries.len());
    let stage1 = space.stage1_top_k(&q, &ram_entries, oversample);
    let mut vec_stmt = conn.prepare(
        "SELECT vec_int8, vec_scale FROM entry_video_frames WHERE id = ?1",
    )?;
    let mut best_by_entry: std::collections::HashMap<i64, (f32, i64)> = std::collections::HashMap::new();
    for (frame_id, approx) in stage1 {
        let Some(&(eid, ts_ms)) = frame_meta.get(&frame_id) else {
            continue;
        };
        let score = if let Ok((raw_bytes, scale)) = vec_stmt.query_row(rusqlite::params![frame_id], |r| {
            Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, f64>(1)?))
        }) {
            let ints = vvault_brain::bytes_to_int8(&raw_bytes);
            space.stage2_rescore_int8(&q.orig_unit, &ints, scale as f32)
        } else {
            approx
        };
        if score < tuning.min_semantic_cosine {
            continue;
        }
        best_by_entry
            .entry(eid)
            .and_modify(|cur| {
                if score > cur.0 {
                    *cur = (score, ts_ms);
                }
            })
            .or_insert((score, ts_ms));
    }
    let mut out: Vec<(i64, f32, i64)> = best_by_entry
        .into_iter()
        .map(|(eid, (score, ts))| (eid, score, ts))
        .collect();
    out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    out.truncate(limit);
    Ok(out)
}

fn load_entry_relation_neighbors(
    conn: &rusqlite::Connection,
    seed_ids: &[i64],
) -> std::collections::HashMap<i64, Vec<i64>> {
    let mut map: std::collections::HashMap<i64, Vec<i64>> = std::collections::HashMap::new();
    if seed_ids.is_empty() {
        return map;
    }
    let Ok(mut stmt) = conn.prepare(
        "SELECT subject_kind, subject_id, object_kind, object_id
         FROM relations
         WHERE (subject_kind = 'entry' AND subject_id = ?1)
            OR (object_kind = 'entry' AND object_id = ?1)",
    ) else {
        return map;
    };
    for &seed in seed_ids {
        let key = seed.to_string();
        if let Ok(rows) = stmt.query_map(rusqlite::params![key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        }) {
            for (sk, sid, ok, oid) in rows.flatten() {
                if sk == "entry" && sid == key && ok == "entry" {
                    if let Ok(nid) = oid.parse::<i64>() {
                        if nid != seed {
                            map.entry(seed).or_default().push(nid);
                        }
                    }
                } else if ok == "entry" && oid == key && sk == "entry" {
                    if let Ok(nid) = sid.parse::<i64>() {
                        if nid != seed {
                            map.entry(seed).or_default().push(nid);
                        }
                    }
                }
            }
        }
    }
    map
}

fn decode_base64_simple(input: &str) -> Option<Vec<u8>> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() {
        return None;
    }
    let val = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            b'=' => Some(64),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        if chunk.len() < 4 {
            break;
        }
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = val(chunk[2])?;
        let d = val(chunk[3])?;
        if a == 64 || b == 64 {
            return None;
        }
        out.push((a << 2) | (b >> 4));
        if c != 64 {
            out.push((b << 4) | (c >> 2));
        }
        if d != 64 {
            out.push((c << 6) | d);
        }
    }
    Some(out)
}

/// Accept either direct OKLab distance radius (0.0..=1.0, used by UI)
/// or percentage (1.0..=100.0, used by CLI/external callers).
pub fn normalize_color_tolerance(raw_tol: f64) -> f64 {
    if raw_tol <= 1.0 {
        raw_tol.clamp(0.02, 0.55)
    } else {
        (raw_tol.clamp(0.0, 100.0) / 100.0) * 0.45
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_color_tolerance;

    #[test]
    fn color_tolerance_handles_radius_and_percentage() {
        assert!((normalize_color_tolerance(0.22) - 0.22).abs() < 1e-6);
        assert!((normalize_color_tolerance(22.0) - 0.099).abs() < 1e-6);
        assert!((normalize_color_tolerance(0.0) - 0.02).abs() < 1e-6);
        assert!((normalize_color_tolerance(200.0) - 0.45).abs() < 1e-6);
    }

    #[test]
    fn has_relations_filter_uses_real_schema_columns() {
        let dir = std::env::temp_dir().join(format!(
            "vvault_has_relations_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let db = crate::db::VaultDb::create(&dir, "RelTest").unwrap();
        let now = crate::db::now_iso();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, created_at, modified_at, indexed_at)
                 VALUES ('a.png', 'png', 'Alpha', ?1, ?1, ?1)",
                rusqlite::params![now],
            )
            .unwrap();
        let e1 = db.writer.last_insert_rowid();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, created_at, modified_at, indexed_at)
                 VALUES ('b.png', 'png', 'Beta', ?1, ?1, ?1)",
                rusqlite::params![now],
            )
            .unwrap();
        let e2 = db.writer.last_insert_rowid();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, created_at, modified_at, indexed_at)
                 VALUES ('c.png', 'png', 'Gamma', ?1, ?1, ?1)",
                rusqlite::params![now],
            )
            .unwrap();
        let _e3 = db.writer.last_insert_rowid();
        db.writer
            .execute(
                "INSERT INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, created_at)
                 VALUES ('entry', ?1, 'inspired_by', 'entry', ?2, ?3)",
                rusqlite::params![e1.to_string(), e2.to_string(), now],
            )
            .unwrap();

        let query_ids = |flag: &str| -> Vec<i64> {
            let mut params = crate::messages::SearchWindowParams {
                text: None,
                folder_id: None,
                folder_ids: vec![],
                include_subfolders: false,
                tags: vec![],
                file_types: vec![],
                color_hex: None,
                color_tolerance: None,
                shape: None,
                min_width: None,
                max_width: None,
                min_height: None,
                max_height: None,
                min_size_bytes: None,
                max_size_bytes: None,
                has_note: None,
                has_links: None,
                has_comments: None,
                has_relations: Some(flag.to_string()),
                special_view: None,
                sort_field: Some("id".to_string()),
                sort_order: Some("asc".to_string()),
                sort_seed: None,
                offset: 0,
                limit: 50,
                query_seq: 1,
                group_by: None,
                search_mode: None,
                skip_semantic: Some(true),
                custom_fields: None,
            };
            let _ = &mut params;
            let val = super::query_search(Some(&db), crate::messages::SearchQuery::Window(Box::new(params))).unwrap();
            val["window"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["id"].as_i64().unwrap())
                .collect()
        };

        assert_eq!(query_ids("yes"), vec![e1, e2]);
        assert_eq!(query_ids("no").len(), 1);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_window_excludes_missing_entries() {
        let dir = std::env::temp_dir().join(format!(
            "vvault_exclude_missing_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let db = crate::db::VaultDb::create(&dir, "MissingFilterTest").unwrap();
        let now = crate::db::now_iso();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, link_status, created_at, modified_at, indexed_at)
                 VALUES ('ok.png', 'png', 'Present', 'ok', ?1, ?1, ?1)",
                rusqlite::params![now],
            )
            .unwrap();
        let ok_id = db.writer.last_insert_rowid();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, link_status, created_at, modified_at, indexed_at)
                 VALUES ('gone.png', 'png', 'Missing', 'missing', ?1, ?1, ?1)",
                rusqlite::params![now],
            )
            .unwrap();

        let params = crate::messages::SearchWindowParams {
            text: None,
            folder_id: None,
            folder_ids: vec![],
            include_subfolders: false,
            tags: vec![],
            file_types: vec![],
            color_hex: None,
            color_tolerance: None,
            shape: None,
            min_width: None,
            max_width: None,
            min_height: None,
            max_height: None,
            min_size_bytes: None,
            max_size_bytes: None,
            has_note: None,
            has_links: None,
            has_comments: None,
            has_relations: None,
            special_view: None,
            sort_field: Some("id".to_string()),
            sort_order: Some("asc".to_string()),
            sort_seed: None,
            offset: 0,
            limit: 50,
            query_seq: 1,
            group_by: None,
            search_mode: None,
            skip_semantic: Some(true),
            custom_fields: None,
        };
        let val = super::query_search(Some(&db), crate::messages::SearchQuery::Window(Box::new(params))).unwrap();
        let ids: Vec<i64> = val["window"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_i64().unwrap())
            .collect();
        assert_eq!(ids, vec![ok_id]);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn conceptual_fallback_activates_on_zero_hits_and_marks_low_confidence() {
        let dir = std::env::temp_dir().join(format!("vvault_concept_test_{}", uuid::Uuid::new_v4()));
        let db = crate::VaultDb::create(&dir, "Concept Test").unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        db.writer
            .execute(
                "INSERT INTO roots (label, abs_path, created_at) VALUES ('R', ?1, ?2)",
                rusqlite::params![dir.to_string_lossy().to_string(), now],
            )
            .unwrap();
        let rid = db.writer.last_insert_rowid();
        db.writer
            .execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, created_at, modified_at, indexed_at)
                 VALUES (?1, 'fig.png', 'fig.png', 'png', 'Humanoid Figure Study', 'winged celestial warrior', 100, ?2, ?2, ?2)",
                rusqlite::params![rid, now],
            )
            .unwrap();
        let eid = db.writer.last_insert_rowid();
        crate::db::refresh_entry_fts(&db.writer, eid).unwrap();

        let params = crate::SearchWindowParams {
            text: Some("angel".into()),
            folder_id: None,
            folder_ids: vec![],
            include_subfolders: true,
            tags: vec![],
            file_types: vec![],
            color_hex: None,
            color_tolerance: None,
            shape: None,
            min_width: None,
            max_width: None,
            min_height: None,
            max_height: None,
            min_size_bytes: None,
            max_size_bytes: None,
            has_note: None,
            has_links: None,
            has_comments: None,
            has_relations: None,
            special_view: None,
            sort_field: None,
            sort_order: None,
            sort_seed: None,
            offset: 0,
            limit: 50,
            query_seq: 1,
            group_by: None,
            search_mode: Some("auto".into()),
            skip_semantic: Some(true),
            custom_fields: None,
        };
        let val = super::query_search(Some(&db), crate::messages::SearchQuery::Window(Box::new(params))).unwrap();
        assert_eq!(val["low_confidence_count"].as_u64(), Some(1));
        assert_eq!(val["window"][0]["id"].as_i64(), Some(eid));
        assert_eq!(val["window"][0]["match_confidence"].as_str(), Some("low"));
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
