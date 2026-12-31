use regex::Regex;
use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, now_iso, refresh_entry_fts, VaultDb};
use crate::fs_engine::compute_quick_hash_blake3;
use crate::handlers::HandlerResult;
use crate::media::extract_colors_from_text;
use crate::messages::{AiAction, ClipboardAction, InternalAction, StateDelta, VaultMessage};
use crate::CoreError;

fn decode_base64_clean(input: &str) -> Result<Vec<u8>, CoreError> {
    let raw = input
        .split_once("base64,")
        .map(|(_, b)| b)
        .unwrap_or(input);
    let mut out = Vec::with_capacity((raw.len() * 3) / 4);
    let mut val: u32 = 0;
    let mut valb: i32 = -8;
    for b in raw.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let d = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => {
                return Err(CoreError::Validation(
                    "invalid base64 character in clipboard image".into(),
                ))
            }
        };
        val = (val << 6) | u32::from(d);
        valb += 6;
        if valb >= 0 {
            out.push(((val >> valb) & 0xFF) as u8);
            valb -= 8;
        }
    }
    Ok(out)
}

fn assign_folder_in_tx(
    tx: &rusqlite::Transaction<'_>,
    entry_id: i64,
    folder_id: Option<&str>,
) -> Result<(), CoreError> {
    if let Some(fid) = folder_id.map(str::trim).filter(|s| !s.is_empty()) {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ?1 AND deletion_date IS NULL)",
                params![fid],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if exists {
            tx.execute(
                "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                params![entry_id, fid],
            )?;
        }
    }
    Ok(())
}

/// Writes pasted URL, color, contact, HTML, Markdown, or text snippets as real files under
/// the vault's managed `library/clipboard/<YYYY-MM>/` root so OS Reveal and drag-out work.
fn persist_clipboard_text_file(
    vault: &VaultDb,
    title: &str,
    ext: &str,
    bytes: &[u8],
) -> Result<(i64, String, String, String), CoreError> {
    let clipboard_root = crate::storage::clipboard_dir(&vault.vault_dir);
    std::fs::create_dir_all(&clipboard_root)?;
    let canon_root = std::fs::canonicalize(&clipboard_root).unwrap_or_else(|_| clipboard_root.clone());
    let canon_str = canon_root.to_string_lossy().to_string();

    let month = crate::storage::current_month_bucket();
    let month_dir = canon_root.join(&month);
    std::fs::create_dir_all(&month_dir)?;

    let safe_stem: String = title
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\r' | '\n' => '_',
            c if c.is_control() => '_',
            other => other,
        })
        .collect::<String>()
        .trim()
        .trim_matches('.')
        .chars()
        .take(48)
        .collect();
    let stem = if safe_stem.is_empty() { "pasted" } else { &safe_stem };
    let stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S_%3f").to_string();
    let filename = format!("{stem}_{stamp}.{ext}");
    let rel_path = format!("{month}/{filename}");
    let file_path = month_dir.join(&filename);
    std::fs::write(&file_path, bytes)?;

    let quick_hash = compute_quick_hash_blake3(&file_path)
        .map(|(h, _)| h)
        .unwrap_or_else(|_| format!("clip_{stamp}"));

    let now = now_iso();
    let root_id: i64 = match vault.reader.query_row(
        "SELECT id FROM roots WHERE abs_path = ?1",
        params![canon_str],
        |r| r.get(0),
    ) {
        Ok(id) => id,
        Err(_) => {
            vault.writer.execute(
                "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, created_at)
                 VALUES ('Clipboard', ?1, 0, 0, 0, ?2)",
                params![canon_str, now],
            )?;
            vault.writer.last_insert_rowid()
        }
    };
    Ok((root_id, rel_path, filename, quick_hash))
}

