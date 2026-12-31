use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use chrono::Utc;
use rusqlite::{params, Connection, OpenFlags};

use crate::CoreError;

static INITIALIZED_VAULT_DIRS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
static PERF_INDEXED_VAULT_DIRS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

fn ensure_perf_indexes_once(vault_dir: &Path, conn: &Connection) {
    let cache = PERF_INDEXED_VAULT_DIRS.get_or_init(|| Mutex::new(HashSet::new()));
    if let Ok(g) = cache.lock() {
        if g.contains(vault_dir) {
            return;
        }
    }
    let _ = ensure_perf_indexes(conn);
    if let Ok(mut g) = cache.lock() {
        g.insert(vault_dir.to_path_buf());
    }
}

fn ensure_perf_indexes(conn: &Connection) -> Result<(), CoreError> {
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_entries_active_created ON entries(deletion_date, created_at DESC, id);
         CREATE INDEX IF NOT EXISTS idx_entries_active_title ON entries(deletion_date, title COLLATE NOCASE, id);
         CREATE INDEX IF NOT EXISTS idx_entries_active_size ON entries(deletion_date, size_bytes DESC, id);
         CREATE INDEX IF NOT EXISTS idx_entry_palettes_oklab ON entry_palettes(l, a, b_ok, entry_id);
         CREATE TABLE IF NOT EXISTS asset_pipeline_state (
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            stage TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            source_sig TEXT NOT NULL DEFAULT '',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (entry_id, stage)
         );
         CREATE INDEX IF NOT EXISTS idx_pipeline_stage_status ON asset_pipeline_state(stage, status, entry_id);
         CREATE TABLE IF NOT EXISTS entry_video_frames (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            timestamp_ms INTEGER NOT NULL,
            model_id TEXT NOT NULL,
            dim INTEGER NOT NULL,
            rabitq_bits BLOB NOT NULL,
            rabitq_norm REAL NOT NULL,
            rabitq_corr REAL NOT NULL,
            vec_int8 BLOB NOT NULL,
            vec_scale REAL NOT NULL,
            pdq_hash BLOB,
            ocr_text TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            UNIQUE(entry_id, timestamp_ms, model_id)
         );
         CREATE INDEX IF NOT EXISTS idx_video_frames_entry ON entry_video_frames(entry_id);
         CREATE INDEX IF NOT EXISTS idx_video_frames_model_dim ON entry_video_frames(model_id, dim);
         CREATE TABLE IF NOT EXISTS canvas_boards (
            id TEXT PRIMARY KEY,
            folder_id TEXT UNIQUE REFERENCES folders(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            board_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL
         );",
    )?;
    Ok(())
}

fn ensure_vault_subdirs_once(vault_dir: &Path) -> Result<(), CoreError> {
    let cache = INITIALIZED_VAULT_DIRS.get_or_init(|| Mutex::new(HashSet::new()));
    if let Ok(g) = cache.lock() {
        if g.contains(vault_dir) {
            return Ok(());
        }
    }
    fs::create_dir_all(vault_dir.join("library").join("files"))?;
    fs::create_dir_all(vault_dir.join("library").join("clipboard"))?;
    fs::create_dir_all(vault_dir.join("library").join("thumbs"))?;
    fs::create_dir_all(vault_dir.join("snapshots"))?;
    fs::create_dir_all(vault_dir.join("backups"))?;
    fs::create_dir_all(vault_dir.join("shadow"))?;
    fs::create_dir_all(vault_dir.join("logs"))?;
    if let Ok(mut g) = cache.lock() {
        g.insert(vault_dir.to_path_buf());
    }
    Ok(())
}

const SCHEMA_SQL: &str = include_str!("schema.sql");
pub const SCHEMA_VERSION: &str = "11";
const USER_VERSION: i64 = 11;

pub struct VaultDb {
    pub vault_dir: PathBuf,
    pub db_path: PathBuf,
    pub writer: Connection,
    pub reader: Connection,
}

