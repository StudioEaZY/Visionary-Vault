<div align="center">

# Visionary Vault

**A fast, visual file organizer that doesn't move your files, built for designers, artists, and anyone drowning in reference folders.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Alpha](https://img.shields.io/badge/Status-Alpha%200.1.0-orange.svg)](FEATURE_TRACKER.md)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D4.svg)](https://github.com/StudioEaZY/Visionary-Vault/releases)
[![Built with Rust & Tauri](https://img.shields.io/badge/Built%20with-Rust%20%2B%20Tauri%20v2-24C8DB.svg)](apps/desktop)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mockup-dark.jpg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/mockup-light.jpg" />
  <img src="docs/assets/mockup-dark.jpg" alt="Visionary Vault Desktop Workspace" width="100%" />
</picture>

</div>

<details>
<summary><b>Preview both Dark &amp; Light themes</b></summary>
<br />
<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/mockup-dark.jpg" alt="Visionary Vault Dark Mode" width="100%" /><br /><sub><b>Dark Mode</b></sub></td>
    <td align="center" width="50%"><img src="docs/assets/mockup-light.jpg" alt="Visionary Vault Light Mode" width="100%" /><br /><sub><b>Light Mode</b></sub></td>
  </tr>
</table>
</details>

> [!NOTE]
> **Alpha Release (`0.1.0-alpha`):** Visionary Vault is usable today on Windows and tested at 10,000+ file scale, with rapid iteration still underway. Some rough edges remain while we refine everyday workflows, add native creative file decoders, and bring builds to macOS and Linux. See [FEATURE_TRACKER.md](FEATURE_TRACKER.md) for what ships today and what is next.

---

## Why Visionary Vault?

Eagle is what proved how good it feels to have a visual organizer working alongside File Explorer. The catch was living with it day to day: juggling licenses across multiple computers and locking gigabytes of images inside a proprietary `.library` folder eventually turned into a headache. Open tools like TagStudio and TagSpaces had the right philosophy, just not the visual polish or everyday feel I wanted to live in.

Visionary Vault grew out of months of refining an earlier web prototype ([`old_Prototype`](../../tree/old_Prototype)) into a fast native desktop app built for daily use. Not a flashy one-weekend demo, just a calm, dependable tool shaped by actually organizing real folders in it.

---

## How It Handles Your Files

It works the same way **Windows moves a file on the same drive, but copies it to a different drive.** On paper, having two behaviors sounds inconsistent. The second you actually use it, it makes total sense.

| What you add | What Visionary Vault does | Why |
| :--- | :--- | :--- |
| **Folders you already organize**<br /><sub>(`Pictures`, project folders, ShareX, cloud-synced folders)</sub> | **Leaves them in place** with zero duplication and zero hidden sidecar clutter. Optional zero-KB hardlink Shadow Guard catches accidental deletes in File Explorer. | These files already have a home. Your folder tree stays clean and untouched. |
| **Loose or ephemeral drops**<br /><sub>(clipboard pastes, browser drags, stray one-off files)</sub> | **Copies them into your Vault by default** (Eagle-style). | Screenshots and dragged web images don't have a permanent home, so copying them in keeps them safe when `Downloads` or `Temp` gets cleared. |

If you rename or move an indexed file outside the app, fast content fingerprinting automatically finds it again so your tags, notes, and colors stay attached.

---

## What You Can Use It For Today

Right now on Windows, Visionary Vault already works great as your own **private, offline Mobbin** (and general creative reference library):

- **Mixed-aspect "River" & Waterfall galleries**: Browse tall mobile screenshots right next to wide desktop frames without awkward cropping, smoothly virtualized for 10,000+ files.
- **Find references by color**: Search and filter UI inspiration or artwork by perceptual color similarity, and keep palettes from deleted images alive in the **Salvage Yard**.
- **Deep tagging & instant filtering**: Combine tags, folders, dimensions, file types, notes, and instant text search to pull up exact references in milliseconds.
- **Zero-clutter screenshot & folder tracking**: Point a vault directly at ShareX, design reference, or project folders without duplicating gigabytes of PNGs.
- **Safe Eagle `.library` preview & porting**: Inspect an existing Eagle library in read-only **Ghost Mode** to preview its folders and diagnostics before choosing how to bring it over.
- **Optional automation & AI tagging**: Hook up a local script or AI agent through the built-in CLI or MCP server to auto-tag newly dropped screenshots (like `Checkout`, `Settings`, or `Modal`).

### Current Limits & What's Next

- **Windows installer today**: Pre-built releases currently target Windows x86_64. macOS and Linux builds are planned.
- **Native Affinity decoders are on the roadmap**: Pure-Rust composite/layer decoders for `.afphoto`, `.afdesign`, and `.afpub` files are planned rather than shipped today (embedded/OS thumbnails are used where available). See [docs/roadmap/future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md).
- **Infinite Canvas Mode (future PureRef-style mode)**: A planned `Always on Top` reference canvas sharing your existing vault data. See [docs/roadmap/infinite-canvas-mode.md](docs/roadmap/infinite-canvas-mode.md).
- **Early alpha polish**: You may still spot occasional layout quirks while complex filtering and multi-root scaling to hundreds of folders are actively refined.

---

## Lightweight & Fast

Targeting **under 20 MB** in everyday use. These measurements were taken on the unoptimized **Gallery Vault** (the worst-case stress setup, before all real-vault optimizations kick in):

| State | Visionary Vault | For comparison |
| :--- | :--- | :--- |
| **Idle (background)** | **~2.0–2.4 MB** RAM · `0%` CPU / GPU | Microsoft Notepad: `~3.7 MB` (+ `0.1%` CPU spikes)<br />Windows Photos/Gallery: `~100 MB` idle |
| **Idle (foreground)** | **~10–23 MB** RAM · `0.1%` CPU (`~3%` peak on scroll) | N/A |
| **Active foreground** | **~15–30 MB** RAM *(starts near 30 MB and settles down toward ~15 MB with continued use)* | Windows Photos/Gallery: spikes to **`~700 MB`** while scrolling |
| **Cold startup** | **~900 ms** *(actively being tuned even lower)* | N/A |

---

## Quick Start

1. **Install**: Download and run the Windows installer (`Visionary Vault_*_x64-setup.exe`) from [Releases](https://github.com/StudioEaZY/Visionary-Vault/releases).
2. **Open or create a Vault**: Use the automatic **Gallery Vault** (which discovers standard `Pictures`, `Videos`, `Downloads`, `ShareX`, and cloud photo folders) or open **Manage Vaults** to create a dedicated vault in `Documents`, `AppData`, or any custom path.
3. **Add & browse**: Attach existing folders, drag in loose files or clipboard pastes, or click **Port Eagle .library...** to preview an Eagle library safely. Use `Ctrl+K` for the command palette or `Space` to open the Lightbox.

---

<details>
<summary><b>Under the Hood &amp; Technical Architecture</b> (for developers)</summary>

<br />

- **Headless Rust core (`crates/vvault-core`)**: Sequential `Dispatcher` with concurrent SQLite WAL reads, FTS5 full-text search, partial BLAKE3 hash relinking, opt-in zero-KB hardlink Shadow Guard, bounded WebP thumbnailer, and OKLab 7-color palette extraction.
- **Version-control friendly metadata**: Deterministic, sorted JSONL and RDF/Turtle (`.ttl`) snapshot exports so your library's tags, notes, and palettes can live in Git without binary SQLite diffs.
- **Unified headless interfaces (`crates/vvault-cli`)**: Every core operation is exposed 1:1 through the `vvault` CLI, local HTTP API & Range-streaming server (`vvault serve`), and stdio Model Context Protocol server (`vvault mcp`).
- **Custom UI foundation**: Built without Tailwind on our own studio libraries: **AWE** (`@awe/core`, `@awe/dom`, `@awe/react`) for the docked multi-pane workspace and **Praxis** (`@praxis/core`, `@praxis/themes`) for adaptive StyleX controls. Real-world wins and friction logs live in [`docs/dogfooding/`](docs/dogfooding).

### Repository Structure

| Path | Description |
| :--- | :--- |
| [`crates/vvault-core`](crates/vvault-core) | Pure Rust headless vault engine (SQLite WAL + FTS5, BLAKE3, thumbnails, Eagle porter) |
| [`crates/vvault-cli`](crates/vvault-cli) | Headless CLI, HTTP media/API server (`vvault serve`), and stdio MCP server (`vvault mcp`) |
| [`apps/desktop`](apps/desktop) | Tauri v2 desktop shell + React/TypeScript UI |
| [`FEATURE_TRACKER.md`](FEATURE_TRACKER.md) | Alpha status, implemented features, and roadmap |
| [`docs/roadmap`](docs/roadmap) | Post-alpha roadmap (Affinity decoders, Infinite Canvas Mode) |
| [`docs/dogfooding`](docs/dogfooding) | Engineering logs for AWE, Praxis, and AFWE |
| [`docs/UBIQUITOUS_LANGUAGE.md`](docs/UBIQUITOUS_LANGUAGE.md) | Domain terminology and architectural contracts |

> **Looking for the original web prototype?** It is preserved on the [`old_Prototype`](../../tree/old_Prototype) branch.

### Build From Source

**Prerequisites:** Rust (`cargo`), Node.js, `pnpm`, and Tauri v2 prerequisites (WebView2 + MSVC build tools on Windows).

```powershell
# Verify Rust core & CLI
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo run -p vvault-cli -- ops --json

# Verify & run Desktop UI
pnpm install
pnpm --dir apps/desktop typecheck
pnpm tauri:dev

# Build Windows NSIS installer
pnpm --dir apps/desktop tauri build --bundles nsis
```

</details>

---

## Project Stance

Before opening an issue or pull request, read this. It will save both of us time.

### 1. New Contributors Are Welcome
High standards for the codebase do not mean hostility toward newcomers. If you are new to open source or new to this project, you are welcome here. Bug fixes, documentation improvements, edge-case reports, and small cleanups are great places to start. Just open an issue or check in before spending hours on a large pull request, so your time is never wasted on something that does not fit the project's direction.

### 2. Restraint Over Bloat
The default answer to a feature request is no, because this project will not turn into a bloated mess trying to please everyone. That said, a default no is not a permanent no. If you bring a genuinely novel idea or a cleaner way to solve a core problem, we want to hear it. Every line of code simply has to earn its maintenance cost. In practice, a pull request that deletes code or simplifies architecture has a much better chance of getting merged than one that adds new surface area.

### 3. Generalize, Do Not Accumulate
If a hundred people propose a hundred niche features, we will not build a hundred toggles. When we do add something, we look for the single, clean abstraction that solves 99% of those use cases at once. Bring us clear problems, novel patterns, and underlying root causes rather than narrow feature wishlists.

### 4. Output Over Origin
We do not care whether a human, an AI, or both drafted your issue or pull request. What matters is whether the idea is sound, the diff is lean, and you actually understand what you are submitting. Low-effort slop gets closed immediately, regardless of who typed it. Sharp, disciplined work gets reviewed, regardless of what tools helped produce it.

### 5. Code Only. No Politics.
This repository exists to build and maintain software. It is not a soapbox, a bulletin board, or a venue for activism. We do not care where you are from, what you believe, or how you judge our neutrality. Keep politics, ideology, and outside disputes out of issues, pull requests, and discussions. Whether a cause is framed as good or neutral, it has its own platform; this is not one of them. Political posts will be locked or removed without debate, and violations can result in an immediate ban.

## Ground Rules

* **Newcomers welcome:** Strict on code, fair to people. Start with bugs, docs, or small fixes, and open an issue before investing time in a big PR.
* **Restraint over bloat:** Most feature requests will be declined, though genuinely novel ideas are always welcome. We protect structural clarity above all else, and deleting code is more likely to get merged than adding it.
* **Primitives over patches:** We will not bolt on 100 specific features when one generalized design can handle 99% of them.
* **Merit over origin:** Human-written or AI-assisted makes no difference here. Bring sharp thinking, minimal diffs, and zero slop.
* **Strictly apolitical:** No politics, activism, or outside causes, whether framed as good or neutral. Political posts will be removed without debate and can result in an immediate ban.

---

## License

Licensed under the [MIT License](LICENSE).