fn html_to_markdown_basic(html: &str) -> String {
    let mut s = html.to_string();
    let link_re = Regex::new(r#"(?is)<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)</a>"#).unwrap();
    s = link_re.replace_all(&s, "[$2]($1)").to_string();
    let heading_re = Regex::new(r"(?is)<h([1-6])[^>]*>(.*?)</h[1-6]>").unwrap();
    s = heading_re
        .replace_all(&s, |caps: &regex::Captures<'_>| {
            let level: usize = caps[1].parse().unwrap_or(2);
            format!("\n{} {}\n", "#".repeat(level), caps[2].trim())
        })
        .to_string();
    for (pat, rep) in [
        (r"(?is)<br\s*/?>", "\n"),
        (r"(?is)</p>|</div>|</li>", "\n"),
        (r"(?is)<li[^>]*>", "- "),
        (r"(?is)<strong[^>]*>|</b>|<b[^>]*>|</strong>", "**"),
        (r"(?is)<em[^>]*>|</i>|<i[^>]*>|</em>", "*"),
        (r"(?is)<code[^>]*>|</code>", "`"),
        (r"(?is)<[^>]+>", ""),
    ] {
        let re = Regex::new(pat).unwrap();
        s = re.replace_all(&s, rep).to_string();
    }
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn is_single_url(text: &str) -> bool {
    let t = text.trim();
    !t.contains('\n')
        && !t.contains(char::is_whitespace)
        && (t.starts_with("http://") || t.starts_with("https://"))
}

fn looks_like_email(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.contains(char::is_whitespace) || trimmed.len() > 320 {
        return false;
    }
    Regex::new(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
        .map(|re| re.is_match(trimmed))
        .unwrap_or(false)
}

fn looks_like_phone(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.contains('\n') || trimmed.len() > 48 {
        return false;
    }
    let digits = trimmed.chars().filter(|ch| ch.is_ascii_digit()).count();
    digits >= 7
        && Regex::new(r"^\+?[0-9()\-.\s]+$")
            .map(|re| re.is_match(trimmed))
            .unwrap_or(false)
}

fn looks_like_markdown(text: &str) -> bool {
    Regex::new(r"(?m)^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```)")
        .map(|re| re.is_match(text))
        .unwrap_or(false)
        || Regex::new(r"\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|__[^_]+__|`[^`]+`")
            .map(|re| re.is_match(text))
            .unwrap_or(false)
}

fn derive_title_from_text(text: &str, fallback: &str) -> String {
    for line in text.lines() {
        let clean = line.trim().trim_start_matches('#').trim();
        if !clean.is_empty() {
            let clipped: String = clean.chars().take(60).collect();
            return clipped;
        }
    }
    fallback.to_string()
}

fn looks_like_palette_snippet(raw: &str, colors: &[String]) -> bool {
    if colors.is_empty() || raw.len() > 512 {
        return false;
    }
    if colors.len() >= 2 && raw.lines().count() <= colors.len() + 2 {
        return true;
    }
    let hex_only_re = Regex::new(r"^\s*#(?:[0-9a-fA-F]{3,8})\s*$").unwrap();
    hex_only_re.is_match(raw)
}

pub fn handle_clipboard_action(db: &mut Option<VaultDb>, action: ClipboardAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        ClipboardAction::IngestSmart {
            text,
            html,
            selected_entry_ids,
            image_base64,
            image_ext,
            folder_id,
        } => {
            let now = now_iso();

            // 0. Image / screenshot blob pasted -> persist into vault-owned `clipboard/` managed root
            if let Some(b64) = image_base64.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let bytes = decode_base64_clean(b64)?;
                if bytes.is_empty() {
                    return Err(CoreError::Validation("clipboard image payload is empty".into()));
                }
                let ext = image_ext
                    .as_deref()
                    .unwrap_or("png")
                    .trim()
                    .trim_start_matches('.')
                    .to_ascii_lowercase();
                // Keep transparent clipboard images as PNG; re-encode opaque PNG/BMP pastes as compact JPG.
                let (bytes, safe_ext) = if matches!(ext.as_str(), "gif" | "webp" | "jpg" | "jpeg") {
                    (bytes, if ext == "jpeg" { "jpg".to_string() } else { ext })
                } else if let Ok(img) = image::load_from_memory(&bytes) {
                    let rgba = img.to_rgba8();
                    let has_alpha = rgba.pixels().any(|p| p[3] < 255);
                    if has_alpha {
                        (bytes, "png".to_string())
                    } else {
                        let mut jpg_out = Vec::new();
                        let rgb = image::DynamicImage::ImageRgba8(rgba).to_rgb8();
                        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg_out, 92);
                        if rgb.write_with_encoder(enc).is_ok() && !jpg_out.is_empty() {
                            (jpg_out, "jpg".to_string())
                        } else {
                            (bytes, "png".to_string())
                        }
                    }
                } else {
                    (bytes, "png".to_string())
                };
                let clipboard_root = crate::storage::clipboard_dir(&vault.vault_dir);
                std::fs::create_dir_all(&clipboard_root)?;
                let canon_root = std::fs::canonicalize(&clipboard_root)
                    .unwrap_or_else(|_| clipboard_root.clone());
                let canon_str = canon_root.to_string_lossy().to_string();

                let month = crate::storage::current_month_bucket();
                let month_dir = canon_root.join(&month);
                std::fs::create_dir_all(&month_dir)?;

                let stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S_%3f").to_string();
                let filename = format!("pasted_{stamp}.{safe_ext}");
                let rel_path = format!("{month}/{filename}");
                let file_path = month_dir.join(&filename);
                std::fs::write(&file_path, &bytes)?;

                let quick_hash = compute_quick_hash_blake3(&file_path)
                    .map(|(h, _)| h)
                    .unwrap_or_else(|_| format!("clip_{stamp}"));
                let thumb_res = crate::media::generate_entry_thumbnail_and_palette(
                    &file_path,
                    &safe_ext,
                    &vault.vault_dir,
                    &quick_hash,
                    480,
                )
                .unwrap_or_default();

                let tx = vault.writer.transaction()?;
                let root_id: i64 = match tx.query_row(
                    "SELECT id FROM roots WHERE abs_path = ?1",
                    params![canon_str],
                    |r| r.get(0),
                ) {
                    Ok(id) => id,
                    Err(_) => {
                        tx.execute(
                            "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, created_at)
                             VALUES ('Clipboard', ?1, 0, 0, 0, ?2)",
                            params![canon_str, now],
                        )?;
                        tx.last_insert_rowid()
                    }
                };
                let title = format!("Pasted Image {stamp}");
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, width, height, quick_hash_blake3, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, ?7, ?8, ?9, ?10, ?10, ?10)",
                    params![
                        root_id,
                        rel_path,
                        filename,
                        safe_ext,
                        title,
                        bytes.len() as i64,
                        thumb_res.width as i64,
                        thumb_res.height as i64,
                        quick_hash,
                        now
                    ],
                )?;
                let entry_id = tx.last_insert_rowid();
                for (rank, hex) in thumb_res.palette.iter().enumerate() {
                    if let Ok((r, g, b, l, a, b_ok)) = hex_to_rgb_oklab(hex) {
                        tx.execute(
                            "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                            params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
                        )?;
                    }
                }
                assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
                refresh_entry_fts(&tx, entry_id)?;
                tx.commit()?;

                return Ok((
                    json!({
                        "mode": "created_image",
                        "entry_id": entry_id,
                        "title": title,
                        "ext": safe_ext,
                    }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        facets_dirty: true,
                        folders_dirty: folder_id.is_some(),
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }

            let clean_text = text.unwrap_or_default().trim().to_string();
            let clean_html = html.unwrap_or_default().trim().to_string();
            if clean_text.is_empty() && clean_html.is_empty() {
                return Err(CoreError::Validation(
                    "clipboard payload is empty (provide image, text, or html)".into(),
                ));
            }

            // 1. Single URL: attach to selected entries or create a web-link virtual entry
            if is_single_url(&clean_text) {
                if !selected_entry_ids.is_empty() {
                    let tx = vault.writer.transaction()?;
                    let mut updated = Vec::new();
                    for &eid in &selected_entry_ids {
                        let exists: bool = tx
                            .query_row(
                                "SELECT EXISTS(SELECT 1 FROM entries WHERE id = ?1 AND deletion_date IS NULL)",
                                params![eid],
                                |r| r.get(0),
                            )
                            .unwrap_or(false);
                        if !exists {
                            continue;
                        }
                        let already: bool = tx
                            .query_row(
                                "SELECT EXISTS(SELECT 1 FROM entry_links WHERE entry_id = ?1 AND url = ?2)",
                                params![eid, clean_text],
                                |r| r.get(0),
                            )
                            .unwrap_or(false);
                        if !already {
                            tx.execute(
                                "INSERT INTO entry_links (entry_id, url, label) VALUES (?1, ?2, 'Clipboard')",
                                params![eid, clean_text],
                            )?;
                            tx.execute(
                                "UPDATE entries SET modified_at = ?1 WHERE id = ?2",
                                params![now, eid],
                            )?;
                            updated.push(eid);
                        }
                    }
                    tx.commit()?;
                    let followups = updated
                        .iter()
                        .map(|&entry_id| VaultMessage::Internal(InternalAction::RefreshFts { entry_id }))
                        .collect();
                    return Ok((
                        json!({
                            "mode": "attached_url",
                            "url": clean_text,
                            "updated_entry_ids": updated,
                        }),
                        StateDelta {
                            updated_entry_ids: updated,
                            facets_dirty: true,
                            ..Default::default()
                        },
                        followups,
                        None,
                    ));
                }

                let title = clean_text
                    .trim_start_matches("https://")
                    .trim_start_matches("http://")
                    .chars()
                    .take(60)
                    .collect::<String>();
                let url_file_body = format!("[InternetShortcut]\r\nURL={clean_text}\r\n");
                let (root_id, rel_path, filename, quick_hash) =
                    persist_clipboard_text_file(vault, &title, "url", url_file_body.as_bytes())?;
                let tx = vault.writer.transaction()?;
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, quick_hash_blake3, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, 'url', ?4, ?5, ?6, ?7, ?8, ?8, ?8)",
                    params![root_id, rel_path, filename, title, clean_text, url_file_body.len() as i64, quick_hash, now],
                )?;
                let entry_id = tx.last_insert_rowid();
                tx.execute(
                    "INSERT INTO entry_links (entry_id, url, label) VALUES (?1, ?2, 'Source')",
                    params![entry_id, clean_text],
                )?;
                assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
                refresh_entry_fts(&tx, entry_id)?;
                tx.commit()?;

                return Ok((
                    json!({ "mode": "created_url", "entry_id": entry_id, "url": clean_text }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        facets_dirty: true,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }

            let body_md = if !clean_html.is_empty() {
                let converted = html_to_markdown_basic(&clean_html);
                if converted.is_empty() {
                    clean_text.clone()
                } else {
                    converted
                }
            } else {
                clean_text.clone()
            };

            // 2. Selected entries: append pasted text/HTML to each note instead of creating a new item.
            if !selected_entry_ids.is_empty() && !body_md.trim().is_empty() {
                let tx = vault.writer.transaction()?;
                let mut updated = Vec::new();
                for &eid in &selected_entry_ids {
                    let existing: Option<String> = tx
                        .query_row(
                            "SELECT note FROM entries WHERE id = ?1 AND deletion_date IS NULL",
                            params![eid],
                            |r| r.get(0),
                        )
                        .ok();
                    let Some(existing_note) = existing else {
                        continue;
                    };
                    let next_note = if existing_note.trim().is_empty() {
                        body_md.clone()
                    } else {
                        format!("{}\n\n{}", existing_note.trim_end(), body_md)
                    };
                    tx.execute(
                        "UPDATE entries SET note = ?1, modified_at = ?2 WHERE id = ?3",
                        params![next_note, now, eid],
                    )?;
                    updated.push(eid);
                }
                if !updated.is_empty() {
                    tx.commit()?;
                    let followups = updated
                        .iter()
                        .map(|&entry_id| VaultMessage::Internal(InternalAction::RefreshFts { entry_id }))
                        .collect();
                    return Ok((
                        json!({
                            "mode": "appended_text",
                            "updated_entry_ids": updated,
                        }),
                        StateDelta {
                            updated_entry_ids: updated,
                            facets_dirty: true,
                            ..Default::default()
                        },
                        followups,
                        None,
                    ));
                }
                drop(tx);
            }

            // 3. Color palette snippet -> create `.colour` virtual entry
            let colors = extract_colors_from_text(&clean_text);
            if looks_like_palette_snippet(&clean_text, &colors) {
                let palette_colors: Vec<String> = colors.into_iter().take(7).collect();
                let title = if palette_colors.len() == 1 {
                    format!("Color {}", palette_colors[0])
                } else {
                    format!("Palette ({} colors)", palette_colors.len())
                };
                let (root_id, rel_path, filename, quick_hash) =
                    persist_clipboard_text_file(vault, &title, "colour", clean_text.as_bytes())?;
                let tx = vault.writer.transaction()?;
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, quick_hash_blake3, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, 'colour', ?4, ?5, ?6, ?7, ?8, ?8, ?8)",
                    params![root_id, rel_path, filename, title, clean_text, clean_text.len() as i64, quick_hash, now],
                )?;
                let entry_id = tx.last_insert_rowid();
                for (rank, hex) in palette_colors.iter().enumerate() {
                    let (r, g, b, l, a, b_ok) = hex_to_rgb_oklab(hex)?;
                    tx.execute(
                        "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                        params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
                    )?;
                }
                assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
                refresh_entry_fts(&tx, entry_id)?;
                tx.commit()?;

                return Ok((
                    json!({
                        "mode": "created_palette",
                        "entry_id": entry_id,
                        "colors": palette_colors,
                    }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        facets_dirty: true,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }

            // 4. Email / phone snippets become portable contact virtual entries.
            if clean_html.is_empty() && looks_like_email(&clean_text) {
                let title = clean_text.clone();
                let (root_id, rel_path, filename, quick_hash) =
                    persist_clipboard_text_file(vault, &title, "eml", clean_text.as_bytes())?;
                let tx = vault.writer.transaction()?;
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, quick_hash_blake3, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, 'eml', ?4, ?5, ?6, ?7, ?8, ?8, ?8)",
                    params![root_id, rel_path, filename, title, clean_text, clean_text.len() as i64, quick_hash, now],
                )?;
                let entry_id = tx.last_insert_rowid();
                assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
                refresh_entry_fts(&tx, entry_id)?;
                tx.commit()?;
                return Ok((
                    json!({
                        "mode": "created_email",
                        "entry_id": entry_id,
                        "title": title,
                        "ext": "eml",
                    }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        facets_dirty: true,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }

            if clean_html.is_empty() && looks_like_phone(&clean_text) {
                let title = format!("Contact {}", clean_text.trim());
                let vcard = format!(
                    "BEGIN:VCARD\nVERSION:3.0\nFN:{}\nTEL:{}\nEND:VCARD",
                    clean_text.trim(),
                    clean_text.trim()
                );
                let (root_id, rel_path, filename, quick_hash) =
                    persist_clipboard_text_file(vault, &title, "vcf", vcard.as_bytes())?;
                let tx = vault.writer.transaction()?;
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, quick_hash_blake3, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, 'vcf', ?4, ?5, ?6, ?7, ?8, ?8, ?8)",
                    params![root_id, rel_path, filename, title, vcard, vcard.len() as i64, quick_hash, now],
                )?;
                let entry_id = tx.last_insert_rowid();
                assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
                refresh_entry_fts(&tx, entry_id)?;
                tx.commit()?;
                return Ok((
                    json!({
                        "mode": "created_contact",
                        "entry_id": entry_id,
                        "title": title,
                        "ext": "vcf",
                    }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        facets_dirty: true,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }

            // 5. HTML / Markdown / Plain text -> create virtual `.md` or `.txt` entry
            let title = derive_title_from_text(&body_md, "Clipboard Note");
            let ext = if clean_html.is_empty() && !looks_like_markdown(&body_md) {
                "txt"
            } else {
                "md"
            };
            let (root_id, rel_path, filename, quick_hash) =
                persist_clipboard_text_file(vault, &title, ext, body_md.as_bytes())?;

            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, quick_hash_blake3, created_at, modified_at, indexed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9)",
                params![root_id, rel_path, filename, ext, title, body_md, body_md.len() as i64, quick_hash, now],
            )?;
            let entry_id = tx.last_insert_rowid();
            assign_folder_in_tx(&tx, entry_id, folder_id.as_deref())?;
            refresh_entry_fts(&tx, entry_id)?;
            tx.commit()?;

            Ok((
                json!({
                    "mode": "created_note",
                    "entry_id": entry_id,
                    "title": title,
                    "ext": ext,
                }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn handle_ai_action(db: &mut Option<VaultDb>, action: AiAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        AiAction::DescribeEntry { entry_id } => {
            let (title, ext, w, h, size_bytes, rel_path, existing_note): (
                String,
                String,
                i64,
                i64,
                i64,
                Option<String>,
                String,
            ) = vault
                .reader
                .query_row(
                    "SELECT title, ext, width, height, size_bytes, rel_path, note FROM entries WHERE id = ?1",
                    params![entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

            let mut tag_stmt = vault.reader.prepare(
                "SELECT t.name FROM tags t JOIN entry_tags et ON et.tag_id = t.id WHERE et.entry_id = ?1 ORDER BY t.name",
            )?;
            let tags: Vec<String> = tag_stmt
                .query_map(params![entry_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;

            let mut pal_stmt = vault
                .reader
                .prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
            let colors: Vec<String> = pal_stmt
                .query_map(params![entry_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;

            let shape = if w > 0 && h > 0 {
                let ratio = (w as f64) / (h as f64);
                if (0.95..=1.05).contains(&ratio) {
                    format!("Square ({w}×{h})")
                } else if ratio > 1.05 {
                    format!("Landscape ({w}×{h})")
                } else {
                    format!("Portrait ({w}×{h})")
                }
            } else {
                "Non-raster".to_string()
            };

            let mut lines = vec![
                format!("**{title}** (`.{ext}`, {size_bytes} bytes)"),
                format!("- Geometry: {shape}"),
            ];
            if let Some(rp) = rel_path {
                lines.push(format!("- Source Path: `{rp}`"));
            }
            if !tags.is_empty() {
                lines.push(format!("- Tags: {}", tags.join(", ")));
            }
            if !colors.is_empty() {
                lines.push(format!("- Palette: {}", colors.join(" ")));
            }
            let summary = lines.join("\n");
            let _ = vault.writer.execute(
                "UPDATE entries SET ai_description = ?1 WHERE id = ?2",
                params![summary, entry_id],
            );

            Ok((
                json!({
                    "entry_id": entry_id,
                    "description": summary,
                    "had_note": !existing_note.trim().is_empty(),
                    "engine": "local-semantic-summary",
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        AiAction::SuggestTags { entry_id } => {
            let (title, ext, w, h, rel_path): (String, String, i64, i64, Option<String>) = vault
                .reader
                .query_row(
                    "SELECT title, ext, width, height, rel_path FROM entries WHERE id = ?1",
                    params![entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

            let mut existing_stmt = vault.reader.prepare(
                "SELECT t.name FROM tags t JOIN entry_tags et ON et.tag_id = t.id WHERE et.entry_id = ?1",
            )?;
            let assigned: std::collections::HashSet<String> = existing_stmt
                .query_map(params![entry_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .map(|s| s.to_ascii_lowercase())
                .collect();

            let mut candidates: Vec<String> = Vec::new();
            let category = match ext.as_str() {
                "psd" | "psb" => "Layered Design",
                "png" | "apng" | "jpg" | "jpeg" | "webp" | "gif" | "svg" => "Visual",
                "mp4" | "webm" | "mov" | "mkv" => "Video",
                "mp3" | "wav" | "ogg" | "flac" | "m4a" => "Audio",
                "glb" | "gltf" | "obj" | "stl" | "fbx" => "3D Asset",
                "colour" => "Color Palette",
                "md" | "txt" | "pdf" | "docx" | "rtf" => "Document",
                _ => "Reference",
            };
            candidates.push(category.to_string());

            if w > 0 && h > 0 {
                let ratio = (w as f64) / (h as f64);
                if ratio > 1.25 {
                    candidates.push("Landscape".into());
                } else if ratio < 0.8 {
                    candidates.push("Portrait".into());
                } else {
                    candidates.push("Square".into());
                }
            }

            let haystack = format!("{} {}", title, rel_path.unwrap_or_default()).to_ascii_lowercase();
            let mut all_tags_stmt = vault.reader.prepare("SELECT name FROM tags ORDER BY name")?;
            let vault_tags: Vec<String> = all_tags_stmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            for tag_name in vault_tags {
                let lower = tag_name.to_ascii_lowercase();
                if !assigned.contains(&lower) && haystack.contains(&lower) {
                    candidates.push(tag_name);
                }
            }

            for token in title.split(|c: char| !c.is_alphanumeric()) {
                if token.len() >= 4 {
                    let cap = format!(
                        "{}{}",
                        token.chars().next().unwrap().to_ascii_uppercase(),
                        token.chars().skip(1).collect::<String>().to_ascii_lowercase()
                    );
                    if !assigned.contains(&cap.to_ascii_lowercase()) && !candidates.contains(&cap) {
                        candidates.push(cap);
                    }
                }
            }

            candidates.retain(|c| !assigned.contains(&c.to_ascii_lowercase()));
            candidates.truncate(6);

            Ok((
                json!({ "entry_id": entry_id, "suggested_tags": candidates }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        AiAction::SuggestFolders { entry_id } => {
            let (title, ext, rel_path): (String, String, Option<String>) = vault
                .reader
                .query_row(
                    "SELECT title, ext, rel_path FROM entries WHERE id = ?1",
                    params![entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

            let mut f_stmt = vault
                .reader
                .prepare("SELECT id, name FROM folders WHERE deletion_date IS NULL ORDER BY name")?;
            let folders: Vec<(String, String)> = f_stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;

            let hay = format!(
                "{} {} {}",
                title.to_ascii_lowercase(),
                ext.to_ascii_lowercase(),
                rel_path.unwrap_or_default().to_ascii_lowercase()
            );

            let mut scored: Vec<(i32, Value)> = folders
                .into_iter()
                .map(|(id, name)| {
                    let lower = name.to_ascii_lowercase();
                    let mut score = 1;
                    for part in lower.split(|c: char| !c.is_alphanumeric()) {
                        if part.len() >= 3 && hay.contains(part) {
                            score += 10;
                        }
                    }
                    (score, json!({ "folder_id": id, "name": name, "score": score }))
                })
                .collect();
            scored.sort_by_key(|item| std::cmp::Reverse(item.0));
            let suggestions: Vec<Value> = scored.into_iter().take(5).map(|(_, v)| v).collect();

            Ok((
                json!({ "entry_id": entry_id, "suggested_folders": suggestions }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        AiAction::SalvageLore { salvage_id } => {
            let (title, dod, cause, colors_json, source_entry_id, cached_lore): (
                String,
                String,
                String,
                String,
                Option<i64>,
                Option<String>,
            ) = vault
                .reader
                .query_row(
                    "SELECT title, date_of_death, cause_of_death, colors_json, source_entry_id, lore FROM salvage_palettes WHERE id = ?1",
                    params![salvage_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("salvage palette {salvage_id} not found")))?;
            if let Some(existing) = cached_lore.filter(|l| !l.trim().is_empty()) {
                return Ok((
                    json!({ "salvage_id": salvage_id, "lore": existing, "cached": true }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }
            let src_desc: Option<String> = source_entry_id.and_then(|eid| {
                vault
                    .reader
                    .query_row(
                        "SELECT COALESCE(NULLIF(TRIM(ai_description), ''), NULLIF(TRIM(note), '')) FROM entries WHERE id = ?1",
                        params![eid],
                        |r| r.get::<_, Option<String>>(0),
                    )
                    .ok()
                    .flatten()
            });
            let colors: Vec<String> = serde_json::from_str(&colors_json).unwrap_or_default();
            let lore = if let Some(desc) = src_desc {
                let snippet: String = desc.replace('\n', " ").chars().take(160).collect();
                format!(
                    "Recovered from the Salvage Yard: \"{title}\" departed on {} ({cause}). Last known description: {snippet}. Pigment echoes: {}.",
                    dod.chars().take(10).collect::<String>(),
                    if colors.is_empty() { "monochrome".to_string() } else { colors.join(", ") }
                )
            } else {
                format!(
                    "Recovered from the Salvage Yard: \"{title}\" departed on {} ({cause}), leaving behind {} pigment echoes ({}).",
                    dod.chars().take(10).collect::<String>(),
                    colors.len(),
                    if colors.is_empty() { "monochrome".to_string() } else { colors.join(", ") }
                )
            };
            let _ = vault.writer.execute(
                "UPDATE salvage_palettes SET lore = ?1 WHERE id = ?2",
                params![lore, salvage_id],
            );
            Ok((
                json!({ "salvage_id": salvage_id, "lore": lore, "cached": false }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        AiAction::GenerateTheme { prompt } => {
            let clean = prompt.trim();
            if clean.is_empty() {
                return Err(CoreError::Validation("theme prompt cannot be empty".into()));
            }
            let lower = clean.to_ascii_lowercase();
            let (accent, canvas, panel, is_light) = if lower.contains("light") || lower.contains("paper") {
                ("#0f6cbd", "#f5f4ef", "rgba(255, 255, 255, 0.88)", true)
            } else if lower.contains("cyber") || lower.contains("neon") {
                ("#e879f9", "#0b0914", "rgba(22, 16, 40, 0.84)", false)
            } else if lower.contains("forest") || lower.contains("emerald") {
                ("#34d399", "#091410", "rgba(15, 32, 25, 0.84)", false)
            } else if lower.contains("sunset") || lower.contains("amber") {
                ("#f59e0b", "#140e0b", "rgba(34, 22, 17, 0.84)", false)
            } else {
                ("#479ef5", "#111318", "rgba(28, 31, 38, 0.78)", false)
            };

            Ok((
                json!({
                    "name": format!("AI: {clean}"),
                    "prompt": clean,
                    "color_mode": if is_light { "light" } else { "dark" },
                    "tokens": {
                        "accentPrimary": accent,
                        "surfaceCanvas": canvas,
                        "surfacePanel": panel,
                    }
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        AiAction::CloudEnrichStart {
            max_images,
            max_tokens,
            detail_tier,
            upgrade_lower_tier,
        } => {
            let status = crate::ai::start_cloud_enrich_background(
                vault.vault_dir.clone(),
                max_images.unwrap_or(1000),
                max_tokens.unwrap_or(5_000_000),
                detail_tier.unwrap_or_else(|| "detailed_2x2".to_string()),
                upgrade_lower_tier.unwrap_or(false),
            )?;
            Ok((status, StateDelta::default(), vec![], None))
        }
        AiAction::CloudEnrichStop => {
            let status = crate::ai::stop_cloud_enrich_background();
            Ok((status, StateDelta::default(), vec![], None))
        }
    }
}
