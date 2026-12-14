<div align="center">

# Visionary Vault

**A fast, non-destructive, zero-sidecar Digital Asset Manager (DAM) built in Rust & Tauri v2.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Alpha](https://img.shields.io/badge/Status-Alpha%200.1.0-orange.svg)](FEATURE_TRACKER.md)
[![Rust](https://img.shields.io/badge/Core-Rust%20%2B%20SQLite%20WAL-000000.svg)](crates/vvault-core)
[![Tauri v2](https://img.shields.io/badge/Shell-Tauri%20v2-24C8DB.svg)](apps/desktop)

</div>

> [!WARNING]
> **Alpha Release (`0.1.0-alpha`)**: Visionary Vault is in active early development. Expect breaking changes, rough edges, and rapid iteration as we stabilize the engine and UI. See the [Feature & Success Tracker](FEATURE_TRACKER.md) for what works today and what is coming next.

---

## Why Visionary Vault?

Most asset managers force a bad trade-off: either lock your files inside a proprietary library folder (duplicating gigabytes of source files) or scatter hidden `.json` sidecars across your project directories.

While Visionary Vault predates TagStudio, its redesigned Rust/SQLite engine draws heavy architectural inspiration from [Discussion #1022](https://github.com/TagStudioDev/TagStudio/discussions/1022) and TagStudio's core data-model ideas — built around a small set of clean primitives:

- **Zero-Sidecar, Multi-Root Architecture**: Attach existing folders anywhere on disk. Visionary Vault **never** writes sidecars or hidden metadata into your media directories.
- **Engineered for 10,000+ Assets**: Pure Rust headless core (`vvault-core`) with a sequential `Dispatcher`, concurrent SQLite WAL read pool, FTS5 full-text search, and virtualized gallery views.
- **BLAKE3 Auto-Relinking & Hardlink Shadow Guard**: Detect moved/renamed files by fast partial BLAKE3 fingerprints, with opt-in zero-KB same-volume hardlink shadows to protect against accidental deletion.
- **OKLab Color DNA & Salvage Yard**: Extract perceptual OKLab palettes for color similarity search, and preserve deleted asset palettes in the Salvage Yard.
- **Git-Friendly Snapshots**: Export deterministic, sorted JSONL and RDF/Turtle (`.ttl`) snapshots for clean version control without binary SQLite diffs.
- **Headless CLI & MCP Server**: Every engine operation is available in `vvault` CLI, HTTP server (`vvault serve`), and stdio Model Context Protocol (`vvault mcp`).
- **Non-Destructive Eagle `.library` Porting**: Inspect and port Eagle libraries with schema diagnostics, Ghost Preview mode, and optional verified cleanup.

---

## Repository Structure

| Path | Description |
| :--- | :--- |
| [`crates/vvault-core`](crates/vvault-core) | Pure Rust headless DAM engine (SQLite WAL + FTS5, BLAKE3, media/thumbnails, Eagle porter) |
| [`crates/vvault-cli`](crates/vvault-cli) | Headless CLI, HTTP media/API server (`vvault serve`), and stdio MCP server (`vvault mcp`) |
| [`apps/desktop`](apps/desktop) | Tauri v2 desktop shell + React/TypeScript UI |
| [`FEATURE_TRACKER.md`](FEATURE_TRACKER.md) | Alpha status, implemented capabilities, and upcoming roadmap |
| [`docs/roadmap`](docs/roadmap) | Post-alpha technical roadmap (including pure-Rust format decoders) |
| [`docs/UBIQUITOUS_LANGUAGE.md`](docs/UBIQUITOUS_LANGUAGE.md) | Domain terminology and architectural contracts |

> **Looking for the original web prototype?** It is preserved on the [`old_Prototype`](../../tree/old_Prototype) branch.

---

## Quick Start (Development)

**Prerequisites:** Rust toolchain (`cargo`), Node.js, `pnpm`, and Tauri v2 Windows prerequisites (WebView2 / MSVC build tools).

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
