use rusqlite::params;
use serde_json::json;

use crate::db::{hex_to_rgb_oklab, normalize_hex, VaultDb};
use crate::fs_engine::resolve_entry_disk_path;
use crate::handlers::entries::ensure_entry_exists;
use crate::handlers::HandlerResult;
use crate::messages::{PaletteAction, SettingsAction, StateDelta};
use crate::CoreError;

pub fn handle_palette_action(db: &mut Option<VaultDb>, action: PaletteAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        PaletteAction::Set { entry_id, colors } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let tx = vault.writer.transaction()?;
            tx.execute(
                "DELETE FROM entry_palettes WHERE entry_id = ?1",
                params![entry_id],
            )?;
            let mut normalized = Vec::with_capacity(colors.len());
            for (idx, c) in colors.iter().enumerate() {
                let hex = normalize_hex(c)?;
                let (r, g, b, l, a, b_ok) = hex_to_rgb_oklab(&hex)?;
                tx.execute(
                    "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![entry_id, idx as i64, hex, r, g, b, l, a, b_ok],
                )?;
                normalized.push(hex);
            }
            tx.commit()?;
            Ok((
                json!({ "entry_id": entry_id, "palette": normalized }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        PaletteAction::Extract { entry_id } => {
            let (disk_path, ext, thumb_key) = resolve_entry_disk_path(vault, entry_id)?;
            let res = crate::media::generate_entry_thumbnail_and_palette(
                &disk_path,
                &ext,
                &vault.vault_dir,
                &thumb_key,
                320,
            )?;
            let tx = vault.writer.transaction()?;
            tx.execute(
                "DELETE FROM entry_palettes WHERE entry_id = ?1",
                params![entry_id],
            )?;
            for (idx, hex) in res.palette.iter().enumerate() {
                let (r, g, b, l, a, b_ok) = hex_to_rgb_oklab(hex)?;
                tx.execute(
                    "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![entry_id, idx as i64, hex, r, g, b, l, a, b_ok],
                )?;
            }
            if res.width > 0 && res.height > 0 {
                tx.execute(
                    "UPDATE entries SET width = ?1, height = ?2 WHERE id = ?3",
                    params![res.width as i64, res.height as i64, entry_id],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({
                    "entry_id": entry_id,
                    "palette": res.palette,
                    "thumb_written": res.thumb_written,
                    "width": res.width,
                    "height": res.height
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

pub fn handle_settings_action(db: &mut Option<VaultDb>, action: SettingsAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        SettingsAction::Set { key, value } => {
            if key.trim().is_empty() {
                return Err(CoreError::Validation("setting key cannot be empty".into()));
            }
            let clean_key = key.trim();
            if clean_key == crate::app_config::AI_CONFIG_KEY {
                crate::app_config::save_ai_config_value(&value)?;
                return Ok((
                    json!({ "key": clean_key, "value": value, "scope": "user" }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }
            if clean_key == crate::labs::LABS_CONFIG_KEY {
                let saved = crate::labs::save_labs_config_value(&value)?;
                return Ok((
                    json!({ "key": clean_key, "value": saved, "scope": "user" }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }
            if clean_key.starts_with("brain_tuning") && !cfg!(feature = "nightly") {
                return Err(CoreError::Validation(
                    "search tuning is only available in Visionary Vault Dev nightly builds".into(),
                ));
            }
            let raw = serde_json::to_string(&value)?;
            vault.writer.execute(
                "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                params![clean_key, raw],
            )?;
            Ok((
                json!({ "key": clean_key, "value": value }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SettingsAction::SaveTheme { id, name, tokens } => {
            let raw = serde_json::to_string(&tokens)?;
            vault.writer.execute(
                "INSERT INTO themes (id, name, tokens_json) VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, tokens_json = excluded.tokens_json",
                params![id.trim(), name.trim(), raw],
            )?;
            Ok((
                json!({ "id": id.trim(), "name": name.trim() }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SettingsAction::ImportTheme { json } => {
            let id = json
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| CoreError::Validation("theme json requires string 'id'".into()))?
                .to_string();
            let name = json
                .get("name")
                .and_then(|v| v.as_str())
                .ok_or_else(|| CoreError::Validation("theme json requires string 'name'".into()))?
                .to_string();
            let tokens = json
                .get("tokens")
                .or_else(|| json.get("colors"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            let raw = serde_json::to_string(&tokens)?;
            vault.writer.execute(
                "INSERT INTO themes (id, name, tokens_json) VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, tokens_json = excluded.tokens_json",
                params![id, name, raw],
            )?;
            Ok((
                json!({ "imported_theme_id": id, "name": name }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
    }
}
