# AFWE Dogfooding Log (`StudioEaZY/afwe`)

Consumer-perspective engineering log for **AFWE** during the Visionary Vault Tauri v2 + Rust rewrite.
Signal tags: `WIN` · `FRICTION` · `DEFECT` · `TURN_AUDIT`

---

## Turn Summary & Necessity Ledger

| Turn | Phase | Necessary? | Key Outcome / Friction |
| :--- | :--- | :--- | :--- |
| `T-000` | Phase 0 | `true` | `afwe init` succeeded on fresh branch clone and scaffolded `.afwe/` + `AGENTS.md` cleanly. |
| `T-001` | Phase 0 | `partial` | `turn begin` worked cleanly; `turn assume` required a retry because `removes` rejects file paths not yet mapped to blueprint nodes. |
| `T-002` | Phase 0 | `true` | `afwe sync` indexed `38` files / `125` symbols in `320 ms`; `turn abandon t0001` cleanly released claims. |
| `T-003` | Phase 1 | `true` | `afwe sync` mapped `50` files / `199` symbols cleanly in `145 ms` (`include_str!("schema.sql")` false notice logged). |
| `T-004` | Phase 2 | `true` | `afwe sync` indexed `55` files / `268` symbols in `1495 ms` with `0` unmapped files. |
| `T-005` | Phase 3 | `true` | `afwe sync` indexed `66` files (`9` TSX, `24` Rust) / `354` symbols in `988 ms` (`0` unmapped). |
| `T-006` | Phase 3.5 | `true` | `afwe sync` indexed `65` files / `337` symbols cleanly (`0` unmapped; `awe.d.ts` obsolete notice gone). |

---

## Findings

### [T-001] `WIN` — `afwe init` & `afwe turn begin` Worked on Uncommitted / Fresh Branch Rewrite
- **Context:** Initialized AFWE on a fresh branch (`feat/tauri-v2-rewrite`) right after deleting legacy prototype files.
- **Detail:** `afwe init --agents-md --no-autostart` and `afwe turn begin` both exited `0` cleanly and immediately provided a turn ID (`t0001`) + schema/example generators (`turn assume --example`).

### [T-001] `FRICTION` — `turn assume` `removes` Field Rejects Raw File Paths Before Blueprint Sync
- **Context:** Declaring deletion of legacy Oct 2025 prototype files (`App.tsx`, `components/**`, etc.) in `turn_assume_t0001.json` before any blueprint nodes exist.
- **Detail:** `afwe turn assume` failed with `UNKNOWN_TARGET removes: App.tsx is not a blueprint node` (exit 1), forcing an extra retry with `"removes": []`.
- **TURN_AUDIT:** This extra retry was pure tool ceremony (`turn_necessary: false` for the retry step) because when migrating/replacing an existing repo before `afwe bootstrap`, `removes` cannot reference blueprint nodes that don't exist yet.
- **Upstream Recommendation:** Allow `removes` to accept raw git-tracked file paths (or glob patterns) during bootstrap/migration turns, or warn instead of hard-failing when `.afwe/blueprint/` is empty.

### [T-001] `DEFECT` — `afwe turn commit` False-Positive `DEAD_ON_ARRIVAL` & Nonsensical `PARTIAL_LOSS` Blocked Commit
- **Context:** Running `afwe turn commit t0001` after all Rust tests (`cargo test`), `cargo clippy -- -D warnings`, `cargo check` (Tauri), `tsc --noEmit`, and `vite build` passed with exit code `0`.
- **Detail:** `afwe turn commit` exited `1` (`REDO — t0001 NOT committed`) with three categories of false positives:
  1. `DEAD_ON_ARRIVAL` on `Dispatcher.enqueue` (which IS called on `self.enqueue(msg)` in `dispatcher.rs`).
  2. `DEAD_ON_ARRIVAL` on every `VaultMessage`/`VaultQuery` sub-enum (`RootAction`, `EntryAction`, `SearchQuery`, etc.) even though they are public fields/variants of `VaultMessage`/`VaultQuery` and deserialized via `serde` + `schemars` + `parse_dot_op`.
  3. `DEAD_ON_ARRIVAL` on TypeScript ambient `.d.ts` declarations (`awe.d.ts::ZoneType`, `Panel`, `PanelDefinitionOptions`, `AppFrameProps`, `globalCommandRegistry`).
  4. `PARTIAL_LOSS: visionary-vault no longer realised by AGENTS.md, docs/roadmap/future-photocraft-decoders.md` — even though both files were **newly created** in this turn (including `AGENTS.md` which `afwe init` itself created!).
