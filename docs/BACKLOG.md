# Visionary Vault Backlog

> **Canonical work tracker - reconciled 2026-12-31**
>
> Target: **0.5.5** on the normal build and **0.5.5-dev** on Visionary Vault Dev nightly.
> Status is maintained here only. `FEATURE_TRACKER.md` records delivered history; roadmap
> documents are deep specifications and must link back to an item below instead of carrying a
> second checklist.

## How to read this

- **Priority:** P0 = release/data-safety gate; P1 = required for the 0.5.0 nightly update;
  P2 = useful follow-up; P3 = low-priority/deferred.
- **Status:** Open, In progress, Done, Deferred, or Separate branch.
- Each completed item gets its changelog and nightly release-note entry before release.

## Bugs

| ID | Priority | Status | Item | Acceptance |
|---|---|---|---|---|
| B1 | P0 | Done | **AI providers randomly appear unconfigured.** Provider config is currently stored per-vault. | Moved provider/routing config to `StudioEaZY.VisionaryVault/<channel>/config/ai.json`; legacy vault values migrate on first read; OS keyring entries are channel-scoped with legacy fallback; switching vaults keeps the same global configuration. |
| B2 | P0 | Done | **Shadow Guard deactivation leaves vault shadows behind.** | Deactivation removes redundant vault links, preserves missing-original and content-diverged conflicts in `shadow_conflicts`, and reactivation restores missing links without clearing conflicts. Regression test covers all three cases. |
| B3 | P0 | Done | **Timeline media keeps playing after leaving Inspector/Lightbox.** | Central playback coordinator now pauses competing media, releases on unmount/context changes, and auto-enters PiP only for Lightbox/Inspector-owner videos when the window is hidden/blurred, restoring on foreground unless the user dismissed PiP. Native PiP controls remain available as fallback. |
| B4 | P1 | Done | **OKLab palettes are missing after attaching a folder to a new vault.** Palette generation is skipped when a thumbnail already exists. | Palette backfill now reads the cached thumbnail when needed, queues entries missing palettes even when thumbnails exist, and has a pre-existing-thumbnail regression test. |
| B5 | P1 | Done | **Vault-tree Emmet button is unreliable; normal folder creation uses an unnecessary modal.** | Normal root/subfolder creation now inserts an inline `NewFolder` edit row that commits on Enter/blur and cancels on Escape without a dialog; Emmet still opens Manage Folders from the tree button. |
| B6 | P1 | Done | **AWE stacked panels look poor.** | VVault's bridge CSS now normalizes stacked titlebar/tab strips, seam-cell clipping, resize-gutter stacking, focused/collapsed panels, floating/popout rounding/backgrounds, and light/dark tab states without modifying external AWE. |
| B7 | P1 | Done | **Cloud-only files appear broken.** | Explicit provider-aware hydration (OneDrive, Dropbox, Google Drive, iCloud, Box, generic) replaces the asset-route 204 when online; the UI shows an indeterminate download state, timeout/offline retry, and cached preview. Hydration marks the entry local and later scans refresh its hash/status; scanning still never hydrates placeholders. |

## Refinements

