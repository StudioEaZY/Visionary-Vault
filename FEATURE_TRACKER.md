# Visionary Vault: Alpha Feature & Success Tracker

> **Status: Alpha (`0.1.0-alpha`)**: The Tauri v2 + Rust rewrite is under active development. Core workflows, recovery tools, smart organization, theme editing, and timeline annotations are implemented and tested. Version stays at `0.1.x` until local CPU semantic search (8 GB to 16 GB RAM budget) is verified.

This tracker documents what is **implemented today** in the Rust/Tauri engine and what remains **next on the roadmap**.

---

## Implemented in Alpha (`0.1.0-alpha`)

### 1. Core Rust Engine (`crates/vvault-core`)
- **Zero-Sidecar Multi-Root Vaults**: Attach multiple existing OS directories without copying files or writing hidden sidecars into your media folders. All metadata, WebP thumbnails, snapshots, and optional hardlink shadows live inside the vault directory (`vault.sqlite` + `thumbs/`).
- **Source-Derived Folders (`mirror_folders`, default ON)**: Automatically mirrors external root folder hierarchies as virtual folders on scan while keeping managed `Library`/`Clipboard` roots and Eagle `.library` ports clean.
- **SQLite WAL + FTS5 Search**: Concurrent WAL read pool with a sequential `Dispatcher` (`VaultMessage`), binary IPC query (`vvault_binary_query`), and background `VaultWatcher` (`vvault://fs-sync` live sync debounced at 1000 ms).
- **OS Date Fidelity & Safety Guards**: Uses true OS `created_at` / `modified_at` timestamps separated from scan `indexed_at` (with automatic backfill for legacy rows). Adds cloud-drive placeholder safety (`SIIGBF_INCACHEONLY` + `cloud_offline` status), 24 MP+ huge-raster decode serialization (`HUGE_RASTER_LOCK`), and `.ogv` MIME/playback fallback.
- **Missing / Relink Workbench**: `root.relink_auto_batch` (with safe UNIQUE `(root_id, rel_path)` metadata merge), `root.relink_manual_file`, `root.relink_remap_prefix` (dry-run preview + batch apply), and `root.relink_purge_missing` (Trash with Salvage capture or metadata-only purge). Enriched `root.relink_queue` exposes confidence tags (`exact_blake3`, `hash_size`, `name_size`).
- **Saved Smart Folders**: Persistent `smart_folders` table with `smart_folder.{list,create,update,delete}` ops, FilterBar save dialog, and one-click Sidebar activation.
- **Multi-Layer Relationship Graph**: Synthesizes implicit edges across `tags`, `folders`, `colors`, and `domains` alongside `explicit` relations so existing and ported vaults populate rich graphs immediately.
- **Standalone Portable Search Brain (`crates/vvault-brain`, MIT)**: Zero-Tauri pure-Rust crate providing `BrainTuningConfig` (fenced Pre-RC1 dev tuning), SymSpell delete-1/2 + Damerau-Levenshtein `FuzzyVocab`, 256-bit DCT PDQ dihedral + 5-tile multi-scale dHash (`72 B/image`), Fast Randomized Walsh-Hadamard RaBitQ 4-bit-plane `POPCNT` + `int8` rescoring (`136 B/item` RAM for 768-d vectors), Reciprocal Rank Fusion (`fuse_rrf`), `AutoQueryRouter` (ON by default), and `apply_graph_boost`.
- **Affinity & Windows Shell Thumbnail Fixes**: Dedicated persistent STA COM thread for Windows Shell thumbnails, verbatim `\\?\` path stripping before `SHCreateItemFromParsingName`, creative-format fallback flags (`af`, `afphoto`, `afdesign`, `afpub`, `ai`, `fig`, `psd`, `psb`), head+tail largest embedded PNG carve (`>=64x64`), and `entry.regen_thumbs`.
- **Virtualized Group By, Idle Heavy Scheduler & Sharp-Res OCR**: SQL `group_by` (`fileType`, `folder`, `dateModified`, `dateCreated`, `size`, `name`) returning `group_headers` rendered in `GroupedVirtualLayout.tsx` (zero eager full-range load), Schema v5 (`entries.ocr_text`, `entries_trigram`, `heavy_thumb_queue`, `entry_visual_hashes`, `entry_embeddings`), RAM-aware `IdleHeavyScheduler`, and sharp-resolution OCR (`WinRtOcrEngine` up to 1800 px + optional `PaddleOcrOnnxEngine` adapter).
- **Local Semantic Brain & Ephemeral ONNX Worker (`crates/vvault-cli` + `handlers/semantic.rs`)**: Optional `onnx` Cargo feature (`ort v2.0.0-rc.15` `load-dynamic` + pure-Rust `tokenizers 0.21` `fancy-regex`), `vvault embed-worker` (idle auto-exit returning 100% RAM) and `vvault thumb-one` (isolated thumbnailer), `semantic.{model_status,download_model,remove_model,index_start,index_pause,store_embeddings}` with SHA-256 verification into `%LOCALAPPDATA%\vVault\models\`, live RaBitQ hybrid + graph-boosted search, `LocalBrainPanel.tsx`, and fenced Pre-RC1 `BrainTuningLab.tsx`.
- **Semantic Search Batching Foundations**: `semantic_index_queue` table plus WAL-safe `semantic.{queue_status,enqueue_dirty,next_batch,ack_batch}` ops preparing 32-item batches of `<=384px` thumbnails and structured metadata for local CPU or online models.
- **Hardlink Shadow Guard & Git-Friendly Snapshots**: Opt-in zero-KB same-volume hardlink shadows plus sorted JSONL and RDF/Turtle (`.ttl`) exports.
- **Tag, Relation, Trash & Salvage Primitives**: Compositional tags (`tag_parents`), aliases, tag groups, typed relations, custom metadata fields, retention Trash policies (`today`, `7d`, `14d`, `30d`, `60d`, `forever`), and Salvage Yard palette capture.
- **External Path Import**: `vault.import_paths`, `vault.resolve_paths`, and `vault.provision_gallery`.

### 2. Media, Thumbnails & Eagle Migration
- **Safe Parallel Thumbnailing**: Bounded background WebP thumbnailer with serialized heavy-format locking, PSD/PSB `8BIM` preview extraction, Windows Shell cached-only fallback for cloud placeholders, and `128x128` PNG OS drag previews (`prepare_os_drag_preview_png`).
- **OKLab Color Palette Extraction**: Automatic 7-color extraction and perceptual OKLab color similarity filtering.
- **Eagle `.library` Importer & Ghost Preview**: Read-only library inspection, schema diagnostics, and non-destructive porting (`in_place_readonly`, `hardlink_shadow`, `copy_to_vault`).

### 3. CLI, HTTP Server & MCP (`crates/vvault-cli`)
- **1:1 Dot-Op Parity**: Every `VaultMessage` and `VaultQuery` is exposed via `vvault ops`, `vvault call`, `vvault serve` (HTTP + `206 Partial Content`), and `vvault mcp` (Model Context Protocol stdio server).

### 4. Desktop Shell (`apps/desktop`)
- **Workspace Stability & Event Isolation**: Locked WebView2 overscroll, hoisted `GalleryHoverPreviewHost`, isolated Lightbox wheel/keyboard events, reliable Praxis `StudioDialog` confirmations (zero `window.confirm`), and per-vault session persistence (`vvault.vaultSessions.v2`).
- **Ground-Up Drag & Drop**: Single state machine (`arming -> internal_drag -> outbound_os_drag -> done`) with `Alt+Tab` blur-to-OS handoff and clean `128x128` drag preview PNGs.
- **Full 5-Group HSV+Alpha Theme Editor**: Interactive color picker, live 3-pane workspace preview, JSON export, live CSS variable updates, and SQLite `themes` persistence.
- **Lightbox Timeline Annotations & Metadata Drawer**: Region marquee + cropped copy, `TimelineAnnotationBar` with per-frame/per-second pins and `In`/`Out` range spans (`time_start_ms`, `time_end_ms`, `frame_index`, `fps`), plus collapsible `i` metadata drawer.
- **1:1 Trash Visual Polish**: WebGL black-hole spiral `TrashOverlay` (with CSS radial fallback), additive-fire `Incinerator` dock, and rising palette-colored `SoulReleaseEffect` orbs on restore.
- **Code-Split Secondary Views**: Lazy-loaded `TagManagerView`, `RelationsGraphView`, `TrashView`, `SalvageYardView`, and `RelinkWorkbenchView` with tuned Rollup vendor chunking.
- **MS Store & Multi-Platform Prep Configs**: `tauri.msix.conf.json`, `msix/AppxManifest.template.xml`, `.github/workflows/release-matrix.yml` (manual `workflow_dispatch`), and [MS_STORE_AND_PARALLAX_SITE.md](docs/marketing/MS_STORE_AND_PARALLAX_SITE.md).

---

## Completed Fixes (Previously Known Bugs)

- [x] **Inspector Properties OS Dates Bug**: Fixed in M1 (`4eeffac`). Entry rows now store real OS `created_at` / `modified_at` separately from `indexed_at` and backfill legacy rows on scan.
- [x] **Live Filesystem Sync (`VaultWatcher`)**: Wired in M1 (`4eeffac`) with 1000 ms debouncing and `vvault://fs-sync`.
- [x] **Missing / Relink Read-Only View**: Replaced in M2 (`2124110`) with full batch triage workbench.
- [x] **Saved Smart Folders**: Implemented in M3 (`42c2f85`).
- [x] **Multi-Layer Relations Graph**: Implemented in M3 (`42c2f85`).
- [x] **Semantic Search Batch Queue Foundations**: Implemented in M3 (`42c2f85`).
- [x] **Theme Editor, Timeline Annotations & Trash Polish**: Implemented in M4 (`88c6294`).