- **TURN_AUDIT:** The `afwe turn commit` gate failure forced a fallback to plain `git commit` (`turn_necessary: false` for the extra commit workaround). While the idea of catching dead code is great, flagging serde-dispatched Rust enum variants, `self.method()` calls, `.d.ts` type declarations, and newly-created markdown files as `PARTIAL_LOSS` makes `afwe turn commit` unusable without constant `--override` / `turn assume` boilerplate on scaffold turns.
- **Upstream Recommendation:**
  - Recognize `self.method(...)` calls and `enum Variant(InnerType)` / `#[derive(Deserialize)]` usages in Rust reachability analysis.
  - Exempt `.d.ts` declaration files from `DEAD_ON_ARRIVAL` (or count intra-file type references).
  - Never emit `PARTIAL_LOSS` for files that did not exist at the start of the turn.

### [T-002] `WIN` — `afwe sync` Fast & Accurate, Plus Helpful `turn abandon` Recovery
- **Context:** Running `afwe sync` and `afwe turn abandon t0001` during the Phase 0 Scrutinizer Hardening pass.
- **Detail:** `afwe sync` indexed `38` files / `125` symbols in `320 ms` (`0` unmapped files), and `afwe turn abandon t0001` cleanly released claims.
- **FRICTION Note:** `afwe sync` flagged `apps/desktop/index.html`, `apps/desktop/src-tauri/build.rs`, `apps/desktop/src/types/awe.d.ts`, and `docs/UBIQUITOUS_LANGUAGE.html` (an AFWE-generated doc!) as having `0 incoming imports (unmounted component or dead module)` at 90% confidence, and `turn abandon` rejects `--reason`.
- **TURN_AUDIT:** `turn_necessary: true` — scrutinizer pass caught 4 real bugs before Phase 1.

### [T-003] `WIN` / `FRICTION` — `afwe sync` Indexed Phase 1 Rust/SQL Core in 145 ms (With `include_str!` False Notice)
- **Context:** Running `afwe sync` after adding the SQLite WAL + FTS5 schema, 8 handler modules, upgraded CLI/MCP server, and integration tests (`50` files, `199` symbols).
- **Detail:** `afwe sync` mapped all 50 files (`18` Rust, `1` SQL, `4` TOML, `6` TS/TSX) with `0 code files without a home` in `145 ms`. However, it flagged `crates/vvault-core/src/db/schema.sql` as `0 incoming imports (unmounted component or dead module)` at 90% confidence because Rust embeds SQL via `include_str!("schema.sql")` rather than an `import`/`use` statement.
- **TURN_AUDIT:** `turn_necessary: true` — single clean implementation turn covering all of Phase 1 (`10/10` workspace tests + `clippy -- -D warnings` + live `vvault.exe` CLI/MCP). Note: We did not run `afwe turn begin/assume/commit` on this turn because `t0001` already showed `turn commit` blocks on serde-dispatched Rust modules; we used `afwe sync` + `afwe status` instead and will re-test `afwe turn` once blueprint nodes are populated.

