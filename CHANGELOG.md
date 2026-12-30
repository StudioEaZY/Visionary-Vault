# Changelog

All notable changes to Visionary Vault are documented here. Normal releases use `0.5.0`
and later; pre-release builds use `-dev` and ship in the side-by-side Visionary Vault Dev app.

## [Unreleased]

### Added

- Canonical categorized backlog in [`docs/BACKLOG.md`](docs/BACKLOG.md).
- Nightly release-note draft in [`docs/releases/nightly-0.5.0-dev.md`](docs/releases/nightly-0.5.0-dev.md).
- User-scoped AI provider configuration under `StudioEaZY.VisionaryVault/<channel>/config/ai.json`, with one-time migration from legacy per-vault config and channel-scoped OS keyring entries.
- Channel-scoped AppData folders for logs, local models, and the Eagle ghost cache; legacy `%LOCALAPPDATA%\vVault` models/logs migrate once and empty legacy folders are removed.
- Vault schema v8 foundations: root storage policy/cloud hints, Markup annotations, external metadata, Shadow Guard conflicts, mass-deletion reviews, and AI knowledge `asset_type`/`visible_text`/`detail_tier` (the last two are also indexed in FTS5).
- Semantic Lightbox theme tokens (opaque media matte, chrome, panels, borders, overlay text, Markup accent), including built-in light/dark values, theme-editor controls, and AI theme generation guidance.
- Gallery item context menu no longer repeats quick actions in the main list and separates maintenance actions from everyday actions.
- Shared media playback coordinator for gallery hover, Inspector, and Lightbox; competing audio/video pauses and active Lightbox/Inspector videos can auto-enter Picture-in-Picture when VVault backgrounds, restoring on focus unless manually dismissed.
- Inline vault-tree folder creation: new folders start as `NewFolder` in edit mode and commit with Enter/blur or cancel with Escape; the old New Folder dialog is removed.
- Rebuilt multi-select Inspector into one non-duplicated sequence: Details, Organization, Notes, Links, Custom Fields/Relations, Move to Trash, then real aggregate Properties.
- Batch Vision Handoff tiers: `4x4 Fast`, `2x2 Detailed` default, `1x1 Deep`, upgrade-lower-tier option, non-redundant `asset_type`/`visible_text`/type/style output, and sheet-by-sheet live progress with pause/cancel, token tracking, and rolling enriched previews.
- Batch Describe selection through exact-manifest contact sheets with cached AI knowledge reuse, fast/detailed/deep tiers, and per-item or all-note append controls.
- Unified Organize with AI for tag and folder suggestions, with existing-first matching, stored AI context reuse, explicit New/Existing labels, per-item/suggestion/all apply, and safe nested-path creation for new folder suggestions.
- Canonical Markup annotation storage/API for pin, note, rectangle, ellipse, arrow, freehand, and text with temporal ranges; legacy comment operations remain compatible and entry details now expose annotations.
- Lightbox Markup workspace with full drawing-tool palette, shape overlays, inline labels, style controls, text/range editing, delete, undo/redo, and timeline ranges with draggable start/end handles and playhead-based visibility.
- Context menu cleanup across Trash, Salvage Yard, Tags, and the vault tree: quick actions no longer repeat in lists, maintenance actions are grouped, folder-name copying is distinct from folder-payload copying, and duplicate menu IDs are sanitized with warnings.
- Contextual selection recovery: active search/filter resets move selection to the nearest visible card when the fully loaded result set hides all selected items, without touching explicit deselect or modal focus.
- Manage Folders asset-count toggle (`Incl. children` default / `Direct`), clearer Vault & Monitored Folders wording, and backup/refresh actions moved to Maintenance.
- AWE stacked-panel bridge polish for tab strips, seam clipping, resize gutters, focused/collapsed states, floating/popout panels, and light/dark tabs.
- Git-friendly Snapshot backend completion: root policies, smart folders, AI knowledge, annotations, external metadata, hidden fields, relations, settings/themes, secret redaction, atomic export, and import dry-run/merge/replace with JSONL/Turtle round-trip tests.
- Snapshot Settings UI now supports import preview, merge/replace content mode, explicit replace confirmation, and refreshes vault folders/tags after import.
- Two-tier offboarding: explicit Permanent Leave builds and verifies a `Desktop\vvault_goodbye\...` bundle with snapshots, SQLite backup, managed files, checksums, and restore notes before removing the vault; shared app data and saved AI credentials are opt-in removable. Normal uninstall keeps data, and Settings documents the MSIX flow.
- EXIF/XMP metadata extraction: bounded parser, background jobs for new/relinked images, on-demand refresh, normalized camera/XMP fields, cloud-placeholder skip, GPS excluded, and real Properties rows with refresh.
- Mass-deletion review tracker: configurable threshold (10/100/custom), batched pending reviews after scan/relink, a review modal with Keep & Relink Later or typed-`REMOVE` Move to Trash, and no auto-deletion.
- Optional daily Windows Task Scheduler sweep for mass-deletion review, off by default, running only a headless scan and removed on vault delete/permanent leave.
- NSIS uninstall hook that removes per-vault mass-deletion scheduled tasks on normal uninstall while preserving vaults, app data, snapshots, and backups.
- Optional Git/GitHub snapshot sync: system Git/SSH credentials only, redacted vault.jsonl/vault.ttl, commit and non-force push, embedded HTTPS credential rejection, no stored PATs, Settings fields/status, and a local bare-repo roundtrip test.
- Cloud-only placeholder handling: explicit provider-aware hydration for OneDrive/Dropbox/Google Drive/iCloud/Box and generic sync folders, cached previews, a 20-second timeout with retry, asset-route 204 replacement when online, and scan status refresh without hydrating during scans.
- First-class cloud folders: persisted provider hints on monitored roots, Monitored Folders badges, checksummed JSONL/Turtle snapshot bundles under `VisionaryVault-Snapshots` in a cloud-synced folder, bundle listing, explicit preview/import restore, and honest "upload timing controlled by the sync client" status.
- First-run onboarding: separate persisted Vault and Gallery tracks (new installs opt in to Gallery Vault), create/open/monitor vault paths, a persisted Smart/Copy/Track drop policy honored by external imports, an 8-second default-yes local model download/index countdown with live progress and OCR fallback, and a Google AI Studio key walkthrough that stores secrets only in the OS keyring.
- Typed i18n foundation with English fallback, built-in Spanish, persisted locale/custom locales/overrides, validated locale JSON import/export, and opt-in AI locale generation through `ai.translate_locale`; onboarding, Settings navigation, and Language settings are localized.
- Off-by-default desktop privacy panel with Manual/Remind/Automatic modes, three allowlisted counter categories, exact payload preview, a bounded local queue, weekly non-modal reminder, and release-only HTTPS collector gating; no personal/content data and no collector configured in this build.
- R9 performance and viewer polish: Gallery reconciliation scoped to the scanned root with a 10-root regression test, 3D badges for GLB/GLTF/OBJ/FBX with poster loading and 0–360° card scrubbing, an immediate offline system-player fallback for OGV, and 1:1 TrashOverlay/SoulReleaseEffect motion plus sidebar TrashBlackHole, BlackHoleSuckEffect, SalvageEctoplasm, and SalvageRelease with reduced WebGL fallbacks.
- Reusable action-toast host with Undo actions, persistent error toasts, hover/focus pause, and ARIA status/alert semantics; folder creation exposes the first Undo action.

### Changed

- Version bumped to **0.5.0 Beta** for the normal build and **0.5.0-dev** for Visionary Vault Dev.
- Normal builds now exclude the search tuning lab and its mutating settings; tuning remains
  available only in the nightly channel.
- Update checks are channel-aware: normal builds track stable releases only; nightlies may
  include prereleases.
- Reconciled stale roadmap, Store, parity, and README status with the canonical backlog.

### Fixed

- AI update checking no longer offers nightly prereleases to normal builds.
- AI providers no longer appear unconfigured just because the user switches vaults; provider settings are no longer stored inside an individual vault.
- Shadow Guard deactivation now removes redundant vault hardlinks while preserving missing-original and content-diverged conflicts for explicit resolution; reactivation restores missing links.
- Attaching folders now backfills OKLab palettes even when thumbnails already exist.
- Lightbox and timestamped annotation bars no longer hard-code dark/amber surfaces that clash with light or custom themes.
- Leaving Lightbox/Inspector contexts now pauses registered media instead of leaving stray audio playing.
- Documentation no longer reports implemented semantic search or the theme editor as missing.

## [0.1.0-alpha] - 2026-12-01

- Initial alpha release. See README and git history for the Rust/Tauri rewrite feature set.