---

## What's Next (Roadmap to Beta)

- [x] **One Small Brain (Phase A + Phase B)**: Standalone MIT `vvault-brain` crate, Affinity STA shell fix, virtualized Group By, fuzzy + PDQ/dHash reverse search, sharp-res OCR, ephemeral SigLIP 2 INT8 worker (`ort` `load-dynamic`), PaddleOCR ONNX adapter, SHA-256 model downloader, live RaBitQ + graph-boosted hybrid search, `LocalBrainPanel.tsx`, and Pre-RC1 `BrainTuningLab.tsx`.
- [x] **Milestones A-E Polish & Inspector Overhaul**: Fixed `RelationsGraphView` crash + multi-select, `BrainTuningLab`/`LocalBrainPanel` settings contract + live `~405 MB` download progress & failed-items log, SigLIP 2 exact 768-d pooling, persistent 30s `CREATE_NO_WINDOW` text worker, length-scaled fuzzy + soundex + synonyms + hex/color-name search + progressive two-phase UI, flat-tile visual hash rejection, Color Filter tolerance & `PraxisSlider`, transparency-aware distinct-hue OKLab palette, aspect-ratio-preserving Group By, single-active media guard + native GIF/WebP in Lightbox + lazy text/SVG/URL cards, Eagle/internal folder ignores, unified Praxis theme engine + `paletteSwatchShape`, dynamic 6-policy Trash + multi-folder deletion confirmation modal, mockup-matched `InspectorPanelView` (zero banned icons) + 2-tab `PaletteEyedropperModal`, Relink per-vault ignore patterns, local-first `ContextualConsentModal`, and `[profile.nightly]` fast build profile.
- [x] **Refinements R1-R6, Appearance Overhaul & In-App Updater**: Schema v6 (`entry_ai_knowledge` separated from personal Notes), batched O(log N) `refresh_entries_fts_batch`, split `THUMB_SERVE_POOL`/`THUMB_GEN_POOL`, non-blocking `semantic.download_model`/`shadow.reconcile`, fixed `ep.l/a/b_ok` color fusion + cached `FuzzyVocab` + active filter intersection + BM25 + 32% drop-off + OKLab-clustered `common_colors`, 4x4 Cloud Handoff contact sheets (`ai.cloud_enrich_{estimate,batch}`), selective smart auto-ignores + `vault_ignore_rules`, `semantic.{reindex_all,clear_index}`, full PP-OCRv4 `det`+`rec` + WinRT RGBA fix, 60 FPS Canvas 2D `RelationsGraphView` with chronological pop-in & verifiable `Auto (N)` porting, unified Emmet+NL `ManageFoldersModal`, prominent `+ New Tag` quick-create, 35 offline Material 3 Expressive SVG shapes + studio + Praxis `ColorPicker` accent override + 1-click Save Current Visuals, 5-tab light-mode-safe `InspectorPanelView` with `FieldsManagerModal` (1-5 Rating scoped SVG glyph), fixed Color Filter black hue bar + 33% default strictness + Custom Fields filter tab, cursor-anchored `PaletteEyedropperModal` (`1x-12x` + pan), 3-bucket Trash (`Graveyard` | `Expiring Vault Copies` | `Scheduled Recycle Bin`) with Win32 `SHFileOperationW` Recycle Bin (`Shift+Delete`), `Refresh OKLab Palette` & `Ignore File / Pattern...` context menus, unified Lightbox Studio (`document-native`/`timeline-media`/`spatial-raster`, `crossOrigin="anonymous"`, live media timeline sync & shortcuts, Find Similar region crop, single right rail), and GitHub/MSIX `updater.rs` inside Settings -> About & Logs.
- [ ] **Real-Vault Semantic Recall & Tuning Sign-off**: Download the SigLIP 2 INT8 pack on a real 10k+ vault, finalize Pre-RC1 tuning defaults, and remove/collapse the dev-only tuning lab before bumping to Beta. See [semantic-search-small-brain.md](docs/roadmap/semantic-search-small-brain.md).
- [ ] **Scale Multi-Root Tracking to Hundreds of Folders**: Validate watcher and UI ergonomics at 100+ attached roots per vault.
- [ ] **Better 3D Support**: Automatically detect and link companion textures, materials, and `.mtl` folders. See [better-3d-support.md](docs/roadmap/better-3d-support.md).
- [ ] **Pure-Rust Creative Format Decoders**: Read-only decoders for `.afphoto`, `.afdesign`, `.afpub` adapted from [`storytold/photocraft`](https://github.com/storytold/photocraft). See [future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md).
- [ ] **Cross-Platform Release Execution**: Run macOS universal and Linux AppImage/deb CI builds after Beta readiness (configs already prepared in `.github/workflows/release-matrix.yml`).
- [ ] **Infinite Canvas Mode**: PureRef-style infinite canvas with feedback tool and left sidebar plus `Always on top, Always on Top OF X`. See [infinite-canvas-mode.md](docs/roadmap/infinite-canvas-mode.md).