| ID | Priority | Status | Item | Acceptance |
|---|---|---|---|---|
| R1 | P1 | Done | **Inspector multi-select repeats content and has no clear hierarchy.** | Multi-select now renders one ordered stack: Details (`N items selected`), Organization, Notes (shared-note placeholder), Links, Custom Fields/Relations, Move N items to Trash, then real Properties (link status, dimensions, created/modified ranges). Tabs are hidden for multi-select and duplicate summary blocks were removed. |
| R2 | P1 | Done | **AI Studio is awkward in multi-select and tag/folder suggestions are inconsistent.** | Inspector keeps the clean 3-button AI Studio layout (`Describe`, `Suggest tags`, `Suggest folders`) with automatic `deep_1x1` / `detailed_2x2` / `fast_4x4` contact-sheet batching, cached AI suggestions keyed by `${entryId}:${modifiedAt}`, and unified Settings tab renamed to **Search & AI** with live Overview, Local Brain & OCR, and Providers & Cloud Handoff. |
| R3 | P1 | Done | **Batch Vision Handoff needs high-signal tiers and live progress.** | Added Fast 4x4 / Detailed 2x2 default / Deep 1x1 tiers, upgrade-lower-tier selection, high-signal non-redundant prompts, exact-N sheet manifests, `asset_type`/`visible_text`/`detail_tier` persistence and FTS, token estimates, and sheet-by-sheet UI with live progress, ETA/token counters, Pause/Cancel, error recovery, and rolling preview feed. |
| R4 | P1 | Done | **Lightbox light/custom themes are unreadable and background bleed is excessive.** | Added opaque semantic Lightbox matte/chrome/panel/border/overlay/annotation tokens, wired them through App, Lightbox, timeline bar, and viewer overlays, and added the tokens to built-in themes, theme editor, and AI theme generation/validation. |
| R5 | P1 | Done | **Lightbox annotation is limited to region comments.** | Canonical annotation CRUD, legacy comment compatibility, and entry-detail annotations are in place. Lightbox now has Pin/Note/Rectangle/Ellipse/Arrow/Freehand/Text tools, style controls, selection/edit/delete, undo/redo, region notes, and timeline ranges with draggable start/end handles and playhead-based visibility. |
| R6 | P1 | Done | **Context menus duplicate actions and mix everyday with maintenance actions.** | Gallery, Trash, Salvage, Tag, and vault-tree menus now keep quick actions out of the list, separate maintenance from everyday actions, and copy folder names rather than duplicating folder-payload copy. `VaultContextMenu` sanitizes duplicate IDs across quick/list/subitem scopes with runtime warnings. |
| R7 | P1 | Done | **Toasts are not reusable and cannot Undo.** | Extracted `ToastHost` with action buttons, Undo support, persistent errors, hover/focus pause, capped stacks, and ARIA alert/status roles; folder creation now offers Undo and the API is reusable by other workflows. |
| R8 | P1 | Done | **Manage Folders counts and Vault & Monitored Folders wording/layout are confusing.** | Manage Folders defaults to `Folders only` with a `Folders only | Assets` counter toggle and explanatory tooltips. `VaultManagerModal` was redesigned around the Active Vault summary card, Monitored Folders status pills with `Drag to expand` list, `Grid | List` Switch Vault cards, and collapsible Create New Vault bar. |
| R9 | P1 | Done | **Trash motion, OGV, 3D parity, and multi-root tuning need cleanup.** | Gallery hygiene reconciliation is scoped to the scanned root with a 10-root regression test; Gallery 3D badges cover GLB/GLTF/OBJ/FBX with poster loading and 0-360° orbit scrubbing; OGV shows an immediate offline system-player fallback; TrashOverlay and SoulReleaseEffect math match vVaultNew. Sidebar motion now ports TrashBlackHole (idle/hover/suspense/consuming/rejected), BlackHoleSuckEffect on pointer drops, and SalvageEctoplasm/SalvageRelease on salvage count changes, with WebGL/CSS fallbacks. Optional Incinerator particles remain out of scope. |
| R10 | P2 | Done | **Selection can disappear behind filters.** | A reset fetch triggered by active search/filters now recovers the nearest visible card when the fully loaded result set no longer contains any selected item, anchoring around the last clicked index. Explicit deselection, modal focus, and clear-filter flows stay untouched. |

### Batch Vision Handoff detail (R3)

The existing Settings → Local Brain → Batch Vision Handoff flow becomes one shared vision
pipeline for bulk enrichment and Inspector selection descriptions:

- Tiers: `fast_4x4` (16/1024² sheet, 256² tiles, ~70 tok/image), **`detailed_2x2` default**
  (4/1024², 512² tiles, ~260 tok/image), `deep_1x1` (1/≤1024², 1024² tile, ~700 tok/image).
- Add backward-compatible request options: `detail_tier`, `upgrade_lower_tier` (default off),
  and `max_sheets` (UI sends `1` per call for incremental commits/cancel).
- Add `entry_ai_knowledge.asset_type`, `visible_text`, and `detail_tier`, migrate existing rows
  as `fast_4x4`, and include asset type + visible text in FTS5.
- Prompts request normalized type, exact multilingual visible text, richer 2-3 sentence
  detail-tier summaries, concrete style/mood, and only extra keywords/objects not repeated in
  the summary. Partial sheets use the exact item manifest; nonexistent tiles are never
  described or accepted.
- Candidates respect source hash + tier ordering. Results include lightweight `enriched_items`.
- LocalBrainPanel shows reactive estimates, tier chips, upgrade checkbox, progress (`enriched/total`,
  `Sheet X/Y`), elapsed/ETA/tokens, rolling last-four preview, and clean Pause/Cancel between
  committed sheets. Transient sheet errors continue until three consecutive failures.

