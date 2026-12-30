# Release v0.5.0
## December 30, 2026 • View on GitHub

Visionary Vault 0.5.0 introduces a centralized, resilient multi-stage Asset Brain (`asset_pipeline_state`), fixes misnamed image decoding (such as JPEG files saved with `.png`), removes missing files from all Gallery views and prunes unmodified missing entries in Gallery Vaults, moves and redesigns **Batch Vision Handoff** inside **Local Brain & OCR**, and delivers a larger, real-screenshot 5-step onboarding carousel with a mandatory folder-first reading timer, folder attachment substep, smart Gallery status, and all-provider AI key setup.

## Highlights

### Centralized Asset Brain & Search
• Introduces the `asset_pipeline_state` table tracking every active asset independently across all six stages (`thumbnail`, `oklab`, `ocr`, `visual_hash`, `semantic`, `cloud_vision`) with exact `source_sig` file versioning.
• Preserves `ready` and `failed` rows across app restarts and normal reconciles so corrupted files never retry infinitely and already-indexed files are never redone unless modified or forced.
• Automatically marks newly added (`N+1`) and modified entries `pending` after scans and wakes background engines unless the Brain is paused (`brain_paused`, persisted across restarts).
• Adds `semantic.stage_failed_items` and `semantic.retry_failed` so users can inspect exact error reasons and retry any failed stage individually or in bulk.
• Redesigns **Settings > Search & AI > Overview** with a live 6-stage progress matrix, **Pause/Resume Brain**, clickable failed-item inspection with **Retry**, and one unified **Global Reindex** button (`Click` = smart catch-up, `Shift+Click` = force full rebuild).
• Moves **Batch Vision Handoff (High-Signal Tiers)** back into **Local Brain & OCR** and connects it directly to the `cloud_vision` Brain stage with live ready/pending/failed counts, error viewer, Retry Failed, and an explicit **Manual (Default) | Automatic** toggle so tokens are only spent on new/modified pending files when opted in.

### Image Decoding, Missing Files & Gallery Hygiene
• Replaces extension-based `image::open` / `image::image_dimensions` calls across `vvault-core` with content-sniffed `open_image_sniffed` and `sniff_image_dimensions`, fixing misnamed files such as JPEGs saved with a `.png` extension (`upscale_image_03.png`).
• Excludes `link_status = 'missing'` from every active-entry query in `search.rs` (window, facets, tag/type/color counts, FTS, trigram, semantic vectors, and card hydration) while keeping **Missing / Relink** intact.
• Updates `reconcile_gallery_standards_for_root` so Gallery Vaults automatically prune unmodified missing entries whenever their root directory is mounted, while keeping any missing entry that has user tags, notes, links, relations, or custom fields.

### Onboarding Overhaul
• Expands the onboarding modal (`min(1080px, 95vw)`, `94dvh`) with a sleek 5-step progress stepper, dark/light theme preview toggle on Step 1, and real website screenshots with a bottom gradient fade.
• Redesigns Step 2 (**Folder-First**) with custom folder-in-place and loose-file diagrams, a crisp one-sentence explanation, and a mandatory 5-second reading timer.
• Redesigns Step 3 (**Your Vault**) with a Create New Vault card, Detected Vaults grid with active indicator, Open by Path expander, and styled Step 3b (**Attach Folders**) substep.
• Makes Step 4 (**Gallery**) a standard non-optional experience in a 2-column media-folder card grid, tracking both folder changes and `gallery_standards_version` codebase updates (`Update Available` vs `Ready`).
• Redesigns Step 5 (**Search & AI**) in a 2-column layout with background model download + indexing emitting live bottom-right progress toasts, a 3-second opt-out warning explaining on-device 4 GB RAM ML + OCR vs separate cloud AI, all supported AI providers (defaulting Gemini to `gemini-2.5-flash-lite`), and an inline **Get Free Key from Google** walkthrough.

### Schema v9 & Sync Reliability
• Bumps vault schema from `v8` to `v9` so every existing vault automatically creates `asset_pipeline_state` on open (fixing `no such table: asset_pipeline_state`).
• Backfills `asset_pipeline_state` on vault open (with live fallback counts in `build_pipeline_overview`) so **Overview** and **Local Semantic Brain** always agree per vault.

### Earlier 0.5.0 Highlights
• Idle CPU and memory optimizations (`Condvar` wakeups, lowered SQLite mmap/cache footprint, WebGL pause on blur/hidden/reduced motion), `psd-0.3.5` panic hardening, and `has_relations` SQL fix.
• Inspector multi-select batch loading, OKLab farthest-point 5+2 multi-select palette, hidden custom fields fix, hover-only video controls, and clean 3-button AI Studio.
• Lightbox video markup pointer-capture overlay, reliable repeat auto Picture-in-Picture, `Manage Folders` default `Folders only`, Gallery empty-canvas `Display`/`Sort by`/`Group by` submenu cutouts, reactive `useI18n()`, `90s` hard toast cap, `VaultManagerModal` redesign, AWE rectangular reorderable tabs, NSIS uninstaller cleanup hook, and local-only 30-day privacy Remind flow.

## Development
• Adds unit tests for `jpeg_saved_as_png_sniffs_and_generates_thumb_and_palette`, `gallery_reconcile_prunes_unmodified_missing_and_keeps_modified_missing`, `reconcile_preserves_ready_and_failed_and_detects_new_and_modified`, `force_reconcile_resets_ready_stages`, `search_window_excludes_missing_entries`, `has_relations_filter_uses_real_schema_columns`, and `extract_psd_preview_png_handles_malformed_psd_without_panic`.
• Verified with `cargo test -p vvault-core --lib`, `cargo clippy -p vvault-core -p vvault-desktop --lib --bins -- -D warnings`, `pnpm --dir apps/desktop typecheck`, and `pnpm --dir apps/desktop build`.