impl VaultDb {
    pub fn create(vault_dir: &Path, name: &str) -> Result<Self, CoreError> {
        if name.trim().is_empty() {
            return Err(CoreError::Validation("vault name cannot be empty".into()));
        }
        fs::create_dir_all(vault_dir)?;
        ensure_vault_subdirs_once(vault_dir)?;

        let db_path = vault_dir.join("vault.sqlite");
        if db_path.exists() {
            return Err(CoreError::Validation(format!(
                "vault already exists at {}",
                db_path.display()
            )));
        }

        let writer = open_writer(&db_path)?;
        writer.execute_batch(SCHEMA_SQL)?;
        apply_migrations(&writer)?;
        let _ = writer.execute_batch(&format!("PRAGMA user_version = {USER_VERSION};"));
        let now = now_iso();
        writer.execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('schema_version', ?1)",
            params![SCHEMA_VERSION],
        )?;
        writer.execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('storage_layout_version', '3')",
            [],
        )?;
        writer.execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_name', ?1)",
            params![name.trim()],
        )?;
        writer.execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('created_at', ?1)",
            params![now],
        )?;

        let reader = open_reader(&db_path)?;
        Ok(Self {
            vault_dir: vault_dir.to_path_buf(),
            db_path,
            writer,
            reader,
        })
    }

    pub fn open(vault_dir: &Path) -> Result<Self, CoreError> {
        let db_path = vault_dir.join("vault.sqlite");
        if !db_path.exists() {
            return Err(CoreError::NotFound(format!(
                "vault.sqlite not found in {}",
                vault_dir.display()
            )));
        }

        ensure_vault_subdirs_once(vault_dir)?;

        let writer = open_writer(&db_path)?;
        let cur_uv: i64 = writer
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap_or(0);
        if cur_uv < USER_VERSION {
            writer.execute_batch(SCHEMA_SQL)?;
            apply_migrations(&writer)?;
            let _ = writer.execute_batch(&format!("PRAGMA user_version = {USER_VERSION};"));
            let _ = writer.execute(
                "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('schema_version', ?1)",
                params![SCHEMA_VERSION],
            );
        }
        ensure_perf_indexes_once(vault_dir, &writer);
        let reader = open_reader(&db_path)?;

        Ok(Self {
            vault_dir: vault_dir.to_path_buf(),
            db_path,
            writer,
            reader,
        })
    }

    /// Opens a concurrent read-only WAL handle (`SQLITE_OPEN_READ_ONLY`) without acquiring any write lock.
    pub fn open_readonly(vault_dir: &Path) -> Result<Self, CoreError> {
        let db_path = vault_dir.join("vault.sqlite");
        if !db_path.exists() {
            return Err(CoreError::NotFound(format!(
                "vault.sqlite not found in {}",
                vault_dir.display()
            )));
        }
        let reader = open_reader(&db_path)?;
        let writer = open_reader(&db_path)?;
        Ok(Self {
            vault_dir: vault_dir.to_path_buf(),
            db_path,
            writer,
            reader,
        })
    }

    /// Opens a single lightweight read-only SQLite connection (used by the Tauri read pool
    /// so read queries do not pay for 2 connections + 10 PRAGMAs per request).
    pub fn open_single_reader(vault_dir: &Path) -> Result<Connection, CoreError> {
        let db_path = vault_dir.join("vault.sqlite");
        if !db_path.exists() {
            return Err(CoreError::NotFound(format!(
                "vault.sqlite not found in {}",
                vault_dir.display()
            )));
        }
        open_reader(&db_path)
    }

    /// Wraps a read-only `VaultDb` using a single connection opened via `open_readonly_fast`.
    /// Callers must only use `self.reader` (never `self.writer`) on this handle.
    pub fn open_readonly_fast(vault_dir: &Path) -> Result<Self, CoreError> {
        let db_path = vault_dir.join("vault.sqlite");
        if !db_path.exists() {
            return Err(CoreError::NotFound(format!(
                "vault.sqlite not found in {}",
                vault_dir.display()
            )));
        }
        let reader = open_reader(&db_path)?;
        let writer = Connection::open_in_memory()?;
        let _ = writer.execute_batch("PRAGMA cache_size = 10;");
        Ok(Self {
            vault_dir: vault_dir.to_path_buf(),
            db_path,
            writer,
            reader,
        })
    }

    pub fn backup(&self, dest_dir: Option<&Path>) -> Result<PathBuf, CoreError> {
        let target_dir = dest_dir
            .map(PathBuf::from)
            .unwrap_or_else(|| self.vault_dir.join("backups"));
        fs::create_dir_all(&target_dir)?;

        let stamp = Utc::now().format("%Y%m%d-%H%M%S-%3f");
        let dest_path = target_dir.join(format!("vault-{stamp}.sqlite"));
        let mut dst = Connection::open(&dest_path)?;
        let backup = rusqlite::backup::Backup::new(&self.writer, &mut dst)?;
        backup.run_to_completion(100, std::time::Duration::from_millis(5), None)?;
        Ok(dest_path)
    }

    pub fn vault_name(&self) -> Result<String, CoreError> {
        let name: String = self
            .reader
            .query_row(
                "SELECT value FROM vault_meta WHERE key = 'vault_name'",
                [],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| "Visionary Vault".to_string());
        Ok(name)
    }
}

