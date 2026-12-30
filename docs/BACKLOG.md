# Visionary Vault Backlog

> **Canonical work tracker — reconciled 2026-12-29**
>
> Target: **0.5.0 Beta** on the normal build and **0.5.0-dev** on Visionary Vault Dev nightly.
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
| R2 | P1 | Done | **AI Studio is awkward in multi-select and tag/folder suggestions are inconsistent.** | Batch Describe uses exact-manifest contact sheets with cached AI knowledge reuse, tier choice, and per-item/all note append. Unified **Organize with AI** replaces the separate tag/folder buttons, reuses stored AI context and thumbnails, labels existing/new suggestions consistently, and applies per item, per suggestion, or all at once (creating new folder paths explicitly). |
| R3 | P1 | Done | **Batch Vision Handoff needs high-signal tiers and live progress.** | Added Fast 4x4 / Detailed 2x2 default / Deep 1x1 tiers, upgrade-lower-tier selection, high-signal non-redundant prompts, exact-N sheet manifests, `asset_type`/`visible_text`/`detail_tier` persistence and FTS, token estimates, and sheet-by-sheet UI with live progress, ETA/token counters, Pause/Cancel, error recovery, and rolling preview feed. |
| R4 | P1 | Done | **Lightbox light/custom themes are unreadable and background bleed is excessive.** | Added opaque semantic Lightbox matte/chrome/panel/border/overlay/annotation tokens, wired them through App, Lightbox, timeline bar, and viewer overlays, and added the tokens to built-in themes, theme editor, and AI theme generation/validation. |
| R5 | P1 | Done | **Lightbox annotation is limited to region comments.** | Canonical annotation CRUD, legacy comment compatibility, and entry-detail annotations are in place. Lightbox now has Pin/Note/Rectangle/Ellipse/Arrow/Freehand/Text tools, style controls, selection/edit/delete, undo/redo, region notes, and timeline ranges with draggable start/end handles and playhead-based visibility. |
| R6 | P1 | Done | **Context menus duplicate actions and mix everyday with maintenance actions.** | Gallery, Trash, Salvage, Tag, and vault-tree menus now keep quick actions out of the list, separate maintenance from everyday actions, and copy folder names rather than duplicating folder-payload copy. `VaultContextMenu` sanitizes duplicate IDs across quick/list/subitem scopes with runtime warnings. |
| R7 | P1 | Done | **Toasts are not reusable and cannot Undo.** | Extracted `ToastHost` with action buttons, Undo support, persistent errors, hover/focus pause, capped stacks, and ARIA alert/status roles; folder creation now offers Undo and the API is reusable by other workflows. |
| R8 | P1 | Done | **Manage Folders counts and Vault & Monitored Folders wording/layout are confusing.** | Manage Folders adds an `Incl. children` / `Direct` asset-count toggle with child-inclusive default and explanatory tooltips. Vault & Monitored Folders wording, folder labels, scan/detach actions, and backup placement under Maintenance were clarified. |
| R9 | P1 | Done | **Trash motion, OGV, 3D parity, and multi-root tuning need cleanup.** | Gallery hygiene reconciliation is scoped to the scanned root with a 10-root regression test; Gallery 3D badges cover GLB/GLTF/OBJ/FBX with poster loading and 0–360° orbit scrubbing; OGV shows an immediate offline system-player fallback; TrashOverlay and SoulReleaseEffect math match vVaultNew. Sidebar motion now ports TrashBlackHole (idle/hover/suspense/consuming/rejected), BlackHoleSuckEffect on pointer drops, and SalvageEctoplasm/SalvageRelease on salvage count changes, with WebGL/CSS fallbacks. Optional Incinerator particles remain out of scope. |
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
- Prompts request normalized type, exact multilingual visible text, richer 2–3 sentence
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
| F6 | P0 | Done | **Reliable uninstall and two-tier offboarding.** | Normal uninstall keeps all data. Explicit `vault.leave` requires typed `LEAVE`, creates `Desktop\vvault_goodbye\<vault>-<timestamp>\` with JSONL/Turtle snapshots, a SQLite backup, managed vault files, README, and a SHA-256 manifest, re-verifies checksums and SQLite integrity, then removes the vault and optionally shared app data/keyring credentials. Settings exposes the flow and MSIX caveat. |
| F7 | P1 | Done | **Multi-language UI.** | Typed i18n catalog (English plus built-in Spanish) with safe English fallback, persisted locale, custom locales, per-key overrides, locale JSON import/export, and placeholder/key validation. Onboarding, Settings navigation, and the Language settings panel are localized; untranslated legacy surfaces remain English. Opt-in AI generation sends only the English UI catalog to the configured provider through `ai.translate_locale` and rejects empty/missing-placeholder results before merging. |
| F8 | P1 | Done | **Privacy, analytics, and data-sharing settings.** | Desktop-only privacy panel with Off default, Manual/Remind/Automatic modes, and opt-in app-info, feature-usage, and reliability category counters. Exact locally queued payload bytes can be previewed, copied, validated, sent explicitly when a release collector exists, or cleared; changing settings clears queue and counters, and Remind snoozes weekly. Payloads use closed fixed schemas and never include paths, names, content, queries, prompts, logs, timestamps, or identifiers. No collector is configured in this build, so Send stays disabled and Automatic performs no capture, queueing, or network work; collector availability requires a compile-time HTTPS endpoint on a release (non-nightly) build. |

## Separate Branch

- **S1 Relationship UX rethink** — dedicated `feat/relations-rethink` branch. Research the
  mental model, vocabulary, inverse labels, visual target picker, drag/context/quick-relate
  flows, bulk actions, undo, and edge management. Deliver design + prototype before production
  implementation; do not mix into 0.5.0 unless separately approved.

## Deferred / Later

- Cross-platform release work and non-Windows ONNX Runtime/Recycle Bin/OCR fixes.
- Automatic 3D companion texture/material/MTL discovery (viewer parity only in 0.5.0).
- Affinity `.afphoto`/`.afdesign`/`.afpub` pure-Rust decoders.
- Infinite Canvas mode.
- Browser extension.
- Vault/folder locking and passkeys.
- Hundreds-of-roots optimization (10s of roots is the practical target).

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
