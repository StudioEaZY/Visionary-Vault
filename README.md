<div align="center">

# Visionary Vault

**A fast, non-destructive, zero-sidecar Digital Asset Manager (DAM) built in Rust and Tauri v2.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Alpha](https://img.shields.io/badge/Status-Alpha%200.1.0-orange.svg)](FEATURE_TRACKER.md)
[![Rust](https://img.shields.io/badge/Core-Rust%20%2B%20SQLite%20WAL-000000.svg)](crates/vvault-core)
[![Tauri v2](https://img.shields.io/badge/Shell-Tauri%20v2-24C8DB.svg)](apps/desktop)

<br />

<img src="docs/assets/screenshot-main.jpg" alt="Visionary Vault Desktop Workspace" width="100%" />

</div>

> [!WARNING]
> **Alpha Release (`0.1.0-alpha`)**: Visionary Vault is in active early development. Core workflows are usable and tested at 10,000+ asset scale, while a lot more is still in the works (hundreds of tracked folders per vault, an everyday default gallery experience, pure-Rust creative format decoders, and cross-platform builds). Expect rough edges and rapid iteration. See [FEATURE_TRACKER.md](FEATURE_TRACKER.md) for what works today and what is next.

---

## Why Visionary Vault?

Most asset managers force an ugly trade-off: either lock your files inside a proprietary library folder (duplicating gigabytes of source files) or scatter hidden sidecar files across your project directories.

Visionary Vault is built around a tight set of core primitives instead of piling up one-off features:

- **Zero-Sidecar, Multi-Root Vaults**: Attach existing folders anywhere on disk. Visionary Vault never writes sidecars or hidden metadata into your media directories.
- **Default Gallery Vault & River View**: Automatic setup points a dedicated Gallery Vault at standard Pictures, Videos, Downloads, ShareX, OneDrive Pictures, and local Google Drive, iCloud Photos, and Dropbox photo folders. River is a virtualized row-justified layout that preserves both landscape and portrait aspect ratios without cropping thumbnails.
- **Gallery-Native Drag & Drop**: Drop OS files or folders onto the window, or drag selections onto virtual folders and Library Views such as Trash, Uncategorized, Untagged, and Tag Manager.
- **Built for 10,000+ Assets**: A pure Rust headless core (`vvault-core`) using a sequential `Dispatcher`, concurrent SQLite WAL reads, FTS5 full-text search, and virtualized gallery layouts.
- **BLAKE3 Auto-Relinking & Hardlink Shadow Guard**: Fast partial BLAKE3 fingerprints detect moved or renamed files, with opt-in zero-KB same-volume hardlink shadows to protect against accidental external deletion.
- **OKLab Color DNA & Salvage Yard**: Automatic perceptual OKLab palette extraction for color similarity search, plus a Salvage Yard that preserves palettes from deleted assets.
- **Git-Friendly Snapshots**: Deterministic, sorted JSONL and RDF/Turtle (`.ttl`) exports so metadata can live in version control without binary SQLite diffs.
- **Headless CLI, HTTP & MCP**: Every engine operation is projected 1:1 to `vvault` CLI, an HTTP media/API server (`vvault serve`), and a stdio Model Context Protocol server (`vvault mcp`).
- **Non-Destructive Eagle `.library` Porting**: Inspect and port Eagle libraries with schema diagnostics, read-only Ghost Preview mode, and verified cleanup audits.

---

## Installation & First-Time Setup

Getting started takes less than a minute:

1. **Install Visionary Vault**: Download and run the Windows installer (`Visionary Vault_*_x64-setup.exe`) from Releases, or build it locally from source below.
2. **Create Your Vault**: Launch the app, open **Manage Vaults**, type a name for your vault, pick a storage preset (`Documents`, `AppData`, or custom path), and click **Create Vault**.
3. **Add Your Files**:
   - **Point at existing folders**: Attach one or more folders under **Attached Roots** and click **Scan All**. Your original files stay untouched where they live.
   - **Or port an Eagle `.library`**: Click **Port Eagle .library...** to preview the folder tree and diagnostics in read-only Ghost Mode before porting.
4. **Browse, Tag & Filter**: Use the left Vault Tree, color/dimension/tag filters, `Ctrl+K` command palette, or Spacebar Lightbox. Your last vault, filters, and display options are remembered automatically on next launch.

---

## What's Next (Roadmap Highlights)

- **Hundreds of Tracked Folders per Vault**: Scale multi-root tracking, scanning, and filesystem watching so a single vault can effortlessly index hundreds of folders at once.
- **Pure-Rust Creative Format Decoders**: Read-only layer and composite previews for proprietary formats like `.afphoto`, `.afdesign`, and `.afpub` (see [docs/roadmap/future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md)).

Full milestone details live in [FEATURE_TRACKER.md](FEATURE_TRACKER.md).

---

## Built With Our Own Stack (Dogfooding)

Visionary Vault also serves as a live proving ground for our internal studio tools. Building a real 10k+ asset desktop app on top of them surfaced both real wins and real friction (full logs live in [`docs/dogfooding/`](docs/dogfooding)):

- **AWE (`@awe/core`, `@awe/dom`, `@awe/react`)**: Powers the docked multi-pane workspace, custom window chrome, panel collapsing, and command bus. Moving to AWE v2 dropped Tailwind completely, cut bundle size, and handled multi-view panel switching cleanly. On the pain side, default `SeamGrid` fractional weights under `1fr` left dead space when sidebars hit `minWidth`, and layout serialization still needs engine-level fixes to preserve exact sidebar pixel widths and collapsed rail state across resizes.
- **Praxis (`@praxis/core`, `@praxis/themes`)**: Supplies the adaptive desktop/web/mobile components, StyleX tokens, and specular surface materiality. Once Batch 3 landed, it eliminated all Astryx component fallbacks and passed strict TypeScript cleanly. The main friction points were bridging Praxis noise/gradient styles into external shells like `.awe-panel`, and `PraxisSelect` menus portaling at `z-index: 140` behind native Top Layer dialogs.
- **AFWE (`.afwe/`)**: Kept the rewrite indexed and structurally mapped (sub-second symbol sync across Rust and TypeScript). Early on, strict blueprint gates (`DEAD_ON_ARRIVAL` on serde-dispatched Rust enums and `PARTIAL_LOSS` on freshly created files) caused enough ceremony that we had to fall back to plain git commits during heavy scaffolding.

---

## Repository Structure

| Path | Description |
| :--- | :--- |
| [`crates/vvault-core`](crates/vvault-core) | Pure Rust headless DAM engine (SQLite WAL + FTS5, BLAKE3, safe thumbnails, Eagle porter) |
| [`crates/vvault-cli`](crates/vvault-cli) | Headless CLI, HTTP media/API server (`vvault serve`), and stdio MCP server (`vvault mcp`) |
| [`apps/desktop`](apps/desktop) | Tauri v2 desktop shell + React/TypeScript UI |
| [`FEATURE_TRACKER.md`](FEATURE_TRACKER.md) | Alpha status, implemented capabilities, and roadmap guide |
| [`docs/roadmap`](docs/roadmap) | Post-alpha technical roadmap (including pure-Rust creative format decoders) |
| [`docs/dogfooding`](docs/dogfooding) | Engineering logs for AWE, Praxis, and AFWE |
| [`docs/UBIQUITOUS_LANGUAGE.md`](docs/UBIQUITOUS_LANGUAGE.md) | Domain terminology and architectural contracts |

> **Looking for the original web prototype?** It is preserved on the [`old_Prototype`](../../tree/old_Prototype) branch.

---

## Build From Source (Development)

**Prerequisites:** Rust toolchain (`cargo`), Node.js, `pnpm`, and Tauri v2 platform prerequisites (WebView2 and MSVC build tools on Windows).

```powershell
# Verify Rust core & CLI
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo run -p vvault-cli -- ops --json

# Verify & run Desktop UI
pnpm install
pnpm --dir apps/desktop typecheck
pnpm tauri:dev
```

To build a Windows NSIS installer:

```powershell
pnpm --dir apps/desktop tauri build --bundles nsis
```

---

## Project Stance

Before opening an issue or pull request, read this. It will save both of us time.

### 1. Code Only. No Politics.
This repository exists to build and maintain software. It is not a soapbox, a bulletin board, or a venue for activism. We do not care where you are from, what you believe, or how noble your cause is. Keep politics, ideology, and outside disputes out of issues, pull requests, and discussions. Good causes have their own platforms; this is not one of them.

### 2. Restraint Over Bloat
The default answer to a feature request is no. This project will not turn into a bloated mess trying to please everyone. That does not mean new features are off the table, only that we prioritize a tight, well-structured codebase over a long feature list. Every line of code has to earn its maintenance cost. In practice, a pull request that deletes code or simplifies architecture has a much better chance of getting merged than one that adds new surface area.

### 3. Generalize, Do Not Accumulate
If a hundred people propose a hundred niche features, we will not build a hundred toggles. When we do add something, we look for the single, clean abstraction that solves 99% of those use cases at once. Bring us clear problems and underlying patterns, not narrow feature wishlists.

### 4. Output Over Origin
We do not care whether a human, an AI, or both drafted your issue or pull request. What matters is whether the idea is sound, the diff is lean, and you actually understand what you are submitting. Low-effort slop gets closed immediately, regardless of who typed it. Sharp, disciplined work gets reviewed, regardless of what tools helped produce it.

## Ground Rules

* **Strictly apolitical:** No politics, activism, or outside causes, no matter how worthy. Code only.
* **Restraint over bloat:** Most feature requests will be declined. We protect structural clarity above all else, and deleting code is more likely to get merged than adding it.
* **Primitives over patches:** We will not bolt on 100 specific features when one generalized design can handle 99% of them.
* **Merit over origin:** Human-written or AI-assisted makes no difference here. Bring sharp thinking, minimal diffs, and zero slop.

---

## License

Licensed under the [MIT License](LICENSE).