fn open_writer(db_path: &Path) -> Result<Connection, CoreError> {
    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -4000;
         PRAGMA mmap_size = 16777216;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(conn)
}

fn open_reader(db_path: &Path) -> Result<Connection, CoreError> {
    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.execute_batch(
        "PRAGMA query_only = ON;
         PRAGMA foreign_keys = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -4000;
         PRAGMA mmap_size = 16777216;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(conn)
}

fn table_has_column(conn: &Connection, table: &str, col: &str) -> Result<bool, CoreError> {
    let sql = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&sql)?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(cols.iter().any(|c| c == col))
}

fn apply_migrations(conn: &Connection) -> Result<(), CoreError> {
    if !table_has_column(conn, "roots", "shadow_enabled")? {
        conn.execute_batch("ALTER TABLE roots ADD COLUMN shadow_enabled INTEGER NOT NULL DEFAULT 0;")?;
    }
    if !table_has_column(conn, "roots", "mirror_folders")? {
        conn.execute_batch("ALTER TABLE roots ADD COLUMN mirror_folders INTEGER NOT NULL DEFAULT 1;")?;
    }
    if !table_has_column(conn, "entries", "shadow_rel_path")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN shadow_rel_path TEXT;")?;
    }
    if !table_has_column(conn, "entries", "shadow_mode")? {
        conn.execute_batch(
            "ALTER TABLE entries ADD COLUMN shadow_mode TEXT NOT NULL DEFAULT 'none';",
        )?;
    }
    if !table_has_column(conn, "entries", "original_missing_since")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN original_missing_since TEXT;")?;
    }
    if !table_has_column(conn, "entries", "source_external_id")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN source_external_id TEXT;")?;
    }
    if !table_has_column(conn, "entries", "last_known_abs_path")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN last_known_abs_path TEXT;")?;
    }
    if !table_has_column(conn, "entries", "ai_description")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN ai_description TEXT;")?;
    }
    if !table_has_column(conn, "entries", "ocr_text")? {
        conn.execute_batch("ALTER TABLE entries ADD COLUMN ocr_text TEXT NOT NULL DEFAULT '';")?;
    }
    if !table_has_column(conn, "salvage_palettes", "lore")? {
        conn.execute_batch("ALTER TABLE salvage_palettes ADD COLUMN lore TEXT;")?;
    }
    if !table_has_column(conn, "entry_comments", "time_start_ms")? {
        conn.execute_batch("ALTER TABLE entry_comments ADD COLUMN time_start_ms INTEGER;")?;
    }
    if !table_has_column(conn, "entry_comments", "time_end_ms")? {
        conn.execute_batch("ALTER TABLE entry_comments ADD COLUMN time_end_ms INTEGER;")?;
    }
    if !table_has_column(conn, "entry_comments", "frame_index")? {
        conn.execute_batch("ALTER TABLE entry_comments ADD COLUMN frame_index INTEGER;")?;
    }
    if !table_has_column(conn, "entry_comments", "fps")? {
        conn.execute_batch("ALTER TABLE entry_comments ADD COLUMN fps REAL;")?;
    }
    if !table_has_column(conn, "field_defs", "default_hidden")? {
        conn.execute_batch("ALTER TABLE field_defs ADD COLUMN default_hidden INTEGER NOT NULL DEFAULT 0;")?;
    }
    if !table_has_column(conn, "entry_ai_knowledge", "source_hash")? {
        conn.execute_batch("ALTER TABLE entry_ai_knowledge ADD COLUMN source_hash TEXT;")?;
    }
    if !table_has_column(conn, "roots", "storage_policy")? {
        conn.execute_batch(
            "ALTER TABLE roots ADD COLUMN storage_policy TEXT NOT NULL DEFAULT 'reference';",
        )?;
        conn.execute_batch(
            "UPDATE roots SET storage_policy = 'shadow_guard' WHERE shadow_enabled = 1;",
        )?;
    }
    if !table_has_column(conn, "roots", "cloud_provider")? {
        conn.execute_batch("ALTER TABLE roots ADD COLUMN cloud_provider TEXT;")?;
    }
    if !table_has_column(conn, "entry_ai_knowledge", "asset_type")? {
        conn.execute_batch(
            "ALTER TABLE entry_ai_knowledge ADD COLUMN asset_type TEXT NOT NULL DEFAULT '';",
        )?;
    }
    if !table_has_column(conn, "entry_ai_knowledge", "visible_text")? {
        conn.execute_batch(
            "ALTER TABLE entry_ai_knowledge ADD COLUMN visible_text TEXT NOT NULL DEFAULT '';",
        )?;
    }
    if !table_has_column(conn, "entry_ai_knowledge", "detail_tier")? {
        conn.execute_batch(
            "ALTER TABLE entry_ai_knowledge ADD COLUMN detail_tier TEXT NOT NULL DEFAULT 'fast_4x4';",
        )?;
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS entry_field_visibility (
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            field_def_id INTEGER NOT NULL REFERENCES field_defs(id) ON DELETE CASCADE,
            is_hidden INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY (entry_id, field_def_id)
         );
         CREATE INDEX IF NOT EXISTS idx_entries_source_external_id ON entries(source_external_id);
         CREATE INDEX IF NOT EXISTS idx_entries_shadow_missing ON entries(link_status, shadow_rel_path);
         CREATE INDEX IF NOT EXISTS idx_entries_dup_hash ON entries(quick_hash_blake3, size_bytes);
         CREATE INDEX IF NOT EXISTS idx_entries_active_created ON entries(deletion_date, created_at DESC, id);
         CREATE INDEX IF NOT EXISTS idx_entries_active_title ON entries(deletion_date, title COLLATE NOCASE, id);
         CREATE INDEX IF NOT EXISTS idx_entries_active_size ON entries(deletion_date, size_bytes DESC, id);
         CREATE INDEX IF NOT EXISTS idx_entry_palettes_oklab ON entry_palettes(l, a, b_ok, entry_id);
         CREATE TABLE IF NOT EXISTS entry_annotations (
            id TEXT PRIMARY KEY,
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            kind TEXT NOT NULL DEFAULT 'region_note',
            text TEXT NOT NULL DEFAULT '',
            geometry_json TEXT NOT NULL DEFAULT '{}',
            style_json TEXT NOT NULL DEFAULT '{}',
            time_start_ms INTEGER,
            time_end_ms INTEGER,
            frame_index INTEGER,
            frame_end INTEGER,
            fps REAL,
            page_index INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_entry_annotations_entry ON entry_annotations(entry_id);
         CREATE TABLE IF NOT EXISTS entry_external_metadata (
            entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
            exif_json TEXT NOT NULL DEFAULT '{}',
            xmp_json TEXT NOT NULL DEFAULT '{}',
            source_hash TEXT,
            extracted_at TEXT,
            error TEXT
         );
         CREATE TABLE IF NOT EXISTS shadow_conflicts (
            entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
            reason TEXT NOT NULL,
            details_json TEXT NOT NULL DEFAULT '{}',
            detected_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS deletion_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            root_id INTEGER REFERENCES roots(id) ON DELETE SET NULL,
            reason TEXT NOT NULL DEFAULT 'external_mass_delete',
            status TEXT NOT NULL DEFAULT 'pending',
            resolution TEXT,
            created_at TEXT NOT NULL,
            resolved_at TEXT
         );
         CREATE TABLE IF NOT EXISTS deletion_review_entries (
            review_id INTEGER NOT NULL REFERENCES deletion_reviews(id) ON DELETE CASCADE,
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            original_path TEXT,
            PRIMARY KEY (review_id, entry_id)
         );
         CREATE TABLE IF NOT EXISTS asset_pipeline_state (
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            stage TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            source_sig TEXT NOT NULL DEFAULT '',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (entry_id, stage)
         );
         CREATE INDEX IF NOT EXISTS idx_pipeline_stage_status ON asset_pipeline_state(stage, status, entry_id);
         CREATE TABLE IF NOT EXISTS entry_video_frames (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            timestamp_ms INTEGER NOT NULL,
            model_id TEXT NOT NULL,
            dim INTEGER NOT NULL,
            rabitq_bits BLOB NOT NULL,
            rabitq_norm REAL NOT NULL,
            rabitq_corr REAL NOT NULL,
            vec_int8 BLOB NOT NULL,
            vec_scale REAL NOT NULL,
            pdq_hash BLOB,
            ocr_text TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            UNIQUE(entry_id, timestamp_ms, model_id)
         );
         CREATE INDEX IF NOT EXISTS idx_video_frames_entry ON entry_video_frames(entry_id);
         CREATE INDEX IF NOT EXISTS idx_video_frames_model_dim ON entry_video_frames(model_id, dim);
         CREATE TABLE IF NOT EXISTS canvas_boards (
            id TEXT PRIMARY KEY,
            folder_id TEXT UNIQUE REFERENCES folders(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            board_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL
         );",
    )?;
    conn.execute_batch(
        "INSERT OR IGNORE INTO entry_annotations (
            id, entry_id, kind, text, geometry_json, style_json,
            time_start_ms, time_end_ms, frame_index, fps, created_at, updated_at
         )
         SELECT id, entry_id, 'region_note', text,
                json_object('x', rect_x, 'y', rect_y, 'w', rect_w, 'h', rect_h),
                '{}', time_start_ms, time_end_ms, frame_index, fps, created_at, created_at
         FROM entry_comments;",
    )?;
    Ok(())
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Rebuilds `entries_fts` and `entries_trigram` rows for `entry_id`, including direct tags,
/// transitive parent tags, tag aliases, searchable custom field values, links, OCR, and AI knowledge.
pub fn refresh_entry_fts(conn: &Connection, entry_id: i64) -> Result<(), CoreError> {
    refresh_entry_fts_inner(conn, entry_id)
}

/// Rebuilds `entries_fts` and `entries_trigram` for many entries inside a single transaction,
/// eliminating per-entry autocommit overhead and `ChainLimitExceeded(512)` stalls.
pub fn refresh_entries_fts_batch(conn: &Connection, entry_ids: &[i64]) -> Result<(), CoreError> {
    if entry_ids.is_empty() {
        return Ok(());
    }
    let mut seen = std::collections::HashSet::with_capacity(entry_ids.len());
    let unique: Vec<i64> = entry_ids.iter().copied().filter(|id| seen.insert(*id)).collect();
    let in_tx = !conn.is_autocommit();
    if !in_tx {
        conn.execute_batch("BEGIN IMMEDIATE;")?;
    }
    let res = (|| -> Result<(), CoreError> {
        for eid in unique {
            refresh_entry_fts_inner(conn, eid)?;
        }
        Ok(())
    })();
    if !in_tx {
        match res {
            Ok(()) => conn.execute_batch("COMMIT;")?,
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK;");
                return Err(e);
            }
        }
    } else {
        res?;
    }
    Ok(())
}

