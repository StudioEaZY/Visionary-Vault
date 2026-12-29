# Roadmap: Mass Deletion Scheduler & Graceful Uninstall Export

> **Status: Planned for 0.5.0 nightlies (F5/F6 in [`../BACKLOG.md`](../BACKLOG.md)).**
> The requirements below remain the design baseline; settings, review dialog, two-tier
> offboarding, and the optional default-off Windows scheduler are in scope.

## 1. Mass Deletion Scheduler
When a user deletes a batch of indexed files outside Visionary Vault (for example, clearing a folder in File Explorer):
- Batch the resulting Shadow Guard / missing-file events instead of spamming one prompt per file.
- Surface a single scheduled review dialog whose default suggestion is to also remove the deleted items from Visionary Vault (while still allowing restore or keep-metadata-only choices).
- Keep the scheduler configurable (quiet batching window, threshold count before grouping, and mass-apply actions).

## 2. Uninstall & Shadow Guard Lifecycle (Non-Invasive)
- **Do not leave background hooks after uninstall.** Triggering Visionary Vault after a user has already uninstalled it would feel invasive and violate clean-uninstall expectations (especially on Microsoft Store / MSIX).
- Instead, provide a **graceful uninstall / offboarding wizard** (and a matching "Prepare to Uninstall / Export Vault" button in Settings for MSIX users, since MSIX uninstallers do not run custom interactive prompts):
  - Ask what to do with **Shadow Guard hardlinks** and managed library files.
  - Offer one-click **Move library files to Desktop** (into a timestamped folder) so no media is silently stranded or lost.
  - Export useful SQLite metadata (tags, virtual folders, notes, links, OKLab palettes, custom fields, and relations) to portable **JSON** so users can reuse or migrate their library with any other tool.

## 3. Clean AppData Footprint Follow-Up
- Consolidate `%LOCALAPPDATA%\vVault` logs into the single `StudioEaZY.VisionaryVault` folder so MSI/NSIS installs only create one app-data directory.