## New Features

| ID | Priority | Status | Item | Acceptance |
|---|---|---|---|---|
| F1 | P1 | Done | **First-run vault, Gallery, indexing, and vision-enrichment onboarding.** | First-run onboarding has independent persisted Vault and Gallery tracks; new installs opt in to Gallery Vault instead of silent auto-provisioning. Vault setup offers create, open, and monitor-folder paths with a persisted Smart/Copy/Track drop policy that import honors. A default-yes 8-second countdown downloads verified local vision/OCR packs and starts the persistent incremental semantic queue (with skip, retry, live progress, and OCR auto-index fallback); the Google AI Studio walkthrough stores the key only in the OS keyring. Setup guide can be reopened from Vault & Monitored Folders. |
| F2 | P1 | Done | **EXIF/XMP inspector.** | Added bounded EXIF/XMP extraction persisted in `entry_external_metadata`, background metadata jobs for newly scanned/relinked images, on-demand `entry.extract_external_metadata`, normalized camera/XMP fields, and real Inspector Properties display with Refresh. Cloud-only placeholders are skipped; GPS tags are intentionally not extracted or stored. |
| F3 | P1 | Done | **Git-Friendly Snapshots + private Git/GitHub sync.** | Deterministic JSONL/Turtle snapshots cover root policies, smart folders, AI knowledge, annotations, external metadata, hidden fields, comments, relations, settings/themes with secret redaction, atomic writes, and preview/merge/replace import. Optional thin Git/GitHub sync uses system Git/SSH credentials, writes only redacted snapshot files, commits and pushes without force, rejects embedded HTTPS credentials, stores no PAT, and has a local bare-repo round-trip test. |
| F4 | P1 | Done | **First-class cloud-synced folders.** | Roots detect OneDrive/Dropbox/Google Drive/iCloud/Box and recognizable generic sync/cloud folders, persist the provider hint, and show it in Monitored Folders. Cloud-only entries hydrate explicitly with timeout/retry and cached previews. Settings writes redacted JSONL/Turtle snapshot bundles with a SHA-256 manifest under `VisionaryVault-Snapshots`, lists them, previews restore explicitly, and states that the sync client controls upload timing (upload is not confirmed by Visionary Vault). |
| F5 | P0 | Done | **Mass-deletion review + optional Windows scheduler.** | Tracker creates batched pending reviews after scan/relink above the configurable threshold (10/100/custom); Settings exposes threshold, enable switch, and an off-by-default daily Windows Task Scheduler sweep. The sweep runs a headless `root.scan`, only creates review records, and never deletes. The review modal supports Keep & Relink Later or typed-`REMOVE` Move to Trash. Scheduled tasks are removed on vault delete, permanent leave, and normal NSIS uninstall via a `POSTUNINSTALL` hook that leaves vault and app data untouched. |
| F6 | P0 | Done | **Reliable uninstall and optional local app-data cleanup.** | Normal uninstall keeps all user vaults and originals untouched. Optional local app-data cleanup (`%LOCALAPPDATA%\vVault`) lives in the NSIS uninstaller hook (`nsis-hooks.nsh`) rather than inside the app UI. |
| F7 | P1 | Done | **Multi-language UI.** | Typed i18n catalog (English plus built-in Spanish) with safe English fallback, persisted locale, custom locales, per-key overrides, locale JSON import/export, and placeholder/key validation. Onboarding, Settings navigation, and the Language settings panel are localized; untranslated legacy surfaces remain English. Opt-in AI generation sends only the English UI catalog to the configured provider through `ai.translate_locale` and rejects empty/missing-placeholder results before merging. |
| F8 | P1 | Done | **Privacy, analytics, and data-sharing settings.** | Desktop-only privacy panel defaults fresh installs to local-only `Remind` mode with a 30-day monthly cadence (corrupt JSON fails closed to `Off`, and day-1 launches initialize the 30-day snooze). Includes Manual/Remind/Automatic modes, opt-in category counters, exact local payload preview/copy/clear, direct GitHub link to `privacy.rs`, and Copy AI verification prompt button. No collector is configured in this build, so zero network traffic is sent. |
| F9 | P2 | Done | **Smart video frame indexing (keyframe + PDQ dedup + jump-to-moment).** | Added schema v10 `entry_video_frames (entry_id, timestamp_ms, rabitq_bits, vec_int8, pdq_hash, ocr_text)` and `video_frames.rs` using `ffprobe`/`ffmpeg` keyframe sampling, PDQ Hamming deduplication (<=28), adaptive caps (12/30/60, opt-in 1 fps per folder/entry capped at 300), background embedding via warm `embed-worker`, semantic frame search fusion returning `matched_timestamp_ms`, Gallery timestamp chip, and Lightbox seek-to-moment on open. |
| F10 | P2 | Done | **Watched folder rules (ignores, inclusions, and per-root policy UI).** | Upgraded `fs_engine::evaluate_ignore_rules` to support globs, `ext:`, `!ext:` allowlists, `min_size:`, and `max_size:` uniformly across scan, watcher, and Gallery reconcile. Added `root.update_rules` and read-only `root.preview_rules`, exposed `roots.ignore_globs` in `root.list`, and added inline **Folder Rules...** / **Vault Ignore Rules** editors with preset toggle chips and live impact preview in `VaultManagerModal`. |
| F11 | P1 | Done | **Updater version, arch-matching, and MSIX release notes fixes (0.5.5).** | `vvault-desktop` inherits workspace version, `vvault_check_update` reads runtime `app.package_info().version`, `updater.rs` picks highest semver matching channel + target architecture (`x64` vs `arm64` vs macOS/Linux) with prerelease-aware offline cache, and About auto-loads Markdown release notes. |
| F12 | P1 | Done | **Instant trashed/missing file pruning from Search & AI tracking (0.5.5).** | Soft-deleting entries/folders deletes their queue/pipeline rows and notifies telemetry immediately; status/overview/failed-item queries, retry loops, heavy-thumb scheduler, and cloud vision handoff strictly exclude trashed and missing files; Restore re-queues missing stages. |
| F13 | P1 | Done | **Zero-AI low-confidence conceptual search fallback (0.5.5).** | Curated compile-time creative concept graph (`vvault-brain/src/concepts.rs`) covering anatomy/humanoids, locomotion, scenes, creatures, lighting/mood, styles/UI/materials, and props/vehicles. Only activates below result threshold, runs across all indexed metadata (notes, AI knowledge, OCR, tags, filenames), and marks fallback-only matches as `Low confidence`. |
| F14 | P1 | Done | **Rich ZIP, Font, and All-Text thumbnails synced across Gallery & Inspector (0.5.5).** | Shared `RichFileThumbnail` renders live `FontFace` specimens on a drafting dot-grid, O(1) ZIP central-directory previews, styled Markdown/Prism-highlighted text/code cards (ranged 1.4KB fetch, bottom fade), and clean Office document cards (`.docx`/`.rtf`/`.odt` no longer dump raw bytes). |
| F15 | P1 | Done | **Labs dual PSD engine pilot with `craft-psd` (0.5.5).** | Channel-scoped `Settings -> Labs` flag toggles between **Legacy** (`psd` crate) and **Craft PSD** (`storytold/craft-libs` `craft-psd`, PSD + PSB) with one-click PSD thumbnail rebuild for side-by-side comparison. |
| F16 | P1 | Done | **PureRef-style Reference Canvas Mode behind Labs flag (0.5.5).** | Schema v11 `canvas_boards` linked 1-to-1 to special Canvas folders (`icon = 'canvas'`). Supports both full-app morph and separate transparent mini pop-out (`canvas-mini`), left asset/layer drawer with vault switching, Always on Top / Always on Top of Window, full window opacity, Overlay-Only (all or selected), click-through mouse transparency with 4-way recovery (Taskbar, Tray, `Ctrl+Alt+Shift+T`, main banner), right-click drag window move, editable Canvas shortcuts, grouping, notes, z-index layers, optimal packing, snap guides, grayscale/flip/lock, eyedropper, on-hover media controls, and shared `entry_annotations` markup. |

