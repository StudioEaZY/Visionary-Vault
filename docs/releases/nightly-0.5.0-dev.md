# Visionary Vault Dev 0.5.0-dev — Verified Nightly Build

> **Status:** Verified nightly build (2026-12-30). The nightly installer was built and
> installed as Visionary Vault Dev 0.5.0-dev; the normal Visionary Vault 0.5.0 NSIS
> bundle was also built and production assets exclude nightly-only tuning.

## Added

- Canonical categorized backlog and release documentation.
- User-level AI provider configuration, legacy per-vault migration, channel-scoped keyring fallback, and canonical channel AppData for logs/models/cache.
- Schema v8 metadata foundations, including annotation, external metadata, root-policy, deletion-review, and high-signal AI knowledge columns with FTS indexing.
- Theme-aware Lightbox tokens with an opaque media matte and readable light/custom-theme Markup controls.
- Cleaner Gallery item context menu grouping with maintenance actions moved below everyday actions.
- Shared media playback coordination and Lightbox/Inspector auto Picture-in-Picture on backgrounding.
- Inline NewFolder creation directly in the vault tree, replacing the create-folder modal.
- Deduplicated multi-select Inspector with real aggregate Properties and the destructive action placed before Properties.
- High-signal Batch Vision Handoff tiers with live progress, token/ETA tracking, pause/cancel, error recovery, and enriched-item previews.
- Multi-select Batch Describe with exact tile manifests, cached knowledge reuse, tier choice, skipped-item reporting, and per-item/all note append.
- Unified Organize with AI replacing separate tag/folder suggestion actions, including existing-first matches and per-item/all apply.
- Markup annotation CRUD API with temporal ranges and compatibility for legacy Lightbox comments.
- Full Lightbox Markup tools, styling, edit/delete, undo/redo, and draggable timeline ranges.
- Deduplicated context menus with grouped maintenance actions and duplicate-ID sanitization.
- Nearest-visible selection recovery when searches or filters hide the active selection.
- Folder count-mode clarity and Vault & Monitored Folders wording, plus AWE stacked-panel bridge polish.
- Broader deterministic JSONL/Turtle snapshots with secret redaction, atomic export, and import dry-run/merge/replace.
- Snapshot import preview and merge/replace controls in Settings.
- Verified Permanent Leave bundle under `Desktop\vvault_goodbye\` before vault/app-data/credential removal.
- EXIF/XMP metadata extraction and Properties refresh.
- Batched missing-file review with configurable threshold and confirmed move-to-Trash.
- Off-by-default daily Windows Task Scheduler sweep (review-only, never auto-deletes).
- Normal uninstall removes the scheduled review tasks without touching vault or app data.
- Optional Git/GitHub snapshot sync using system Git credentials, no force-push.
- Cloud-only files can be downloaded explicitly with timeout/retry and cached previews; scans stay network-free.
- Cloud-synced folders are detected and labeled in Monitored Folders; snapshot bundles can be written to and restored from a cloud folder with checksum manifests and honest transfer status.
- Separate Vault and Gallery onboarding with create/open/monitor paths, persisted Smart/Copy/Track drop policy, default-yes 8-second local model/index countdown, OCR fallback, and a Google AI Studio keyring walkthrough.
- Typed multi-language foundation with English fallback, persisted locale/overrides, validated locale import/export, and opt-in AI locale generation; onboarding and Language settings are localized.
- Off-by-default privacy settings with opt-in modes/categories, exact local payload preview, a bounded queue, weekly reminder, and no automatic collector unless a release HTTPS endpoint is configured.
- Multi-root scan cleanup (scoped Gallery reconciliation plus 10-root coverage), 3D card parity, explicit offline OGV fallback, and matched Trash/Salvage motion including sidebar black-hole states, drop suck, ectoplasm/release, and overlay/soul effects.
- Reusable action toasts with Undo support and hover/focus pause.
- Planned per [`docs/BACKLOG.md`](../BACKLOG.md): onboarding, EXIF/XMP, complete Git-friendly
  snapshots, cloud-synced folder support, mass-deletion review, two-tier offboarding,
  multi-language support, and privacy/data-sharing controls.

## Changed

- Nightly identity is **Visionary Vault Dev 0.5.0-dev**.
- Search tuning remains available to nightly users but is compiled out of normal builds.
- Update channel selection is now stable-only for normal builds.

## Fixed

- Shadow Guard deactivation no longer leaves avoidable shadow links behind; recoverable or diverged conflicts remain protected for explicit resolution.
- OKLab palette extraction now backfills from cached thumbnails when a thumbnail already exists.
- Stray video/audio playback no longer continues after leaving Inspector or Lightbox contexts.
- Stale documentation status for completed semantic search and theme editing.

## Verification

- `cargo test --workspace --offline -j 1` passed (all unit, integration, CLI, desktop,
  and doc-test targets).
- `cargo clippy --workspace --all-targets --offline -j 1 -- -D warnings` passed cleanly.
- `pnpm --dir apps/desktop typecheck` passed.
- Nightly web build and NSIS installer produced
  `target/nightly/bundle/nsis/Visionary Vault Dev_0.5.0-dev_x64-setup.exe` and installed
  `%LOCALAPPDATA%\Visionary Vault Dev\vvault-desktop.exe` at version `0.5.0-dev`.
- Normal release build produced
  `target/release/bundle/nsis/Visionary Vault_0.5.0_x64-setup.exe`; its production
  assets do not include the nightly-only `BrainTuningLab` chunk.

## Deferred / Known Limits

- Cross-platform release testing and non-Windows semantic runtime fixes remain scheduled
  for the following cross-platform build.
- Automatic 3D companion texture discovery remains deferred.
- The separate relationship-UX branch is research-only until its design is approved.
