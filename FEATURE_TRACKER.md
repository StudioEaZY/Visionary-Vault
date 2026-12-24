# Visionary Vault: Alpha Feature & Success Tracker

> **Status: Alpha (`0.1.0-alpha`)**: The Tauri v2 + Rust rewrite is under active development. Core workflows are functional and tested at 10,000+ asset scale, while several advanced decoders, UX refinements, and cross-platform builds are still in progress.

This tracker documents what is **implemented today** in the Rust/Tauri engine and serves as a guide for what is **next on the roadmap**.

---

## Implemented in Alpha

### 1. Core Rust Engine (`crates/vvault-core`)
- **Zero-Sidecar Multi-Root Vaults**: Attach multiple existing OS directories without copying files or writing hidden sidecars into your media folders. All metadata, WebP thumbnails, snapshots, and optional hardlink shadows live inside the vault directory (`vault.sqlite` + `thumbs/`).
- **SQLite WAL + FTS5 Search**: Concurrent WAL read pool with a sequential `Dispatcher` (`VaultMessage`), keeping search, facets, and UI queries responsive during background scans or writes.
- **BLAKE3 Auto-Relinking**: Two-tier `quick_hash_blake3` + `size_bytes` fingerprinting detects moved or renamed files and surfaces one-click relink candidates.
- **Hardlink Shadow Guard**: Opt-in zero-KB same-volume NTFS/APFS/ext4 hardlink shadows that protect indexed files from accidental external deletion.
- **Deterministic Git-Friendly Snapshots**: Export and diff sorted JSONL and RDF/Turtle (`.ttl`) metadata snapshots without binary SQLite merge conflicts.
- **Tag & Relation Primitives**: Hierarchical compositional tags (`tag_parents`), aliases, tag groups, typed `(subject, predicate, object)` relations, and custom metadata fields (`text`, `multiline`, `dropdown`, `number`, `date`, `url`, `boolean`).
- **Trash Policies & Salvage Yard**: Soft-delete policies (`today`, `14d`, `forever`) and automatic color palette preservation in the Salvage Yard.
- **External Path Import**: `vault.import_paths` stages dropped files (copied into a vault-owned Library root) and folders (attached as roots) for the existing async scanner instead of scanning under the Dispatcher lock. `vault.resolve_paths` resolves dropped subfolders and files inside already-attached roots without copying them again, and `vault.provision_gallery` maintains the Gallery Vault without switching the active DB.

### 2. Media, Thumbnails & Eagle Migration
- **Safe Parallel Thumbnailing**: Bounded 2-thread background WebP thumbnailer with serialized heavy-format locking, PSD/PSB `8BIM` embedded preview extraction (falling back to Windows Shell COM or bounded decode), and panic recovery.
- **OKLab Color Palette Extraction**: Automatic 7-color palette extraction and perceptual OKLab color similarity filtering.
- **Eagle `.library` Importer & Ghost Preview**: Read-only library inspection with schema diagnostics, folder tree preview, and non-destructive porting (`in_place_readonly`, `hardlink_shadow`, `copy_to_vault`) plus verified cleanup audits.
- **Interactive Card & Inspector Previews**: Hover-scrubbing video cards, fallback video frame rendering, audio waveform tiles, playable Inspector video/audio controls, and Lightbox viewer.

### 3. CLI, HTTP Server & MCP (`crates/vvault-cli`)
- **1:1 Dot-Op Parity**: Every `VaultMessage` and `VaultQuery` is exposed via `vvault ops`, `vvault call`, `vvault serve` (HTTP + `206 Partial Content` range streaming), and `vvault mcp` (Model Context Protocol stdio server).