## Separate Branch

- **S1 Relationship UX rethink** (dedicated `feat/relations-rethink` branch). Keep the existing data model and rethink the UX on top of it. Design + prototype before production implementation; do not mix into 0.5.0 unless separately approved.

  **Worth keeping**
  - The `relations` table (`subject_kind/id`, `predicate`, `object_kind/id`, `metadata_json`, with a `UNIQUE` constraint and indexes on both ends). Flexible enough for entry-to-entry, entry-to-folder, and entry-to-tag links without a schema change.
  - Everything built on it: search graph-boost, RDF/Turtle and JSONL snapshots (no lock-in), the Eagle "port implicit connections" flow, and the `has_relations` filter.
  - "Flat relationships, not nested tags" positioning, matching the flat-tagging philosophy.

  **Where it is weak**
  1. Predicates are free text (Inspector defaults to `inspired_by` and target IDs are typed by hand; typos create new predicates with no vocabulary).
  2. Direction and inverse labels: both linked assets were reported showing `inspired_by -> entry:1839`; confirm whether the `out` vs `in` fix holds, and store/display inverse pairs (e.g. "inspired by" / "inspired") explicitly from either side.
  3. Targets display as `entry:1839` with no visual picker.
  4. No quick creation flows (no drag-to-relate, no "relate selected to this", no bulk actions, no undo).
  5. Graph usability: clusters become unreadable, creating/selecting edges is weak, and it was a crash/perf suspect (only the always-on animation loop was fixed in the 0.5.0 pass).
  6. Auto-detected links are separate from real ones (implicit links render dashed and require a manual "port" step instead of appearing as suggestions to accept).

  **Proposed direction**
  - Keep the schema and add a small predicate registry with inverse labels (custom predicates still allowed, picked from a list).
  - Add a visual target picker, quick-relate from context menu and multi-select, and drag-to-relate in the graph.
  - Treat implicit connections as suggestions you accept in bulk.
  - Make every edge action undoable.
  - Make the graph file-first and neighborhood-first, with an overview instead of one big hairball.

