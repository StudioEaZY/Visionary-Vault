-- Visionary Vault SQLite WAL + FTS5 Schema (v8)
-- Zero-sidecar, multi-root, Discussion #1022 compliant relational schema.

CREATE TABLE IF NOT EXISTS vault_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL,
    abs_path TEXT NOT NULL UNIQUE,
    watch_enabled INTEGER NOT NULL DEFAULT 1,
    shadow_enabled INTEGER NOT NULL DEFAULT 0,
    mirror_folders INTEGER NOT NULL DEFAULT 1,
    storage_policy TEXT NOT NULL DEFAULT 'reference',
    cloud_provider TEXT,
    ignore_globs TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'ok',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    root_id INTEGER REFERENCES roots(id) ON DELETE CASCADE,
    rel_path TEXT,
    filename TEXT NOT NULL,
    ext TEXT NOT NULL,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    file_mtime_ms INTEGER,
    quick_hash_blake3 TEXT,
    full_hash_blake3 TEXT,
    is_animated INTEGER NOT NULL DEFAULT 0,
    link_status TEXT NOT NULL DEFAULT 'ok',
    shadow_rel_path TEXT,
    shadow_mode TEXT NOT NULL DEFAULT 'none',
    original_missing_since TEXT,
    last_known_abs_path TEXT,
    ai_description TEXT,
    ocr_text TEXT NOT NULL DEFAULT '',
    source_external_id TEXT,
    created_at TEXT NOT NULL,
    modified_at TEXT NOT NULL,
    indexed_at TEXT NOT NULL,
    deletion_date TEXT,
    deletion_policy TEXT,
    UNIQUE(root_id, rel_path)
);

CREATE INDEX IF NOT EXISTS idx_entries_active_mod ON entries(deletion_date, modified_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_entries_active_created ON entries(deletion_date, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_entries_active_title ON entries(deletion_date, title COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_entries_active_size ON entries(deletion_date, size_bytes DESC, id);
CREATE INDEX IF NOT EXISTS idx_entries_active_ext ON entries(deletion_date, ext);
CREATE INDEX IF NOT EXISTS idx_entries_hash ON entries(quick_hash_blake3, size_bytes);
CREATE INDEX IF NOT EXISTS idx_entries_root_status ON entries(root_id, link_status);

CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
    entry_id UNINDEXED,
    title,
    filename,
    rel_path,
    note,
    tags_text,
    fields_text,
    links_text,
    tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
    icon TEXT NOT NULL DEFAULT 'folder',
    color TEXT,
    line_color TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    deletion_date TEXT,
    deletion_policy TEXT
);

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, sort_order, name);

CREATE TABLE IF NOT EXISTS entry_folders (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    PRIMARY KEY (entry_id, folder_id)
);

CREATE INDEX IF NOT EXISTS idx_entry_folders_folder ON entry_folders(folder_id, entry_id);

CREATE TABLE IF NOT EXISTS tag_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    slug TEXT NOT NULL UNIQUE,
    group_id TEXT REFERENCES tag_groups(id) ON DELETE SET NULL,
    color TEXT,
    icon TEXT,
    description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS tag_aliases (
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    alias TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (tag_id, alias)
);

CREATE TABLE IF NOT EXISTS tag_parents (
    child_tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    parent_tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (child_tag_id, parent_tag_id),
    CHECK(child_tag_id != parent_tag_id)
);

CREATE INDEX IF NOT EXISTS idx_tag_parents_parent ON tag_parents(parent_tag_id, child_tag_id);

CREATE TABLE IF NOT EXISTS entry_tags (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (entry_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_entry_tags_tag ON entry_tags(tag_id, entry_id);

CREATE TABLE IF NOT EXISTS relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_kind TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    predicate TEXT NOT NULL,
    object_kind TEXT NOT NULL,
    object_id TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    UNIQUE(subject_kind, subject_id, predicate, object_kind, object_id)
);

CREATE INDEX IF NOT EXISTS idx_relations_subject ON relations(subject_kind, subject_id);
CREATE INDEX IF NOT EXISTS idx_relations_object ON relations(object_kind, object_id);

CREATE TABLE IF NOT EXISTS field_defs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL,
    options_json TEXT NOT NULL DEFAULT '[]',
    searchable INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    default_hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS entry_field_visibility (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    field_def_id INTEGER NOT NULL REFERENCES field_defs(id) ON DELETE CASCADE,
    is_hidden INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (entry_id, field_def_id)
);

CREATE TABLE IF NOT EXISTS entry_fields (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    field_def_id INTEGER NOT NULL REFERENCES field_defs(id) ON DELETE CASCADE,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (entry_id, field_def_id)
);

CREATE TABLE IF NOT EXISTS entry_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_entry_links_entry ON entry_links(entry_id);

CREATE TABLE IF NOT EXISTS entry_palettes (
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    hex TEXT NOT NULL,
    r INTEGER NOT NULL,
    g INTEGER NOT NULL,
    b INTEGER NOT NULL,
    l REAL NOT NULL,
    a REAL NOT NULL,
    b_ok REAL NOT NULL,
    PRIMARY KEY (entry_id, rank)
);

CREATE INDEX IF NOT EXISTS idx_entry_palettes_oklab ON entry_palettes(l, a, b_ok, entry_id);

CREATE TABLE IF NOT EXISTS entry_comments (
    id TEXT PRIMARY KEY,
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    rect_x REAL NOT NULL,
    rect_y REAL NOT NULL,
    rect_w REAL NOT NULL,
    rect_h REAL NOT NULL,
    time_start_ms INTEGER,
    time_end_ms INTEGER,
    frame_index INTEGER,
    fps REAL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entry_comments_entry ON entry_comments(entry_id);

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

CREATE TABLE IF NOT EXISTS salvage_palettes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    date_of_death TEXT NOT NULL,
    cause_of_death TEXT NOT NULL,
    colors_json TEXT NOT NULL,
    source_entry_id INTEGER UNIQUE,
    lore TEXT
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS themes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tokens_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smart_folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'filter',
    color TEXT,
    filter_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS semantic_index_queue (
    entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    model_id TEXT,
    thumb_path TEXT,
    payload_hash TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_semantic_queue_status ON semantic_index_queue(status, updated_at);

CREATE VIRTUAL TABLE IF NOT EXISTS entries_trigram USING fts5(
    entry_id UNINDEXED,
    text,
    tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS heavy_thumb_queue (
    entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    pixel_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entry_visual_hashes (
    entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    pdq_hash BLOB NOT NULL,
    pdq_quality INTEGER NOT NULL DEFAULT 100,
    tile_dhashes BLOB NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entry_embeddings (
    entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    dim INTEGER NOT NULL,
    rabitq_bits BLOB NOT NULL,
    rabitq_norm REAL NOT NULL,
    rabitq_corr REAL NOT NULL,
    vec_int8 BLOB NOT NULL,
    vec_scale REAL NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entry_ai_knowledge (
    entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    summary TEXT NOT NULL DEFAULT '',
    keywords_json TEXT NOT NULL DEFAULT '[]',
    objects_json TEXT NOT NULL DEFAULT '[]',
    style_mood TEXT NOT NULL DEFAULT '',
    asset_type TEXT NOT NULL DEFAULT '',
    visible_text TEXT NOT NULL DEFAULT '',
    detail_tier TEXT NOT NULL DEFAULT 'fast_4x4',
    source TEXT NOT NULL DEFAULT 'local',
    model_id TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL DEFAULT 0.0,
    updated_at TEXT NOT NULL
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
);