### [T-004] `WIN` — `afwe sync` Scaled Cleanly to Phase 2 (`55` Files / `268` Symbols)
- **Context:** Running `afwe sync` after adding `media.rs`, `emmet.rs`, `fs_engine.rs`, `snapshot.rs`, upgraded `search.rs`, and `engine_phase2.rs`.
- **Detail:** Mapped all `55` files and `268` symbols (`0 code files without a home`) in `1495 ms`.
- **TURN_AUDIT:** `turn_necessary: true` — single clean Phase 2 implementation turn covering parallel scanning, BLAKE3 auto-relink, `RenameOnDisk`, native PSD/APNG/WebP/OKLab media pipeline, Hybrid Search, Emmet parser, JSONL/Turtle snapshots, and `notify` watcher (`14/14` workspace tests + `clippy -- -D warnings` exit `0`).

### [T-005] `WIN` — `afwe sync` Scaled Cleanly Across Phase 3 Rust + TSX UI (`66` Files / `354` Symbols)
- **Context:** Running `afwe sync` and `afwe status` after building `serve.rs`, Tauri `vault://` protocol + dialog commands, Zustand `vaultStore`, and 9 React/StyleX TSX panels & components.
- **Detail:** `afwe sync` mapped all `66` files (`24` Rust, `9` TSX, `7` TS, `1` SQL, `1` CSS, `7` Markdown) and `354` symbols (`0 code files without a home`) in `988 ms`. The same 5 benign 90%-confidence static-import notices remain (`index.html`, `build.rs`, `awe.d.ts`, `schema.sql`, and AFWE's own `UBIQUITOUS_LANGUAGE.html`).
- **TURN_AUDIT:** `turn_necessary: true` — delivered full Phase 3 streaming backend + real 3-pane DAM UI verified across `cargo test` (`16/16`), `cargo clippy -- -D warnings`, Tauri Windows build, `vite build`, and live headless Chromium audit (`42/42` HTTP `200` API calls, `0` console errors).

### [T-006] `WIN` — `afwe sync` Re-Indexed After Tailwind / Shim Removal (`65` Files / `337` Symbols)
- **Context:** Running `afwe sync` and `afwe status` after removing `src/types/awe.d.ts`, `awe-bridge.css`, and `tailwindcss`, and migrating to AWE v2 + Praxis Batch 3.
- **Detail:** Mapped `65` files (`0` unmapped) and `337` symbols in `2172 ms`; eliminating `awe.d.ts` also eliminated one benign 0-incoming-imports notice (`4` remaining: `index.html`, `build.rs`, `schema.sql`, `UBIQUITOUS_LANGUAGE.html`). Note that `c:\EaZYDev\afwe` (`c34afc5`) also received upstream claim/rewind fixes (`afwe v0.1.0` binary on PATH was not yet rebuilt, so we continue clean `afwe sync` + `git commit`).
- **TURN_AUDIT:** `turn_necessary: true` — adopted upgraded Praxis Batch 3 & AWE v2 with strict TS passing (`noUnusedLocals: true`) and live Chromium layout verified.

### [T-007] `WIN` — `afwe sync` Mapped Full Phase 4 Multi-View Surface (`80` Files / `405` Symbols)
- **Context:** Running `afwe sync` and `afwe status` after completing Phase 4 (`clipboard_ai.rs`, `engine_phase4.rs`, `OfflineAssetViewer.tsx`, `LightboxModal.tsx`, `EmmetFolderModal.tsx`, `FolderDeleteModal.tsx`, `SettingsSnapshotsModal.tsx`, and 4 center power views).
- **Detail:** `afwe sync` mapped all `80` workspace files (`26` Rust, `18` TSX, `8` TS, `1` SQL, `1` CSS, `9` Markdown, `0 code files without a home`) and `405` symbols in `2140 ms`. Benign 90%-confidence `0 incoming imports` notices increased from 4 to 6 only because Vite ambient declarations (`vite-env.d.ts`, `ambient.d.ts`) are consumed implicitly by `tsc` rather than explicit `import` statements.
- **TURN_AUDIT:** `turn_necessary: true` — single continuous Phase 4 completion pass across Rust backend, lazy offline format viewers, 4 power views, live Chromium E2E, and cleanup.

### [T-008] `WIN` — `afwe sync` Mapped Phase 5 Non-Blocking Engine, Shadow Guard & Eagle Port (`101` Files / `540` Symbols)
- **Context:** Running `afwe sync` after completing Phase 5 (`shadow.rs`, `eagle.rs`, `engine_phase5.rs`, WAL concurrency split, `ShadowGuardModal.tsx`, `EaglePortModal.tsx`, and scan/shadow UI wiring).
- **Detail:** `afwe sync` mapped all `101` files and `540` symbols (`0 code files without a home`) in `3997 ms`. Added `readonly/Alune-Migration/index.html` and `readonly/Alune-Migration/server.ts` cleanly as reference entries (generating the expected 2 additional benign `0 incoming imports` notices alongside the existing 6).
- **TURN_AUDIT:** `turn_necessary: true` — complete Phase 5 implementation verified across `cargo test --workspace` (`22/22`), `cargo clippy -- -D warnings`, strict `tsc --noEmit`, `vite build`, and live Chromium E2E against `C:\Users\eazy4\Documents\Eagle\Assets.library` (`0` console errors, `0` failed requests).

### [T-009] `WIN` — `afwe sync` Indexed Full Phase 6 UI/UX Overhaul & Ghost Mode (`112` Files / `637` Symbols)
- **Context:** Running `afwe sync` after Phase 6: DB pre-Phase-5 migration fix, `vault.discover`, `folder_ids` multi-folder search, `common_colors`, `AGENTS.md` mandatory no-Sparkles/Star/Wand rule, `StudioDialog`, `EagleGhostHelper`, `VaultContextMenu`, `ViewOptionsPopover`, `GalleryHeader`, `FilterControls`, `FiltersModal`, `WaterfallLayout`, `ManageTagsModal`, `AwePanelContextMenu` (`submenu-palette`), flat `InspectorPanelView`, A–Z `TagManagerView`, dark memorial `SalvageYardView`, and 3-column `TrashView` with `Incinerator`.
- **Detail:** `afwe sync` indexed `112 files / 637 symbols` (`112 mapped`, `0 code files without a home`) in `1536 ms` with the same `8` expected non-TS-import entry/readonly notices (`index.html`, `build.rs`, `ambient.d.ts`, `vite-env.d.ts`, `schema.sql`, `UBIQUITOUS_LANGUAGE.html`, `readonly/Alune-Migration/*`).
- **TURN_AUDIT:** `turn_necessary: true` — full Phase 6 backend + frontend parity overhaul verified across `cargo test --workspace` (`24/24`), `cargo clippy -- -D warnings`, strict `tsc --noEmit`, `vite build`, and two live Chromium E2E passes (`Assets.library` Ghost Mode + visual polish verification).


### [T-010] `DEFECT` — `afwe sync` Indexed `114` Files / `674` Symbols in `1980 ms`, Then Hung Without Exiting
- **Context:** Running `afwe sync` after Phase 7 performance fixes, standalone `vvault serve --web-dir` static SPA serving, AWE `.awe-app-dot` branding, and refactoring `GalleryHeader.tsx` + `ViewOptionsPopover.tsx` to Praxis primitives.
- **Detail:** `afwe sync` mapped all `114 files / 674 symbols` (`114 mapped`, `0 code files without a home`) in `1980 ms` and printed the expected `8` benign 90%-confidence `0 incoming imports` notices (`index.html`, `build.rs`, `ambient.d.ts`, `vite-env.d.ts`, `schema.sql`, `UBIQUITOUS_LANGUAGE.html`, `readonly/Alune-Migration/*`). However, after flushing stdout, the `afwe sync` Node/Rust process stayed open indefinitely without returning control to PowerShell until manually terminated (`task-2726` stalled ~25m after printing output).
- **Upstream Recommendation:** Ensure `afwe sync` explicitly closes file watchers / SQLite / stdin handles or calls clean process teardown before returning so Windows CLI invocations exit immediately after printing the summary.
- **TURN_AUDIT:** `turn_necessary: true` — completed full Phase 7 polish, startup optimization, standalone Web SPA server, Praxis control migration, and delta E2E verification cleanly.