fn refresh_entry_fts_inner(conn: &Connection, entry_id: i64) -> Result<(), CoreError> {
    // Prefer O(log N) rowid delete; fall back to UNINDEXED entry_id only for legacy pre-v6 rows.
    let del_fts = conn.execute("DELETE FROM entries_fts WHERE rowid = ?1", params![entry_id])?;
    if del_fts == 0 {
        let _ = conn.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![entry_id]);
    }
    let del_tri = conn
        .execute("DELETE FROM entries_trigram WHERE rowid = ?1", params![entry_id])
        .unwrap_or(0);
    if del_tri == 0 {
        let _ = conn.execute("DELETE FROM entries_trigram WHERE entry_id = ?1", params![entry_id]);
    }

    let entry_row: Option<(String, String, Option<String>, String, String, String)> = conn
        .query_row(
            "SELECT title, filename, rel_path, note, COALESCE(ocr_text, ''), COALESCE(ai_description, '') FROM entries WHERE id = ?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();

    let Some((title, filename, rel_path, note, ocr_text, ai_desc)) = entry_row else {
        return Ok(());
    };

    let ai_row: Option<(String, String, String, String, String, String)> = conn
        .query_row(
            "SELECT summary, keywords_json, objects_json, style_mood,
                    COALESCE(asset_type, ''), COALESCE(visible_text, '')
             FROM entry_ai_knowledge WHERE entry_id = ?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();
    let ai_knowledge_blob = if let Some((summary, kw_json, obj_json, style_mood, asset_type, visible_text)) = ai_row {
        let kw = serde_json::from_str::<Vec<String>>(&kw_json)
            .unwrap_or_default()
            .join(" ");
        let obj = serde_json::from_str::<Vec<String>>(&obj_json)
            .unwrap_or_default()
            .join(" ");
        format!("{asset_type} {visible_text} {summary} {kw} {obj} {style_mood}")
    } else {
        ai_desc
    };

    let mut tags_stmt = conn.prepare_cached(
        "WITH RECURSIVE ancestor_tags(tid) AS (
             SELECT tag_id FROM entry_tags WHERE entry_id = ?1
             UNION
             SELECT tp.parent_tag_id
             FROM tag_parents tp
             JOIN ancestor_tags at ON tp.child_tag_id = at.tid
         )
         SELECT DISTINCT t.name
         FROM tags t
         JOIN ancestor_tags at ON t.id = at.tid
         UNION
         SELECT DISTINCT ta.alias
         FROM tag_aliases ta
         JOIN ancestor_tags at ON ta.tag_id = at.tid",
    )?;
    let tag_terms: Vec<String> = tags_stmt
        .query_map(params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut fields_stmt = conn.prepare_cached(
        "SELECT fd.label, ef.value_json
         FROM entry_fields ef
         JOIN field_defs fd ON fd.id = ef.field_def_id
         WHERE ef.entry_id = ?1 AND fd.searchable = 1",
    )?;
    let field_terms: Vec<String> = fields_stmt
        .query_map(params![entry_id], |r| {
            let label: String = r.get(0)?;
            let raw_val: String = r.get(1)?;
            let val = serde_json::from_str::<serde_json::Value>(&raw_val)
                .ok()
                .map(|v| match v {
                    serde_json::Value::String(s) => s,
                    other => other.to_string(),
                })
                .unwrap_or(raw_val);
            Ok(format!("{label} {val}"))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut links_stmt =
        conn.prepare_cached("SELECT url, label FROM entry_links WHERE entry_id = ?1")?;
    let link_terms: Vec<String> = links_stmt
        .query_map(params![entry_id], |r| {
            let url: String = r.get(0)?;
            let label: String = r.get(1)?;
            Ok(format!("{label} {url}"))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let rel_str = rel_path.unwrap_or_default();
    let tags_joined = tag_terms.join(" ");
    let fields_joined = field_terms.join(" ");
    let links_joined = link_terms.join(" ");
    let mut note_parts = Vec::with_capacity(3);
    if !note.trim().is_empty() {
        note_parts.push(note.as_str());
    }
    if !ocr_text.trim().is_empty() {
        note_parts.push(ocr_text.as_str());
    }
    if !ai_knowledge_blob.trim().is_empty() {
        note_parts.push(ai_knowledge_blob.as_str());
    }
    let combined_note = note_parts.join("\n");

    conn.execute(
        "INSERT INTO entries_fts (rowid, entry_id, title, filename, rel_path, note, tags_text, fields_text, links_text)
         VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            entry_id,
            title,
            filename,
            rel_str,
            combined_note,
            tags_joined,
            fields_joined,
            links_joined,
        ],
    )?;
    let trigram_blob = format!(
        "{title} {filename} {rel_str} {combined_note} {tags_joined} {fields_joined} {links_joined}"
    );
    let _ = conn.execute(
        "INSERT INTO entries_trigram (rowid, entry_id, text) VALUES (?1, ?1, ?2)",
        params![entry_id, trigram_blob],
    );
    Ok(())
}

/// Converts `#RRGGBB` (or `#RGB`) into `(r, g, b, L, a, b_ok)` in perceptual OKLab color space.
pub fn hex_to_rgb_oklab(hex: &str) -> Result<(u8, u8, u8, f64, f64, f64), CoreError> {
    let raw = hex.trim().trim_start_matches('#');
    let (r, g, b) = if raw.len() == 3 {
        let chars: Vec<char> = raw.chars().collect();
        let expand = |c: char| -> Result<u8, CoreError> {
            let s = format!("{c}{c}");
            u8::from_str_radix(&s, 16)
                .map_err(|_| CoreError::Validation(format!("invalid hex color: {hex}")))
        };
        (expand(chars[0])?, expand(chars[1])?, expand(chars[2])?)
    } else if raw.len() == 6 {
        let parse_pair = |slice: &str| -> Result<u8, CoreError> {
            u8::from_str_radix(slice, 16)
                .map_err(|_| CoreError::Validation(format!("invalid hex color: {hex}")))
        };
        (
            parse_pair(&raw[0..2])?,
            parse_pair(&raw[2..4])?,
            parse_pair(&raw[4..6])?,
        )
    } else {
        return Err(CoreError::Validation(format!("invalid hex color: {hex}")));
    };

    let srgb_to_linear = |c: u8| -> f64 {
        let v = (c as f64) / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };

    let lr = srgb_to_linear(r);
    let lg = srgb_to_linear(g);
    let lb = srgb_to_linear(b);

    let l_ = (0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb).cbrt();
    let m_ = (0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb).cbrt();
    let s_ = (0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb).cbrt();

    let l_ok = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
    let a_ok = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
    let b_ok = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

    Ok((r, g, b, l_ok, a_ok, b_ok))
}

pub fn normalize_hex(hex: &str) -> Result<String, CoreError> {
    let (r, g, b, _, _, _) = hex_to_rgb_oklab(hex)?;
    Ok(format!("#{r:02x}{g:02x}{b:02x}"))
}

pub fn slugify_tag(name: &str) -> String {
    let mut slug = String::with_capacity(name.len());
    let mut prev_dash = false;
    for ch in name.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    slug.trim_matches('-').to_string()
}