## Deferred / Later (Next Up TODO)

- **Full `storytold/craft-libs` pure-Rust decoder suite (0.5.6 / 0.6.0):** Replace the legacy `psd` crate and expand native read-only decoders across `psd`/`psb`, `xcf` (GIMP), `pdn` (Paint.NET), `kra` (Krita), `ora` (OpenRaster), `cdr` (CorelDRAW), `indd` (InDesign), `fig` (Figma), `sketch`, `eps`/`ps`, `jxl`, `heif`, `exr`, and camera RAW (building directly on the `0.5.5` Labs `craft-psd` dual-engine pilot). See [future-photocraft-decoders.md](roadmap/future-photocraft-decoders.md).
- **Affinity `.afphoto`/`.afdesign`/`.afpub` full layer/composite decoders** (beyond O(1) embedded `THMB` PNG preview already shipped in `0.5.5`).
- **Translations expansion:** Extend localized UI coverage beyond English/Spanish to additional languages and any remaining untranslated modal/error strings.
- **Cross-platform release polish:** Non-Windows ONNX Runtime, Recycle Bin, OCR, and tray/click-through parity on macOS and Linux.
- **Automatic 3D companion texture/material/MTL discovery** (viewer parity and orbit scrubbing already shipped).
- **Browser extension:** Collect web images, screenshots, and source URLs directly into vVault folders.
- **Vault & folder password locking / passkey support.**
- **Hundreds-of-roots optimization** (10s of roots is the practical current target).
- **Canvas follow-ups (post-Labs feedback):** Multi-board tabs inside mini canvas, canvas export to PNG/PDF, cloud/snapshot sync refinements for `canvas_boards`.

## Closed / Verified

- Real-vault semantic recall and Pre-RC1 tuning sign-off (tuning UI is nightly-only).
- Full custom theme editor and theme import/export.
- Shadow Guard grouped-batch triage; only the scheduling/default-policy remainder is F5.
- Real AI provider integration and personalization toggle.
- Context-menu search, gallery background menu, app-logo settings menu.
- Earlier parity workstreams recorded in [PARITY_OVERHAUL.md](PARITY_OVERHAUL.md).
- AppData/logs/models/ghost cache are now channel-scoped under `StudioEaZY.VisionaryVault`; legacy folders migrate once without touching vault directories.

## Implementation batches

0. Branch safety, docs/backlog, version bump, channel gating.
1. User config/AppData/AI migration, schema v8, snapshot foundations.
2. Shadow Guard, OKLab, media/PiP, folder actions, Lightbox tokens, AWE wrapper.
3. Inspector IA, AI Studio, Batch Vision tiers/progress, Markup, context menus, toasts, selection.
4. Snapshots/Git sync, cloud, onboarding/indexing, EXIF/XMP, mass deletion, offboarding.
5. i18n, analytics, trash/OGV/3D/perf, remaining polish.
6. Full verification, nightly install, release notes.
