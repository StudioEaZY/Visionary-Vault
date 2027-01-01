use schemars::{schema_for, JsonSchema};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::CoreError;

/// Top-level write/mutation message processed by the central sequential `Dispatcher`.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "domain", content = "action", rename_all = "snake_case")]
pub enum VaultMessage {
    Vault(VaultAction),
    Root(RootAction),
    Entry(EntryAction),
    Folder(FolderAction),
    SmartFolder(SmartFolderAction),
    Tag(TagAction),
    Relation(RelationAction),
    Field(FieldAction),
    Palette(PaletteAction),
    Trash(TrashAction),
    Salvage(SalvageAction),
    Snapshot(SnapshotAction),
    Clipboard(ClipboardAction),
    Settings(SettingsAction),
    History(HistoryAction),
    Shadow(ShadowAction),
    Eagle(EagleAction),
    Semantic(SemanticAction),
    Ai(AiAction),
    Canvas(CanvasAction),
    #[serde(skip)]
    Internal(InternalAction),
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum CanvasAction {
    Create {
        name: String,
        #[serde(default)]
        entry_ids: Vec<i64>,
    },
    SaveState {
        board_id: String,
        board_json: Value,
    },
    AddEntries {
        board_id: String,
        entry_ids: Vec<i64>,
        #[serde(default)]
        drop_x: Option<f64>,
        #[serde(default)]
        drop_y: Option<f64>,
    },
    RemoveEntries {
        board_id: String,
        entry_ids: Vec<i64>,
    },
    Rename {
        board_id: String,
        name: String,
    },
    Delete {
        board_id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum CanvasQuery {
    List,
    Get { board_id: String },
    GetByFolder { folder_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum VaultAction {
    Ping { echo: Option<String> },
    Create { vault_dir: String, name: String },
    Open { vault_dir: String },
    Rename { vault_dir: String, new_name: String },
    Backup { dest_dir: Option<String> },
    Delete { vault_dir: String },
    Leave {
        #[serde(default)]
        vault_dir: Option<String>,
        #[serde(default = "default_true")]
        purge_app_data: bool,
        confirm: String,
    },
    SetMassDeletionScheduler { enabled: bool },
    ImportPaths {
        paths: Vec<String>,
        #[serde(default)]
        policy: Option<String>,
    },
    ProvisionGallery {
        vault_dir: String,
        name: String,
        #[serde(default)]
        roots: Vec<GalleryRootSpec>,
    },
    ResolveGalleryConflict {
        entry_id: i64,
        resolution: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct GalleryRootSpec {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum RootAction {
    Add {
        label: String,
        abs_path: String,
        #[serde(default = "default_true")]
        watch_enabled: bool,
        #[serde(default)]
        shadow_enabled: bool,
        #[serde(default = "default_true")]
        mirror_folders: bool,
    },
    Update {
        root_id: i64,
        label: Option<String>,
        watch_enabled: Option<bool>,
        #[serde(default)]
        shadow_enabled: Option<bool>,
        #[serde(default)]
        mirror_folders: Option<bool>,
    },
    Remove { root_id: i64 },
    Scan { root_id: Option<i64> },
    RelinkApply { entry_id: i64, new_root_id: i64, new_rel_path: String },
    RelinkAutoBatch {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        min_confidence: Option<String>,
    },
    RelinkManualFile {
        entry_id: i64,
        abs_path: String,
    },
    RelinkRemapPrefix {
        old_prefix: String,
        new_prefix: String,
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        dry_run: bool,
    },
    RelinkPurgeMissing {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        mode: Option<String>,
    },
    UpdateRules {
        root_id: i64,
        ignore_globs: Vec<String>,
    },
}

fn default_true() -> bool { true }
fn default_limit() -> u32 { 100 }
fn default_depth() -> u8 { 2 }
fn default_eagle_port_mode() -> String { "hardlink_shadow".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum EntryAction {
    CreateVirtual { title: String, file_type: String, note: Option<String>, #[serde(default)] folder_ids: Vec<String> },
    UpdateMeta { entry_id: i64, title: Option<String>, note: Option<String> },
    RenameOnDisk { entry_id: i64, new_filename: String },
    SetLinks { entry_id: i64, links: Vec<String> },
    AddComment {
        entry_id: i64,
        text: String,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        #[serde(default)]
        time_start_ms: Option<i64>,
        #[serde(default)]
        time_end_ms: Option<i64>,
        #[serde(default)]
        frame_index: Option<i64>,
        #[serde(default)]
        fps: Option<f64>,
    },
    DeleteComment { entry_id: i64, comment_id: String },
    AddAnnotation {
        entry_id: i64,
        kind: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        geometry: Value,
        #[serde(default)]
        style: Value,
        #[serde(default)]
        time_start_ms: Option<i64>,
        #[serde(default)]
        time_end_ms: Option<i64>,
        #[serde(default)]
        frame_index: Option<i64>,
        #[serde(default)]
        frame_end: Option<i64>,
        #[serde(default)]
        fps: Option<f64>,
        #[serde(default)]
        page_index: Option<i64>,
    },
    UpdateAnnotation {
        entry_id: i64,
        annotation_id: String,
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        geometry: Option<Value>,
        #[serde(default)]
        style: Option<Value>,
        #[serde(default)]
        time_start_ms: Option<i64>,
        #[serde(default)]
        time_end_ms: Option<i64>,
        #[serde(default)]
        clear_time_end: bool,
        #[serde(default)]
        frame_index: Option<i64>,
        #[serde(default)]
        frame_end: Option<i64>,
        #[serde(default)]
        fps: Option<f64>,
        #[serde(default)]
        page_index: Option<i64>,
    },
    DeleteAnnotation { entry_id: i64, annotation_id: String },
    ExtractExternalMetadata { entry_id: i64 },
    HydrateCloud { entry_id: i64 },
    ResolveDeletionReview {
        review_id: i64,
        resolution: String,
        #[serde(default)]
        confirm: Option<String>,
    },
    Duplicate {
        entry_ids: Vec<i64>,
        #[serde(default)]
        folder_override: Option<Vec<String>>,
    },
    RegenThumbs {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        exts: Vec<String>,
        #[serde(default)]
        force: bool,
    },
    RunOcr {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        limit: Option<u32>,
    },
    RefreshPalettes {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        force: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum FolderAction {
    Create { name: String, parent_id: Option<String> },
    EnsurePath {
        path: String,
        #[serde(default)]
        entry_ids: Vec<i64>,
    },
    EmmetApply { expr: String, parent_id: Option<String>, #[serde(default)] assign_entry_ids: Vec<i64> },
    Rename { folder_id: String, name: String },
    Move { folder_id: String, new_parent_id: Option<String> },
    Customize { folder_id: String, icon: Option<String>, color: Option<String>, line_color: Option<String> },
    AssignEntries { folder_id: String, entry_ids: Vec<i64> },
    UnassignEntries { folder_id: String, entry_ids: Vec<i64> },
    UnassignAllEntries { entry_ids: Vec<i64> },
    Duplicate {
        folder_ids: Vec<String>,
        #[serde(default)]
        target_parent_id: Option<String>,
    },
    ApplyAssignments {
        entry_ids: Vec<i64>,
        #[serde(default)]
        add_folder_ids: Vec<String>,
        #[serde(default)]
        remove_folder_ids: Vec<String>,
    },
    MoveEntries {
        entry_ids: Vec<i64>,
        #[serde(default)]
        from_folder_id: Option<String>,
        to_folder_id: String,
    },
    Reorder {
        parent_id: Option<String>,
        ordered_ids: Vec<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum TagAction {
    Create { name: String, group_id: Option<String>, color: Option<String> },
    Update { tag_id: i64, name: Option<String>, color: Option<String>, #[serde(default)] group_id: Option<String>, description: Option<String>, #[serde(default)] aliases: Option<Vec<String>> },
    Delete { tag_id: i64 },
    Merge { source_tag_id: i64, target_tag_id: i64 },
    Assign { entry_ids: Vec<i64>, tag_ids: Vec<i64> },
    Unassign { entry_ids: Vec<i64>, tag_ids: Vec<i64> },
    ClearEntries { entry_ids: Vec<i64> },
    CreateGroup { name: String, color: String },
    UpdateGroup { group_id: String, name: Option<String>, color: Option<String> },
    LinkParent { child_tag_id: i64, parent_tag_id: i64 },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum RelationAction {
    Add {
        subject_kind: String,
        subject_id: String,
        predicate: String,
        object_kind: String,
        object_id: String,
        #[serde(default)]
        metadata_json: Option<Value>,
    },
    AddBatch {
        subject_ids: Vec<i64>,
        predicate: String,
        object_ids: Vec<i64>,
        #[serde(default)]
        metadata_json: Option<Value>,
    },
    ChainSequence {
        entry_ids: Vec<i64>,
        #[serde(default)]
        label: Option<String>,
        #[serde(default)]
        replace_existing: Option<bool>,
    },
    Remove { relation_id: i64 },
    PortImplicit {
        #[serde(default)]
        entry_id: Option<i64>,
        #[serde(default)]
        limit: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum FieldAction {
    Define {
        key: String,
        label: String,
        field_type: String,
        #[serde(default)]
        options: Vec<String>,
        #[serde(default = "default_true")]
        searchable: bool,
        #[serde(default)]
        scope: Option<String>,
        #[serde(default)]
        entry_ids: Vec<i64>,
    },
    Update { field_id: i64, label: Option<String>, options: Option<Vec<String>> },
    Delete { field_id: i64 },
    SetValue { entry_id: i64, field_id: i64, value: Value },
    SetVisibility {
        entry_ids: Vec<i64>,
        field_def_id: i64,
        hidden: bool,
    },
    ImportSchema {
        schema_json: Value,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum PaletteAction {
    Extract { entry_id: i64 },
    Set { entry_id: i64, colors: Vec<String> },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum TrashAction {
    SoftDeleteEntries {
        entry_ids: Vec<i64>,
        policy: String,
        #[serde(default)]
        trash_mode: Option<String>,
    },
    SoftDeleteFolder { folder_id: String, policy: String },
    Restore {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        folder_ids: Vec<String>,
        #[serde(default)]
        restore_contents: Option<bool>,
    },
    SetPolicy { #[serde(default)] entry_ids: Vec<i64>, #[serde(default)] folder_ids: Vec<String>, policy: String },
    Purge { #[serde(default)] entry_ids: Vec<i64>, #[serde(default)] folder_ids: Vec<String> },
    RecycleNow {
        #[serde(default)]
        entry_ids: Vec<i64>,
    },
    SweepExpired,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SalvageAction {
    RestorePalette { salvage_id: i64 },
    Delete { salvage_id: i64 },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SnapshotFormat {
    Jsonl,
    Turtle,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SnapshotAction {
    Export { format: SnapshotFormat, out_path: Option<String> },
    Import {
        format: SnapshotFormat,
        in_path: String,
        #[serde(default)]
        mode: Option<String>,
        #[serde(default)]
        dry_run: bool,
    },
    GitSync {
        repo_dir: String,
        #[serde(default)]
        remote_url: Option<String>,
        #[serde(default)]
        message: Option<String>,
    },
    CloudBackup { folder: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum ClipboardAction {
    IngestSmart {
        text: Option<String>,
        html: Option<String>,
        selected_entry_ids: Vec<i64>,
        #[serde(default)]
        image_base64: Option<String>,
        #[serde(default)]
        image_ext: Option<String>,
        #[serde(default)]
        folder_id: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum AiQuery {
    Status,
    TestProvider {
        provider_id: String,
        #[serde(default)]
        base_url: Option<String>,
        #[serde(default)]
        api_key_ref: Option<String>,
        #[serde(default)]
        models_path: Option<String>,
    },
    ListModels { provider_id: String },
    DescribeEntry {
        entry_id: i64,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
        #[serde(default)]
        force: bool,
    },
    DescribeBatch {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        detail_tier: Option<String>,
        #[serde(default)]
        force: bool,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    OrganizeBatch {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    SuggestTags {
        entry_id: i64,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    SuggestFolders {
        entry_id: i64,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    SalvageLore {
        salvage_id: i64,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
        #[serde(default)]
        force: bool,
    },
    GenerateTheme {
        prompt: String,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    EmmetFromPrompt {
        prompt: String,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    TranslateLocale {
        locale: String,
        locale_label: String,
        messages: std::collections::BTreeMap<String, String>,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
    },
    CloudEnrichEstimate {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        max_images: Option<u32>,
        #[serde(default)]
        only_sparse: Option<bool>,
        #[serde(default)]
        detail_tier: Option<String>,
        #[serde(default)]
        upgrade_lower_tier: Option<bool>,
    },
    CloudEnrichBatch {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        max_images: Option<u32>,
        #[serde(default)]
        max_tokens: Option<u32>,
        #[serde(default)]
        only_sparse: Option<bool>,
        #[serde(default)]
        provider_id: Option<String>,
        #[serde(default)]
        model: Option<String>,
        #[serde(default)]
        detail_tier: Option<String>,
        #[serde(default)]
        upgrade_lower_tier: Option<bool>,
        #[serde(default)]
        max_sheets: Option<u32>,
    },
}

/// AI actions dispatched through the central sequential `Dispatcher`.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum AiAction {
    DescribeEntry { entry_id: i64 },
    SuggestTags { entry_id: i64 },
    SuggestFolders { entry_id: i64 },
    SalvageLore { salvage_id: i64 },
    GenerateTheme { prompt: String },
    CloudEnrichStart {
        #[serde(default)]
        max_images: Option<u32>,
        #[serde(default)]
        max_tokens: Option<u32>,
        #[serde(default)]
        detail_tier: Option<String>,
        #[serde(default)]
        upgrade_lower_tier: Option<bool>,
    },
    CloudEnrichStop,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SettingsAction {
    Set { key: String, value: Value },
    SaveTheme { id: String, name: String, tokens: Value },
    ImportTheme { json: Value },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum HistoryAction {
    Undo,
    Redo,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum ShadowAction {
    EnableRoot { root_id: i64, enabled: bool },
    Reconcile,
    ResolveBatch {
        entry_ids: Vec<i64>,
        resolution: String,
        #[serde(default)]
        policy: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SmartFolderAction {
    Create {
        name: String,
        #[serde(default)]
        icon: Option<String>,
        #[serde(default)]
        color: Option<String>,
        filter_json: Value,
    },
    Update {
        id: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        icon: Option<String>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        filter_json: Option<Value>,
    },
    Delete {
        id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SemanticAckItem {
    pub entry_id: i64,
    pub status: String,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SemanticEmbeddingItem {
    pub entry_id: i64,
    pub vector: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SemanticAction {
    EnqueueDirty {
        #[serde(default)]
        entry_ids: Vec<i64>,
        #[serde(default)]
        force: bool,
        #[serde(default)]
        model_id: Option<String>,
    },
    AckBatch {
        items: Vec<SemanticAckItem>,
        #[serde(default)]
        model_id: Option<String>,
    },
    DownloadModel {
        #[serde(default)]
        pack_id: Option<String>,
    },
    RemoveModel {
        #[serde(default)]
        pack_id: Option<String>,
    },
    IndexStart {
        #[serde(default)]
        batch_size: Option<u32>,
        #[serde(default)]
        model_id: Option<String>,
        #[serde(default)]
        ram_preset: Option<String>,
    },
    IndexPause,
    ReindexAll {
        #[serde(default)]
        include_visual_hashes: Option<bool>,
    },
    GlobalReindex {
        #[serde(default)]
        force: Option<bool>,
        #[serde(default)]
        include_visual_hashes: Option<bool>,
        #[serde(default)]
        clear_cloud_ai: Option<bool>,
    },
    RetryFailed {
        #[serde(default)]
        stage: Option<String>,
    },
    ClearIndex {
        #[serde(default)]
        include_visual_hashes: Option<bool>,
    },
    FfmpegInstall,
    FfmpegAddToPath,
    ReindexVideoFrames,
    StoreEmbeddings {
        model_id: String,
        items: Vec<SemanticEmbeddingItem>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum EagleAction {
    Port {
        library_path: String,
        #[serde(default = "default_eagle_port_mode")]
        port_mode: String,
        #[serde(default)]
        excluded_folder_ids: Vec<String>,
        #[serde(default = "default_true")]
        include_trashed: bool,
    },
    CleanupExecute {
        library_path: String,
        confirm_token: String,
    },
}

/// Internal messages emitted by async workers back into the sequential dispatcher.
#[derive(Debug, Clone)]
pub enum InternalAction {
    PingTelemetryRecorded { echo: Option<String> },
    RefreshFts { entry_id: i64 },
    RefreshFtsBatch { entry_ids: Vec<i64> },
    BatchIndexed { root_id: i64, count: usize },
    ThumbReady { entry_id: i64 },
    PaletteReady { entry_id: i64 },
}

/// Concurrent read-only queries executed against the WAL read pool (never blocked by writes).
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "domain", content = "query", rename_all = "snake_case")]
pub enum VaultQuery {
    Vault(VaultQueryOp),
    Search(SearchQuery),
    Entry(EntryQuery),
    Folder(FolderQuery),
    SmartFolder(SmartFolderQuery),
    Tag(TagQuery),
    Relation(RelationQuery),
    Field(FieldQuery),
    Trash(TrashQuery),
    Salvage(SalvageQuery),
    Ai(AiQuery),
    Root(RootQuery),
    Snapshot(SnapshotQuery),
    Shadow(ShadowQuery),
    Eagle(EagleQuery),
    Semantic(SemanticQuery),
    Canvas(CanvasQuery),
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SmartFolderQuery {
    List,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SemanticQuery {
    QueueStatus,
    ModelStatus,
    DownloadProgress,
    FfmpegStatus,
    FailedItems {
        #[serde(default)]
        limit: Option<u32>,
    },
    StageFailedItems {
        #[serde(default)]
        stage: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
    NextBatch {
        #[serde(default)]
        batch_size: Option<u32>,
        #[serde(default)]
        model_id: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum VaultQueryOp {
    Stats,
    Info,
    OpsCatalog,
    Settings,
    Themes,
    Discover,
    CheckPaths {
        #[serde(default)]
        paths: Vec<String>,
    },
    ResolvePaths {
        #[serde(default)]
        paths: Vec<String>,
    },
    GalleryHygieneConflicts,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, JsonSchema)]
pub struct SearchWindowParams {
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub folder_ids: Vec<String>,
    #[serde(default)]
    pub include_subfolders: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub file_types: Vec<String>,
    #[serde(default)]
    pub color_hex: Option<String>,
    #[serde(default)]
    pub color_tolerance: Option<f64>,
    #[serde(default)]
    pub shape: Option<String>,
    #[serde(default)]
    pub min_width: Option<u32>,
    #[serde(default)]
    pub max_width: Option<u32>,
    #[serde(default)]
    pub min_height: Option<u32>,
    #[serde(default)]
    pub max_height: Option<u32>,
    #[serde(default)]
    pub min_size_bytes: Option<u64>,
    #[serde(default)]
    pub max_size_bytes: Option<u64>,
    #[serde(default)]
    pub has_note: Option<String>,
    #[serde(default)]
    pub has_links: Option<String>,
    #[serde(default)]
    pub has_comments: Option<String>,
    #[serde(default)]
    pub has_relations: Option<String>,
    #[serde(default)]
    pub special_view: Option<String>,
    #[serde(default)]
    pub sort_field: Option<String>,
    #[serde(default)]
    pub sort_order: Option<String>,
    #[serde(default)]
    pub sort_seed: Option<u64>,
    #[serde(default)]
    pub offset: u64,
    #[serde(default = "default_limit")]
    pub limit: u32,
    #[serde(default)]
    pub query_seq: u64,
    #[serde(default)]
    pub group_by: Option<String>,
    #[serde(default)]
    pub search_mode: Option<String>,
    #[serde(default)]
    pub skip_semantic: Option<bool>,
    #[serde(default)]
    pub custom_fields: Option<Vec<CustomFieldFilter>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct CustomFieldFilter {
    pub key: String,
    pub value: String,
    #[serde(default)]
    pub op: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SearchQuery {
    Window(Box<SearchWindowParams>),
    Facets,
    ReverseImage {
        #[serde(default)]
        entry_id: Option<i64>,
        #[serde(default)]
        image_path: Option<String>,
        #[serde(default)]
        image_base64: Option<String>,
        #[serde(default)]
        mode: Option<String>,
        #[serde(default)]
        limit: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum EntryQuery {
    GetDetail { entry_id: i64 },
    GetDetailsBatch { entry_ids: Vec<i64> },
    GetBatchCards { entry_ids: Vec<i64> },
    GetComments { entry_id: i64 },
    ListAnnotation { entry_id: i64 },
    PendingDeletionReviews,
    ArchivePreview { entry_id: i64 },
    PsdInspect { entry_id: i64 },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum FolderQuery {
    TreeWithCounts,
    EmmetPreview { expr: String },
    DeleteImpactPreview { folder_id: String },
    BatchAssignments { entry_ids: Vec<i64> },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum TagQuery {
    ListAll,
    ListGroups,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum RelationQuery {
    ListForSubject { subject_kind: String, subject_id: String },
    GetSequence { entry_id: i64 },
    GraphNeighborhood {
        center_kind: String,
        center_id: String,
        #[serde(default = "default_depth")]
        depth: u8,
        #[serde(default)]
        layers: Vec<String>,
    },
    GraphOverview {
        #[serde(default)]
        limit: Option<u32>,
        #[serde(default)]
        max_degree: Option<u32>,
        #[serde(default)]
        layers: Vec<String>,
    },
    DetectPortable {
        #[serde(default)]
        entry_id: Option<i64>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum FieldQuery {
    ListDefs,
    ExportSchema,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum TrashQuery {
    ListByPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SalvageQuery {
    ListWindow { #[serde(default)] offset: u64, #[serde(default = "default_limit")] limit: u32 },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum RootQuery {
    List,
    RelinkQueue,
    PreviewRules {
        root_id: i64,
        #[serde(default)]
        ignore_globs: Vec<String>,
        #[serde(default)]
        vault_rules: Option<Vec<String>>,
        #[serde(default)]
        limit: Option<usize>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum SnapshotQuery {
    Diff,
    CloudBundles { folder: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum ShadowQuery {
    CheckVolume { path: String },
    ReconcileQueue,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", content = "params", rename_all = "snake_case")]
pub enum EagleQuery {
    Inspect { library_path: String },
    CleanupAudit { library_path: String },
}

/// Lean (~120B) Gallery Card projection strictly used for 10k+ virtualized scrolling over IPC.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct EntryCardDto {
    pub id: i64,
    pub title: String,
    pub ext: String,
    pub w: u32,
    pub h: u32,
    pub is_animated: bool,
    pub thumb_key: String,
    pub size_bytes: u64,
    pub top_colors: Vec<String>,
    pub link_status: String,
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub modified_at: String,
    #[serde(default)]
    pub primary_folder_id: Option<String>,
    #[serde(default)]
    pub duplicate_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_timestamp_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_confidence: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct VaultStatsDto {
    pub engine_version: String,
    pub dispatch_model: String,
    pub processed_messages: u64,
    pub registered_ops: usize,
    pub vault_open: bool,
    pub vault_dir: Option<String>,
    pub total_entries: u64,
    pub total_roots: u64,
    pub total_tags: u64,
    pub total_folders: u64,
}

/// Compact delta patch returned by sequential dispatcher mutations to prevent full-vault reloads.
#[derive(Debug, Clone, Default, Serialize, Deserialize, JsonSchema)]
pub struct StateDelta {
    pub updated_entry_ids: Vec<i64>,
    pub removed_entry_ids: Vec<i64>,
    pub facets_dirty: bool,
    pub folders_dirty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct DispatchOutcome {
    pub message_seq: u64,
    pub chained_count: usize,
    pub delta: StateDelta,
    pub payload: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum OpKind {
    Message,
    Query,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct OpSpec {
    pub op: String,
    pub kind: OpKind,
    pub domain: String,
    pub action: String,
    pub description: String,
    pub params_schema: Value,
}

#[derive(Debug, Clone)]
pub enum ParsedOp {
    Message(VaultMessage),
    Query(VaultQuery),
}

fn spec(op: &str, kind: OpKind, description: &str, params_schema: Value) -> OpSpec {
    let mut parts = op.splitn(2, '.');
    let domain = parts.next().unwrap_or("").to_string();
    let action = parts.next().unwrap_or("").to_string();
    OpSpec {
        op: op.to_string(),
        kind,
        domain,
        action,
        description: description.to_string(),
        params_schema,
    }
}

/// Returns the 1:1 edge projection catalog for CLI, MCP, and AWE CommandRegistry.
pub fn op_catalog() -> Vec<OpSpec> {
    let msg_schema = serde_json::to_value(schema_for!(VaultMessage)).unwrap_or(Value::Null);
    let qry_schema = serde_json::to_value(schema_for!(VaultQuery)).unwrap_or(Value::Null);
    vec![
        // Vault
        spec("vault.ping", OpKind::Message, "Ping sequential dispatcher and verify message-passing loop", serde_json::json!({"type":"object","properties":{"echo":{"type":["string","null"]}}})),
        spec("vault.create", OpKind::Message, "Create a new multi-root SQLite vault in a user-chosen folder", serde_json::json!({"type":"object","required":["vault_dir","name"]})),
        spec("vault.open", OpKind::Message, "Open an existing vault directory", serde_json::json!({"type":"object","required":["vault_dir"]})),
        spec("vault.rename", OpKind::Message, "Rename a vault display name in vault_meta", serde_json::json!({"type":"object","required":["vault_dir","new_name"]})),
        spec("vault.backup", OpKind::Message, "Create a point-in-time SQLite vault backup", serde_json::json!({"type":"object"})),
        spec("vault.delete", OpKind::Message, "Delete a vVault database folder cleanly without touching external attached roots", serde_json::json!({"type":"object","required":["vault_dir"]})),
        spec("vault.leave", OpKind::Message, "Export and verify a Desktop vvault_goodbye bundle, then permanently leave the vault after confirmation", serde_json::json!({"type":"object","properties":{"vault_dir":{"type":"string"},"purge_app_data":{"type":"boolean"},"confirm":{"type":"string"}},"required":["confirm"]})),
        spec("vault.set_mass_deletion_scheduler", OpKind::Message, "Enable or disable the optional daily Windows Task Scheduler mass-deletion review sweep", serde_json::json!({"type":"object","required":["enabled"]})),
        spec("vault.stats", OpKind::Query, "Return engine & vault statistics", serde_json::json!({"type":"object"})),
        spec("vault.info", OpKind::Query, "Return open vault metadata", serde_json::json!({"type":"object"})),
        spec("vault.ops_catalog", OpKind::Query, "Return all projected ops with schemas", serde_json::json!({"type":"object"})),
        spec("vault.settings", OpKind::Query, "Return vault settings", serde_json::json!({"type":"object"})),
        spec("vault.themes", OpKind::Query, "Return installed and custom themes", serde_json::json!({"type":"object"})),
        spec("vault.discover", OpKind::Query, "Discover OS preset locations, existing vaults, and hidden ghost vault path", serde_json::json!({"type":"object"})),
        spec("vault.check_paths", OpKind::Query, "Verify which vault directories still exist on disk and read their live metadata", serde_json::json!({"type":"object","required":["paths"]})),
        spec("vault.import_paths", OpKind::Message, "Stage external dropped files and folders using smart, copy, or track policy, returning vault paths plus roots for the async scanner", serde_json::json!({"type":"object","properties":{"paths":{"type":"array","items":{"type":"string"}},"policy":{"type":"string","enum":["smart","copy","track"]}},"required":["paths"]})),
        spec("vault.provision_gallery", OpKind::Message, "Create or attach roots to the Gallery Vault without changing the currently open vault", serde_json::json!({"type":"object","required":["vault_dir","name"]})),
        spec("vault.resolve_paths", OpKind::Query, "Resolve files or folders inside attached roots to active entry ids after an async scan", serde_json::json!({"type":"object","required":["paths"]})),
        spec("vault.gallery_hygiene_conflicts", OpKind::Query, "List user-modified Gallery Vault entries matching new auto-ignore rules", serde_json::json!({"type":"object"})),
        spec("vault.resolve_gallery_conflict", OpKind::Message, "Keep/whitelist or remove a flagged Gallery hygiene conflict entry", serde_json::json!({"type":"object","required":["entry_id","resolution"]})),
        // Roots
        spec("root.add", OpKind::Message, "Attach an additional filesystem root folder without copying files", serde_json::json!({"type":"object","required":["label","abs_path"]})),
        spec("root.update", OpKind::Message, "Update root label or watcher state", serde_json::json!({"type":"object","required":["root_id"]})),
        spec("root.remove", OpKind::Message, "Detach a root folder from the vault", serde_json::json!({"type":"object","required":["root_id"]})),
        spec("root.scan", OpKind::Message, "Trigger non-blocking background indexing scan", serde_json::json!({"type":"object"})),
        spec("root.relink_apply", OpKind::Message, "Relink a renamed/moved entry by BLAKE3 match", serde_json::json!({"type":"object","required":["entry_id","new_root_id","new_rel_path"]})),
        spec("root.relink_auto_batch", OpKind::Message, "Auto-relink missing entries with unique high-confidence matches and safe metadata merge", serde_json::json!({"type":"object","properties":{"entry_ids":{"type":"array","items":{"type":"integer"}},"min_confidence":{"type":"string"}}})),
        spec("root.relink_manual_file", OpKind::Message, "Manually relink a missing entry to an absolute file path on disk", serde_json::json!({"type":"object","required":["entry_id","abs_path"]})),
        spec("root.relink_remap_prefix", OpKind::Message, "Batch-remap missing entries from an old folder prefix to a new folder prefix with dry-run support", serde_json::json!({"type":"object","required":["old_prefix","new_prefix"]})),
        spec("root.relink_purge_missing", OpKind::Message, "Move missing entries to Trash or permanently purge their metadata rows without touching disk", serde_json::json!({"type":"object","properties":{"entry_ids":{"type":"array","items":{"type":"integer"}},"mode":{"type":"string"}}})),
        spec("root.update_rules", OpKind::Message, "Update per-root watched folder ignore/include rules", serde_json::json!({"type":"object","required":["root_id","ignore_globs"]})),
        spec("root.list", OpKind::Query, "List attached filesystem roots", serde_json::json!({"type":"object"})),
        spec("root.relink_queue", OpKind::Query, "List missing files and BLAKE3 rename candidates", serde_json::json!({"type":"object"})),
        spec("root.preview_rules", OpKind::Query, "Preview watched folder ignore/include rules without modifying vault entries", serde_json::json!({"type":"object","required":["root_id"]})),
        // Entries
        spec("entry.create_virtual", OpKind::Message, "Create a virtual note/link/colour entry", serde_json::json!({"type":"object","required":["title","file_type"]})),
        spec("entry.update_meta", OpKind::Message, "Update entry title or Markdown note", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.rename_on_disk", OpKind::Message, "Atomically rename physical file on OS disk + SQLite + FTS5", serde_json::json!({"type":"object","required":["entry_id","new_filename"]})),
        spec("entry.set_links", OpKind::Message, "Set external URLs associated with an entry", serde_json::json!({"type":"object","required":["entry_id","links"]})),
        spec("entry.add_comment", OpKind::Message, "Attach a region comment inside Lightbox", serde_json::json!({"type":"object","required":["entry_id","text","x","y","w","h"]})),
        spec("entry.delete_comment", OpKind::Message, "Remove a region comment", serde_json::json!({"type":"object","required":["entry_id","comment_id"]})),
        spec("entry.add_annotation", OpKind::Message, "Add a Lightbox markup annotation with optional temporal range", serde_json::json!({"type":"object","required":["entry_id","kind"]})),
        spec("entry.update_annotation", OpKind::Message, "Update a Lightbox markup annotation, style, or temporal range", serde_json::json!({"type":"object","required":["entry_id","annotation_id"]})),
        spec("entry.delete_annotation", OpKind::Message, "Delete a Lightbox markup annotation", serde_json::json!({"type":"object","required":["entry_id","annotation_id"]})),
        spec("entry.extract_external_metadata", OpKind::Message, "Extract bounded EXIF/XMP metadata for one available entry", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.hydrate_cloud", OpKind::Message, "Explicitly download one cloud-only placeholder through its provider and serve it locally", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.resolve_deletion_review", OpKind::Message, "Restore or move a mass-deletion review batch to Trash; removal requires confirm REMOVE", serde_json::json!({"type":"object","required":["review_id","resolution"]})),
        spec("entry.duplicate", OpKind::Message, "Duplicate entries with copied files and cloned metadata", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("entry.regen_thumbs", OpKind::Message, "Regenerate missing or stale thumbnails (including Affinity Windows Shell previews)", serde_json::json!({"type":"object"})),
        spec("entry.run_ocr", OpKind::Message, "Extract sharp-resolution OCR text from source images into FTS5 and trigram indexes", serde_json::json!({"type":"object"})),
        spec("entry.get_detail", OpKind::Query, "Fetch full EntryDetailDto for inspector (lazy on selection)", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.get_batch_cards", OpKind::Query, "Fetch compact EntryCardDto batch", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("entry.get_comments", OpKind::Query, "Fetch region comments for an entry", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.list_annotation", OpKind::Query, "List Lightbox markup annotations for an entry in timeline order", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.pending_deletion_reviews", OpKind::Query, "List pending mass-deletion review batches and their entries", serde_json::json!({"type":"object"})),
        // Search
        spec("search.window", OpKind::Query, "Run hybrid FTS5 + fuzzy + semantic search returning a virtualized EntryCardDto window", serde_json::json!({"type":"object","required":["offset","limit","query_seq"]})),
        spec("search.facets", OpKind::Query, "Return available facet counts (extensions, tags, colors)", serde_json::json!({"type":"object"})),
        spec("search.reverse_image", OpKind::Query, "Find exact/rotated duplicates (PDQ), heavy crops (5-tile dHash), and similar style assets", serde_json::json!({"type":"object"})),
        // Folders
        spec("folder.create", OpKind::Message, "Create a virtual folder", serde_json::json!({"type":"object","required":["name"]})),
        spec("folder.ensure_path", OpKind::Message, "Create or reuse a nested folder path and optionally assign selected entries", serde_json::json!({"type":"object","required":["path"]})),
        spec("folder.emmet_apply", OpKind::Message, "Batch-create nested folders using Emmet syntax", serde_json::json!({"type":"object","required":["expr"]})),
        spec("folder.rename", OpKind::Message, "Rename a virtual folder", serde_json::json!({"type":"object","required":["folder_id","name"]})),
        spec("folder.move", OpKind::Message, "Reparent a virtual folder", serde_json::json!({"type":"object","required":["folder_id"]})),
        spec("folder.customize", OpKind::Message, "Customize folder icon, color, or tree line color", serde_json::json!({"type":"object","required":["folder_id"]})),
        spec("folder.assign_entries", OpKind::Message, "Assign entries to a virtual folder", serde_json::json!({"type":"object","required":["folder_id","entry_ids"]})),
        spec("folder.unassign_entries", OpKind::Message, "Remove entries from a virtual folder", serde_json::json!({"type":"object","required":["folder_id","entry_ids"]})),
        spec("folder.unassign_all_entries", OpKind::Message, "Remove entries from every virtual folder in one step", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("folder.duplicate", OpKind::Message, "Recursively duplicate virtual folders with their nested tree", serde_json::json!({"type":"object","required":["folder_ids"]})),
        spec("folder.apply_assignments", OpKind::Message, "Apply add/remove folder assignments atomically for selected entries", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("folder.move_entries", OpKind::Message, "Move entries from one folder to another atomically", serde_json::json!({"type":"object","required":["entry_ids","to_folder_id"]})),
        spec("folder.reorder", OpKind::Message, "Persist sibling folder ordering under a parent", serde_json::json!({"type":"object","required":["ordered_ids"]})),
        spec("folder.batch_assignments", OpKind::Query, "Fetch folder assignments for a batch of entries", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("folder.tree_with_counts", OpKind::Query, "Return hierarchical folder tree with item counts", serde_json::json!({"type":"object"})),
        spec("folder.emmet_preview", OpKind::Query, "Preview virtual folder tree from an Emmet expression", serde_json::json!({"type":"object","required":["expr"]})),
        spec("folder.delete_impact_preview", OpKind::Query, "Preview items trashed vs preserved when deleting a folder", serde_json::json!({"type":"object","required":["folder_id"]})),
        // Tags
        spec("tag.create", OpKind::Message, "Create a tag", serde_json::json!({"type":"object","required":["name"]})),
        spec("tag.update", OpKind::Message, "Rename/recolor/describe a tag", serde_json::json!({"type":"object","required":["tag_id"]})),
        spec("tag.delete", OpKind::Message, "Delete a tag", serde_json::json!({"type":"object","required":["tag_id"]})),
        spec("tag.merge", OpKind::Message, "Merge source tag into target tag", serde_json::json!({"type":"object","required":["source_tag_id","target_tag_id"]})),
        spec("tag.assign", OpKind::Message, "Assign tags to entries", serde_json::json!({"type":"object","required":["entry_ids","tag_ids"]})),
        spec("tag.unassign", OpKind::Message, "Remove tags from entries", serde_json::json!({"type":"object","required":["entry_ids","tag_ids"]})),
        spec("tag.clear_entries", OpKind::Message, "Remove every tag from the supplied entries", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("tag.create_group", OpKind::Message, "Create a tag group", serde_json::json!({"type":"object","required":["name","color"]})),
        spec("tag.update_group", OpKind::Message, "Update a tag group", serde_json::json!({"type":"object","required":["group_id"]})),
        spec("tag.link_parent", OpKind::Message, "Link a compositional parent tag", serde_json::json!({"type":"object","required":["child_tag_id","parent_tag_id"]})),
        spec("tag.list_all", OpKind::Query, "List all tags with aliases and parents", serde_json::json!({"type":"object"})),
        spec("tag.list_groups", OpKind::Query, "List tag groups", serde_json::json!({"type":"object"})),
        // Relations (3 concrete types: sequence_next, derived_from, references)
        spec("relation.add", OpKind::Message, "Create typed (subject, predicate, object) relation with optional metadata_json", serde_json::json!({"type":"object","required":["subject_kind","subject_id","predicate","object_kind","object_id"]})),
        spec("relation.add_batch", OpKind::Message, "Batch-create relations between subject_ids and object_ids", serde_json::json!({"type":"object","required":["subject_ids","predicate","object_ids"]})),
        spec("relation.chain_sequence", OpKind::Message, "Atomically chain entry_ids into an ordered sequence_next chain", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("relation.remove", OpKind::Message, "Delete a typed relation", serde_json::json!({"type":"object","required":["relation_id"]})),
        spec("relation.list_for_subject", OpKind::Query, "List typed relations for a subject", serde_json::json!({"type":"object","required":["subject_kind","subject_id"]})),
        spec("relation.get_sequence", OpKind::Query, "Walk sequence_next chain containing entry_id in order", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("relation.graph_neighborhood", OpKind::Query, "Query knowledge graph neighborhood", serde_json::json!({"type":"object","required":["center_kind","center_id","depth"]})),
        spec("relation.graph_overview", OpKind::Query, "Query full-vault relationship graph overview with degrees and orphan counts", serde_json::json!({"type":"object"})),
        // Custom Fields
        spec("field.define", OpKind::Message, "Define a user-customizable metadata field schema", serde_json::json!({"type":"object","required":["key","label","field_type"]})),
        spec("field.update", OpKind::Message, "Update a custom field definition", serde_json::json!({"type":"object","required":["field_id"]})),
        spec("field.delete", OpKind::Message, "Delete a custom field definition", serde_json::json!({"type":"object","required":["field_id"]})),
        spec("field.set_value", OpKind::Message, "Set custom field value on an entry", serde_json::json!({"type":"object","required":["entry_id","field_id","value"]})),
        spec("field.set_visibility", OpKind::Message, "Hide or reveal a global custom field on selected entries", serde_json::json!({"type":"object","required":["entry_ids","field_def_id","hidden"]})),
        spec("field.import_schema", OpKind::Message, "Idempotently import custom field definitions and pinned_field_keys JSON schema", serde_json::json!({"type":"object","required":["schema_json"]})),
        spec("field.list_defs", OpKind::Query, "List custom field definitions", serde_json::json!({"type":"object"})),
        spec("field.export_schema", OpKind::Query, "Export custom field definitions and pinned_field_keys as JSON", serde_json::json!({"type":"object"})),
        // Palettes, Trash, Salvage, Snapshots, Clipboard, AI, Settings, History
        spec("palette.extract", OpKind::Message, "Queue OKLab color palette extraction", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("palette.set", OpKind::Message, "Override entry color palette", serde_json::json!({"type":"object","required":["entry_id","colors"]})),
        spec("trash.soft_delete_entries", OpKind::Message, "Soft-delete entries with deletion policy", serde_json::json!({"type":"object","required":["entry_ids","policy"]})),
        spec("trash.soft_delete_folder", OpKind::Message, "Soft-delete a folder with deletion policy", serde_json::json!({"type":"object","required":["folder_id","policy"]})),
        spec("trash.restore", OpKind::Message, "Restore trashed entries or folders", serde_json::json!({"type":"object","properties":{"entry_ids":{"type":"array"},"folder_ids":{"type":"array"},"restore_contents":{"type":"boolean"}}})),
        spec("trash.set_policy", OpKind::Message, "Change deletion policy for trashed items", serde_json::json!({"type":"object","required":["policy"]})),
        spec("trash.purge", OpKind::Message, "Permanently purge trashed metadata/virtual entries", serde_json::json!({"type":"object"})),
        spec("trash.list_by_policy", OpKind::Query, "List trashed items grouped by policy", serde_json::json!({"type":"object"})),
        spec("salvage.restore_palette", OpKind::Message, "Restore a palette entry from Salvage Yard", serde_json::json!({"type":"object","required":["salvage_id"]})),
        spec("salvage.delete", OpKind::Message, "Delete a Salvage Yard entry", serde_json::json!({"type":"object","required":["salvage_id"]})),
        spec("salvage.list_window", OpKind::Query, "List paginated Salvage Yard palettes", serde_json::json!({"type":"object","required":["offset","limit"]})),
        spec("snapshot.export", OpKind::Message, "Export Git-friendly JSONL or RDF Turtle (.ttl) snapshot", serde_json::json!({"type":"object","required":["format"]})),
        spec("snapshot.import", OpKind::Message, "Preview or import JSONL/Turtle snapshots with merge or replace content mode", serde_json::json!({"type":"object","properties":{"format":{"type":"string"},"in_path":{"type":"string"},"mode":{"type":"string","enum":["merge","replace"]},"dry_run":{"type":"boolean"}},"required":["format","in_path"]})),
        spec("snapshot.diff", OpKind::Query, "Compare current vault state against latest exported snapshot", serde_json::json!({"type":"object"})),
        spec("snapshot.git_sync", OpKind::Message, "Commit redacted JSONL/Turtle snapshots to a local Git repo and push with system credentials, never force-pushing", serde_json::json!({"type":"object","required":["repo_dir"]})),
        spec("snapshot.cloud_backup", OpKind::Message, "Write a checksummed JSONL/Turtle snapshot bundle into a cloud-synced folder and report honest transfer status", serde_json::json!({"type":"object","required":["folder"]})),
        spec("snapshot.cloud_bundles", OpKind::Query, "List snapshot bundles found in a cloud-synced folder for explicit preview and restore", serde_json::json!({"type":"object","required":["folder"]})),
        spec("clipboard.ingest_smart", OpKind::Message, "Smart-ingest clipboard HTML/Markdown/URL/Email/Phone/Color", serde_json::json!({"type":"object"})),
        spec("ai.status", OpKind::Query, "Report configured AI providers, capabilities, and key-presence status without exposing secrets", serde_json::json!({"type":"object"})),
        spec("ai.test_provider", OpKind::Query, "Test an OpenAI-compatible provider and return latency/models", serde_json::json!({"type":"object","properties":{"provider_id":{"type":"string"},"base_url":{"type":"string"},"api_key_ref":{"type":"string"},"models_path":{"type":"string"}},"required":["provider_id"]})),
        spec("ai.list_models", OpKind::Query, "List models exposed by a configured OpenAI-compatible provider", serde_json::json!({"type":"object","required":["provider_id"]})),
        spec("ai.describe_entry", OpKind::Query, "Generate an entry description with the routed AI provider", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("ai.describe_batch", OpKind::Query, "Describe selected entries through exact-manifest contact sheets, reusing cached knowledge", serde_json::json!({"type":"object","properties":{"entry_ids":{"type":"array","items":{"type":"integer"}},"detail_tier":{"type":"string"},"force":{"type":"boolean"}},"required":["entry_ids"]})),
        spec("ai.organize_batch", OpKind::Query, "Suggest existing-first tags and folders for selected entries with stored AI context reuse", serde_json::json!({"type":"object","properties":{"entry_ids":{"type":"array","items":{"type":"integer"}}},"required":["entry_ids"]})),
        spec("ai.suggest_tags", OpKind::Query, "Suggest tags with the routed AI provider", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("ai.suggest_folders", OpKind::Query, "Suggest folders with the routed AI provider", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("ai.salvage_lore", OpKind::Query, "Generate Salvage Yard lore with the routed AI provider", serde_json::json!({"type":"object","required":["salvage_id"]})),
        spec("ai.generate_theme", OpKind::Query, "Generate validated theme tokens with the routed AI provider", serde_json::json!({"type":"object","required":["prompt"]})),
        spec("ai.emmet_from_prompt", OpKind::Query, "Turn a plain-language folder description into a validated Emmet expression", serde_json::json!({"type":"object","required":["prompt"]})),
        spec("ai.translate_locale", OpKind::Query, "Opt-in AI translation of the typed UI catalog into a locale, preserving keys and placeholders", serde_json::json!({"type":"object","required":["locale","locale_label","messages"]})),
        spec("settings.set", OpKind::Message, "Update a vault/app setting", serde_json::json!({"type":"object","required":["key","value"]})),
        spec("settings.save_theme", OpKind::Message, "Save custom theme tokens", serde_json::json!({"type":"object","required":["id","name","tokens"]})),
        spec("settings.import_theme", OpKind::Message, "Import theme JSON", serde_json::json!({"type":"object","required":["json"]})),
        spec("history.undo", OpKind::Message, "Undo last reversible VaultMessage", msg_schema),
        spec("history.redo", OpKind::Message, "Redo last undone VaultMessage", qry_schema),
        // Hardlink Shadow Guard
        spec("shadow.enable_root", OpKind::Message, "Toggle same-volume zero-KB hardlink shadow guard for a root", serde_json::json!({"type":"object","required":["root_id","enabled"]})),
        spec("shadow.reconcile", OpKind::Message, "Sweep shadow-protected entries for externally deleted originals", serde_json::json!({"type":"object"})),
        spec("shadow.resolve_batch", OpKind::Message, "Batch restore, keep managed, or trash shadow-backed missing entries", serde_json::json!({"type":"object","required":["entry_ids","resolution"]})),
        spec("shadow.check_volume", OpKind::Query, "Check whether a filesystem path shares the vault volume for zero-KB hardlinks", serde_json::json!({"type":"object","required":["path"]})),
        spec("shadow.reconcile_queue", OpKind::Query, "List missing originals with intact shadow copies", serde_json::json!({"type":"object"})),
        // Eagle .library Porting & Audit
        spec("eagle.inspect", OpKind::Query, "Read-only Ghost Preview and schema anomaly diagnostic audit of an Eagle .library", serde_json::json!({"type":"object","required":["library_path"]})),
        spec("eagle.port", OpKind::Message, "Non-destructively port an Eagle .library into vVault", serde_json::json!({"type":"object","required":["library_path"]})),
        spec("eagle.cleanup_audit", OpKind::Query, "Audit ported Eagle entries against shadow/copy hashes before optional cleanup", serde_json::json!({"type":"object","required":["library_path"]})),
        spec("eagle.cleanup_execute", OpKind::Message, "Delete verified source Eagle .info folders after explicit confirmation", serde_json::json!({"type":"object","required":["library_path","confirm_token"]})),
        // Smart Folders
        spec("smart_folder.list", OpKind::Query, "List saved smart folders with filter criteria", serde_json::json!({"type":"object"})),
        spec("smart_folder.create", OpKind::Message, "Save current search and filters as a smart folder", serde_json::json!({"type":"object","required":["name","filter_json"]})),
        spec("smart_folder.update", OpKind::Message, "Update a saved smart folder name, style, or filters", serde_json::json!({"type":"object","required":["id"]})),
        spec("smart_folder.delete", OpKind::Message, "Delete a saved smart folder", serde_json::json!({"type":"object","required":["id"]})),
        // Semantic Search Batch Queue & Local Brain Models
        spec("semantic.queue_status", OpKind::Query, "Return semantic indexing queue counts by status and models", serde_json::json!({"type":"object"})),
        spec("semantic.model_status", OpKind::Query, "Return installed local ONNX model packs, disk size, and indexing state", serde_json::json!({"type":"object"})),
        spec("semantic.ffmpeg_status", OpKind::Query, "Return FFmpeg/FFprobe availability and managed download status", serde_json::json!({"type":"object"})),
        spec("semantic.ffmpeg_install", OpKind::Message, "Download and install minimal FFmpeg + FFprobe into the shared user-writable folder", serde_json::json!({"type":"object"})),
        spec("semantic.ffmpeg_add_to_path", OpKind::Message, "Add the managed FFmpeg bin folder to the current user PATH", serde_json::json!({"type":"object"})),
        spec("semantic.reindex_video_frames", OpKind::Message, "Backfill missing video frame embeddings without touching existing image indexes", serde_json::json!({"type":"object"})),
        spec("semantic.download_progress", OpKind::Query, "Return live download progress bytes and current file for local ONNX packs", serde_json::json!({"type":"object"})),
        spec("semantic.failed_items", OpKind::Query, "Return failed semantic index items with error details for logging", serde_json::json!({"type":"object"})),
        spec("semantic.stage_failed_items", OpKind::Query, "Return failed items with exact error details for one or all asset brain stages", serde_json::json!({"type":"object"})),
        spec("semantic.retry_failed", OpKind::Message, "Reset failed items for one or all asset brain stages back to pending and wake background workers", serde_json::json!({"type":"object"})),
        spec("semantic.enqueue_dirty", OpKind::Message, "Queue new or modified entries for batch semantic indexing", serde_json::json!({"type":"object"})),
        spec("semantic.next_batch", OpKind::Query, "Fetch the next read-only batch (default 32) of pending entries for semantic indexing", serde_json::json!({"type":"object"})),
        spec("semantic.ack_batch", OpKind::Message, "Acknowledge indexed or failed items in the semantic queue", serde_json::json!({"type":"object","required":["items"]})),
        spec("semantic.download_model", OpKind::Message, "Download and SHA-256 verify local SigLIP 2 INT8 or PaddleOCR ONNX model pack", serde_json::json!({"type":"object"})),
        spec("semantic.remove_model", OpKind::Message, "Remove a downloaded local ONNX model pack from disk", serde_json::json!({"type":"object"})),
        spec("semantic.index_start", OpKind::Message, "Enqueue dirty entries and start local semantic indexing", serde_json::json!({"type":"object"})),
        spec("semantic.index_pause", OpKind::Message, "Pause active local semantic indexing", serde_json::json!({"type":"object"})),
        spec("semantic.reindex_all", OpKind::Message, "Clear old semantic vectors and rebuild index from scratch without touching user vault data", serde_json::json!({"type":"object"})),
        spec("semantic.global_reindex", OpKind::Message, "Run unified background reindex across thumbnails, OKLab palettes, OCR, visual hashes, and semantic vectors (force=true rebuilds from scratch)", serde_json::json!({"type":"object"})),
        spec("semantic.clear_index", OpKind::Message, "Delete semantic index data without touching tags, folders, notes, or files", serde_json::json!({"type":"object"})),
        spec("semantic.store_embeddings", OpKind::Message, "Encode float embeddings into RaBitQ 4-bit-plane codes + int8 vectors in SQLite", serde_json::json!({"type":"object","required":["model_id","items"]})),
        spec("entry.get_details_batch", OpKind::Query, "Fetch detailed metadata for multiple entries in one query", serde_json::json!({"type":"object","required":["entry_ids"]})),
        spec("entry.refresh_palettes", OpKind::Message, "Re-extract OKLab palettes from existing cached thumbnails or source images", serde_json::json!({"type":"object"})),
        spec("relation.detect_portable", OpKind::Query, "Detect verifiable unported implicit connections for an entry or vault", serde_json::json!({"type":"object"})),
        spec("relation.port_implicit", OpKind::Message, "Port verifiable implicit connections into explicit typed relations", serde_json::json!({"type":"object"})),
        spec("ai.cloud_enrich_estimate", OpKind::Query, "Estimate candidate count and token cost for 4x4 contact-sheet cloud enrichment", serde_json::json!({"type":"object"})),
        spec("ai.cloud_enrich_batch", OpKind::Query, "Run optional budgeted 4x4 contact-sheet cloud enrichment into entry_ai_knowledge", serde_json::json!({"type":"object"})),
        spec("ai.cloud_enrich_start", OpKind::Message, "Start background Vision Handoff batch enrichment runner", serde_json::json!({"type":"object"})),
        spec("ai.cloud_enrich_stop", OpKind::Message, "Stop background Vision Handoff batch enrichment runner", serde_json::json!({"type":"object"})),
        spec("trash.recycle_now", OpKind::Message, "Send trashed files immediately to the OS Recycle Bin", serde_json::json!({"type":"object"})),
        spec("trash.sweep_expired", OpKind::Message, "Send expired vault copies and scheduled recycle items to the OS Recycle Bin", serde_json::json!({"type":"object"})),
        spec("canvas.list", OpKind::Query, "List Reference Canvas boards in the active vault", serde_json::json!({"type":"object"})),
        spec("canvas.get", OpKind::Query, "Load a Reference Canvas board by ID", serde_json::json!({"type":"object","required":["board_id"]})),
        spec("canvas.get_by_folder", OpKind::Query, "Load a Reference Canvas board linked to a special folder ID", serde_json::json!({"type":"object","required":["folder_id"]})),
        spec("canvas.create", OpKind::Message, "Create a new Reference Canvas board linked to a special Canvas folder", serde_json::json!({"type":"object","required":["name"]})),
        spec("canvas.save_state", OpKind::Message, "Persist Reference Canvas viewport, items, groups, and sticky notes", serde_json::json!({"type":"object","required":["board_id","board_json"]})),
        spec("canvas.add_entries", OpKind::Message, "Add vault entries to a Reference Canvas board and its linked folder", serde_json::json!({"type":"object","required":["board_id","entry_ids"]})),
        spec("canvas.remove_entries", OpKind::Message, "Remove vault entries from a Reference Canvas board and its linked folder", serde_json::json!({"type":"object","required":["board_id","entry_ids"]})),
        spec("canvas.rename", OpKind::Message, "Rename a Reference Canvas board and its linked folder", serde_json::json!({"type":"object","required":["board_id","name"]})),
        spec("canvas.delete", OpKind::Message, "Delete a Reference Canvas board and its linked folder", serde_json::json!({"type":"object","required":["board_id"]})),
        spec("entry.archive_preview", OpKind::Query, "Read O(1) ZIP central-directory preview metadata", serde_json::json!({"type":"object","required":["entry_id"]})),
        spec("entry.psd_inspect", OpKind::Query, "Inspect PSD/PSB header and layer list via craft-psd", serde_json::json!({"type":"object","required":["entry_id"]})),
    ]
}

/// Projects `<domain>.<action>` + JSON params into typed nested `VaultMessage` or `VaultQuery`.
pub fn parse_dot_op(op: &str, params: Value) -> Result<ParsedOp, CoreError> {
    let normalized = op.strip_prefix("vvault.").unwrap_or(op);
    let (domain, action) = normalized
        .split_once('.')
        .ok_or_else(|| CoreError::UnknownOp(op.to_string()))?;

    let params_obj = match params {
        Value::Null => Value::Object(Default::default()),
        other => other,
    };

    // Query domains/ops check first
    let query_envelope = match (domain, action) {
        ("vault", "stats" | "info" | "ops_catalog" | "settings" | "themes" | "discover" | "check_paths" | "resolve_paths" | "gallery_hygiene_conflicts")
        | ("search", "window" | "facets" | "reverse_image")
        | ("entry", "get_detail" | "get_details_batch" | "get_batch_cards" | "get_comments" | "list_annotation" | "pending_deletion_reviews" | "archive_preview" | "psd_inspect")
        | ("canvas", "list" | "get" | "get_by_folder")
        | ("folder", "tree_with_counts" | "emmet_preview" | "delete_impact_preview" | "batch_assignments")
        | ("tag", "list_all" | "list_groups")
        | ("relation", "list_for_subject" | "get_sequence" | "graph_neighborhood" | "graph_overview" | "detect_portable")
        | ("field", "list_defs" | "export_schema")
        | ("trash", "list_by_policy")
        | ("salvage", "list_window")
        | ("ai", "status" | "test_provider" | "list_models" | "describe_entry" | "describe_batch" | "organize_batch" | "suggest_tags" | "suggest_folders" | "salvage_lore" | "generate_theme" | "emmet_from_prompt" | "translate_locale" | "cloud_enrich_estimate" | "cloud_enrich_batch")
        | ("root", "list" | "relink_queue" | "preview_rules")
        | ("snapshot", "diff" | "cloud_bundles")
        | ("shadow", "check_volume" | "reconcile_queue")
        | ("eagle", "inspect" | "cleanup_audit")
        | ("smart_folder", "list")
        | ("semantic", "queue_status" | "model_status" | "download_progress" | "ffmpeg_status" | "failed_items" | "stage_failed_items" | "next_batch") => Some(serde_json::json!({
            "domain": domain,
            "query": { "op": action, "params": params_obj }
        })),
        _ => None,
    };

    let is_unit_query = matches!(
        (domain, action),
        ("vault", "stats" | "info" | "ops_catalog" | "settings" | "themes" | "discover" | "check_paths" | "gallery_hygiene_conflicts")
            | ("search", "facets")
            | ("folder", "tree_with_counts")
            | ("smart_folder", "list")
            | ("semantic", "queue_status" | "model_status" | "download_progress" | "ffmpeg_status")
            | ("tag", "list_all" | "list_groups")
            | ("field", "list_defs" | "export_schema")
            | ("entry", "pending_deletion_reviews")
            | ("canvas", "list")
            | ("trash", "list_by_policy")
            | ("ai", "status")
            | ("root", "list" | "relink_queue" | "preview_rules")
            | ("snapshot", "diff")
            | ("shadow", "reconcile_queue")
    );

    if let Some(env) = query_envelope {
        let env = if is_unit_query {
            serde_json::json!({
                "domain": domain,
                "query": { "op": action }
            })
        } else {
            env
        };
        let q: VaultQuery = serde_json::from_value(env)
            .map_err(|e| CoreError::InvalidParams(format!("{op}: {e}")))?;
        return Ok(ParsedOp::Query(q));
    }

    let msg_envelope = if matches!(
        (domain, action),
        ("history", "undo" | "redo")
            | ("shadow", "reconcile")
            | ("semantic", "index_pause" | "ffmpeg_install" | "ffmpeg_add_to_path" | "reindex_video_frames")
            | ("ai", "cloud_enrich_stop")
            | ("trash", "sweep_expired")
    ) {
        serde_json::json!({
            "domain": domain,
            "action": { "op": action }
        })
    } else {
        serde_json::json!({
            "domain": domain,
            "action": { "op": action, "params": params_obj }
        })
    };

    let msg: VaultMessage = serde_json::from_value(msg_envelope)
        .map_err(|e| CoreError::InvalidParams(format!("{op}: {e}")))?;
    Ok(ParsedOp::Message(msg))
}
