# Visionary Vault: Feature & Success Tracker

> **Status: `0.5.0` Beta in development (`0.5.0-dev` nightly)**: The v2 + Rust implementation includes core workflows, recovery tools, smart organization, theme editing, timeline annotations, and signed-off local semantic search. The canonical prioritized work list is now [`docs/BACKLOG.md`](docs/BACKLOG.md).

This document records what is **implemented today**. It is no longer a roadmap or task checklist.

---

## Implemented in Alpha (`0.1.0-alpha`)

### 1. Core Rust Engine (`crates/vvault-core`)
- **Zero-Sidecar Multi-Root Vaults**: Attach multiple existing OS directories without copying files or writing hidden sidecars into your media folders. All metadata, WebP thumbnails, snapshots, and optional hardlink shadows live inside the vault directory (`vault.sqlite` + `thumbs/`).
- **Source-Derived Folders (`mirror_folders`, default ON)**: Automatically mirrors external root folder hierarchies as virtual folders on scan while keeping managed `Library`/`Clipboard` roots and Eagle `.library` ports clean.
- **SQLite WAL + FTS5 Search**: Concurrent WAL read pool with a sequential `Dispatcher` (`VaultMessage`), binary IPC query (`vvault_binary_query`), and background `VaultWatcher` (`vvault://fs-sync` live sync debounced at 1000 ms).
- **OS Date Fidelity & Safety Guards**: Uses true OS `created_at` / `modified_at` timestamps separated from scan `indexed_at` (with automatic backfill for legacy rows). Adds cloud-drive placeholder safety (`SIIGBF_INCACHEONLY` + `cloud_offline` status), 24 MP+ huge-raster decode serialization (`HUGE_RASTER_LOCK`), and `.ogv` MIME plus an explicit system-player fallback (no in-app Theora decoder).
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

## Delivered Since Alpha

- **One Small Brain (Phase A + Phase B)**: standalone `vvault-brain`, Affinity shell fix, virtualized Group By, fuzzy + PDQ/dHash reverse search, sharp-res OCR, SigLIP 2 INT8 worker, PaddleOCR adapter, model downloader, live RaBitQ hybrid search, `LocalBrainPanel`, and nightly-only tuning.
- **Milestones A-E Polish & Inspector Overhaul**: relationship graph, search/palette/media fixes, unified theme engine, dynamic Trash policies, Inspector redesign, relink ignore rules, contextual consent, and the nightly fast-build profile.
- **Refinements R1-R6, Appearance Overhaul & In-App Updater**: schema v6→v7 foundations, batched FTS refresh, OCR and palette improvements, Emmet/Manage Folders, Material shapes, Lightbox studio, MSIX/GitHub updater, and the real-vault semantic sign-off.
- **Custom Theme Editor, Theme Import/Export, AI Personalization, Context-Menu Search, Gallery Background Menu, App-Logo Settings Menu**.

## Active Work

The single prioritized backlog, including Bugs, Refinements, New Features, Deferred items, and the separate relationship-UX branch, is [`docs/BACKLOG.md`](docs/BACKLOG.md). Do not add checklists here.