### 4. Desktop Shell (`apps/desktop`)
- **Default Gallery Vault**: Automatic provisioning creates a dedicated Gallery Vault pointed at discovered Pictures, Videos, Downloads, ShareX, OneDrive Pictures, and local Google Drive, iCloud Photos, and Dropbox photo folders, attaches them as roots, and scans them without copying media. A valid last-used vault opens immediately; discovery and detached Gallery Vault provisioning are deferred until after the first gallery window paints.
- **River Display Mode**: Row-justified flow that solves each row's height to fill the available width, preserving true landscape and portrait aspect ratios via `object-fit: contain` (no thumbnail cropping); virtualized with the other display modes.
- **Drag & Drop**: Native OS file/folder drops import files into the vault-owned Library root or attach folders as roots. Internal pointer-driven drag and drop moves assets into virtual folders and applicable Library Views (Trash, Uncategorized, Untagged, Tag Manager), plus reorders Library Views and reparents folders.
- **Docked Multi-Pane Workspace**: Built on `@awe/core` + `@praxis/core` with Grid, Landscape, Waterfall, River, List, and Justified virtualized layouts; the three main panel containers use square corners while controls keep their own radii.
- **Trash Previews & Range Selection**: Trash entries show WebP-capable thumbnail previews with video-frame and AVIF source fallbacks plus graceful icons; Ctrl/Cmd toggles and Shift selects a contiguous range across entries and folders.
- **Session Persistence & Crash Diagnostics**: Remembers last opened vault, view, filters, sort, and display options; logs Rust panics, thumbnail errors, and frontend exceptions to `%LOCALAPPDATA%\vVault\logs\crash.log` with a recovery banner.

---

## Known Bugs

- [ ] **Inspector Properties Dates / Thumbnail Metadata Bug**: Properties panel appears to report wrong metadata or thumbnail file data instead of the source file's own timestamps, causing entries to show a single repeated date. *(Documented only, not yet investigated or fixed.)*

---

## What's Next (Roadmap)

- [ ] **Scale Multi-Root Tracking to Hundreds of Folders**: Support attaching, scanning, and watching hundreds of folders per vault cleanly without watcher or UI bottlenecks.
- [ ] **Better 3D Support**: Automatically detect and link companion textures, materials, and `.mtl` / texture folders for 3D assets so models preview cleanly offline. See [better-3d-support.md](docs/roadmap/better-3d-support.md).
- [ ] **Compact Semantic Search & Image Understanding**: Prepare for thousands of semantic searches across tens of thousands of images in one compact index, using batch processing with either a local on-device model or an online model. Hard rule: every on-device model **must run on CPU within 8 GB to 16 GB RAM**. See [semantic-search-small-brain.md](docs/roadmap/semantic-search-small-brain.md).
- [ ] **Pure-Rust Creative Format Decoders**: Read-only layer/composite decoders for `.afphoto`, `.afdesign`, `.afpub` (and standalone MIT crates adapted from [`storytold/photocraft`](https://github.com/storytold/photocraft); see [future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md)).
- [ ] **Startup & Bundle Optimization**: Single-call Rust bootstrapper and lazy-loading heavy Lightbox viewers (`model-viewer`, `pdfjs-dist`, `opentype.js`).
- [ ] **Live Filesystem Sync**: Automatic incremental re-indexing wired directly to `VaultWatcher` (`notify`) events.
- [ ] **Cross-Platform Builds**: macOS (`.dmg`) and Linux (`.AppImage` / `.deb`) thumbnailers and release bundles alongside Windows (`nsis`).
- [ ] **Saved Smart Folders / Filter Presets**: Persist reusable hybrid search queries as first-class sidebar views.
- [ ] **Full Lightbox Annotation & Audio/3D Polish**: Region comments, EXIF/XMP metadata inspector, and richer audio/3D model controls.
- [ ] **Infinite Canvas Mode**: PureRef-style infinite canvas with only the feedback tool and left sidebar, plus an `Always on top, Always on Top OF X` window behavior; it may become the whole app or a second mode over existing data, while some behaviors (e.g. grouping) remain rigid to follow our rules. Raw concept captured verbatim in [infinite-canvas-mode.md](docs/roadmap/infinite-canvas-mode.md).
