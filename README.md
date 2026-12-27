<div align="center">

# Visionary Vault

**A significantly faster, leaner, and more beautiful visual organizer that lives alongside your file manager without moving your files.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Alpha](https://img.shields.io/badge/Status-Alpha%200.1.0-orange.svg)](FEATURE_TRACKER.md)
[![GitHub Releases](https://img.shields.io/badge/Downloads-Win%20%7C%20ARM64%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-24C8DB.svg)](https://github.com/StudioEaZY/Visionary-Vault/releases)
[![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-Pending%20Review-0078D4.svg)](https://apps.microsoft.com/search?query=Visionary+Vault)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mockup-dark.jpg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/mockup-light.jpg" />
  <img src="docs/assets/mockup-dark.jpg" alt="Visionary Vault Desktop Workspace showing 01_INSPIRATION Waterfall and new multi-select Inspector" width="100%" />
</picture>

</div>

<details>
<summary><b>Preview Dark Waterfall, Dark River &amp; Light Mode</b></summary>
<br />
<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/screenshot-waterfall-dark.png" alt="Visionary Vault Dark Waterfall (01_INSPIRATION)" width="100%" /><br /><sub><b>Dark Mode: Waterfall (01_INSPIRATION, 2025-08)</b></sub></td>
    <td align="center" width="50%"><img src="docs/assets/screenshot-river-dark.png" alt="Visionary Vault Dark River (01_INSPIRATION)" width="100%" /><br /><sub><b>Dark Mode: River (01_INSPIRATION, 2025-08)</b></sub></td>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="docs/assets/screenshot-river-light.png" alt="Visionary Vault Light Mode (01_INSPIRATION)" width="85%" /><br /><sub><b>Light Mode with New Multi-Select Inspector</b></sub></td>
  </tr>
</table>
</details>

> [!NOTE]
> **Microsoft Store Listing:** Submitted / preparing for Store certification. Until the direct `apps.microsoft.com/detail/<id>` URL goes live, use the [Microsoft Store search link](https://apps.microsoft.com/search?query=Visionary+Vault) or grab the latest installers directly from [GitHub Releases](https://github.com/StudioEaZY/Visionary-Vault/releases).

> [!TIP]
> **First-launch tip:** Open **Settings -> Appearance -> Palette Swatch Shape**, switch to **Material 3 Expressive**, select **Pixel**, and set randomization timing to **On Hover**! Hovering over any asset palette in the Inspector brings color exploration to life.

---

## Not a File Manager Replacement

Visionary Vault is **not** meant to replace File Explorer, Finder, or your OS file manager. Keep managing your real folders wherever you already love working.

Open Visionary Vault **alongside** your file manager whenever you want a genuinely beautiful, calm, blazing-fast space to look at your work, explore inspiration, tag references, and pull up exact visuals in milliseconds.

## A Faster, Leaner Alternative to Traditional Tagging Managers

If you have ever tried **Eagle**, **TagStudio**, **Adobe Bridge**, or **DigiKam**, you probably loved the idea of visual organization and hated the trade-offs: bloated gigabyte databases, sluggish scrolling, forced copying into locked `.library` folders, or noisy sidecar files scattered everywhere.

Visionary Vault was built from months of refining an earlier web prototype ([`old_Prototype`](../../tree/old_Prototype)) into a native Rust + Tauri v2 companion that is dramatically faster, lighter, and better-looking to live in every day.

---

## How It Handles Your Files

It works the same way **Windows moves a file on the same drive, but copies it to a different drive.** On paper, having two behaviors sounds inconsistent. The second you actually use it, it makes total sense.

| What you add | What Visionary Vault does | Why |
| :--- | :--- | :--- |
| **Folders you already organize**<br /><sub>(`Pictures`, project folders, ShareX, cloud-synced folders)</sub> | **Leaves them in place** with zero duplication and zero hidden sidecar clutter. Optional zero-KB hardlink Shadow Guard catches accidental deletes in File Explorer. | These files already have a home. Your folder tree stays clean and untouched. |
| **Loose or ephemeral drops**<br /><sub>(clipboard pastes, browser drags, stray one-off files)</sub> | **Copies them into your Vault by default** (Eagle-style). | Screenshots and dragged web images don't have a permanent home, so copying them in keeps them safe when `Downloads` or `Temp` gets cleared. |

If you rename or move an indexed file outside the app, fast BLAKE3 content fingerprinting automatically finds it again so your tags, notes, and colors stay attached.

---

## What You Can Use It For Today

- **Mixed-aspect River & Waterfall galleries**: Browse tall mobile screenshots right next to wide desktop frames without awkward cropping, smoothly virtualized for 10,000+ files. Hide card filenames in **View Options** for pure visual focus.
- **Redesigned single & multi-select Inspector**: View fanned multi-select preview stacks, clean inline Rename, OKLab color palettes (click to copy, drag/Shift/Ctrl select, right-click to search gallery by color), custom per-asset Fields with eye visibility toggles, and directional Relations.
- **Find references by color**: Search and filter inspiration by perceptual OKLab color similarity (even uncovering vivid accents on dark covers), and keep palettes from deleted images alive in the **Salvage Yard**.
- **Deep flat tagging & instant hybrid search**: Combine flat tags, virtual folders, dimensions, file types, notes, custom fields, and blended exact/fuzzy/semantic search to surface the right visual instantly.
- **Unified Folders modal (Manage & Create)**: Assign existing folders with collapsible trees and AI suggestions, or batch-create nested hierarchies with Emmet syntax.
- **Safe Eagle `.library` preview & porting**: Inspect an existing Eagle library in read-only **Ghost Mode** to preview its folders and diagnostics before choosing how to bring it over.
- **Optional automation & AI routing**: Hook up local models (Ollama/LM Studio), cloud vision contact-sheet handoff, or AI agents through the built-in CLI, HTTP API, and MCP server.

### Roadmap & Current Notes

- **Cross-platform builds**: Windows x64, Windows ARM64, macOS Universal (DMG), Linux (AppImage + deb), and the Web SPA package are wired into [`.github/workflows/release-matrix.yml`](.github/workflows/release-matrix.yml) and published on [GitHub Releases](https://github.com/StudioEaZY/Visionary-Vault/releases).
- **Native Affinity decoders**: Pure-Rust composite/layer decoders for `.afphoto`, `.afdesign`, and `.afpub` files are planned (embedded/OS thumbnails are used today). See [docs/roadmap/future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md).
- **Infinite Canvas Mode**: A planned `Always on Top` PureRef-style canvas sharing your existing vault data. See [docs/roadmap/infinite-canvas-mode.md](docs/roadmap/infinite-canvas-mode.md).

---

## Lightweight & Fast

Targeting **under 20 MB** in everyday use. These measurements were taken on the unoptimized **Gallery Vault** (worst-case stress setup, before real-vault optimizations kick in):

| State | Visionary Vault | For comparison |
| :--- | :--- | :--- |
| **Idle (background)** | **~2.0 to 2.4 MB** RAM · `0%` CPU / GPU | Microsoft Notepad: `~3.7 MB` (+ `0.1%` CPU spikes)<br />Windows Photos/Gallery: `~100 MB` idle |
| **Idle (foreground)** | **~10 to 23 MB** RAM · `0.1%` CPU (`~3%` peak on scroll) | N/A |
| **Active foreground** | **~15 to 30 MB** RAM *(settles down toward ~15 MB with continued use)* | Windows Photos/Gallery: spikes to **`~700 MB`** while scrolling |
| **Cold startup** | **~900 ms** *(actively being tuned even lower)* | N/A |

---

## Quick Start

1. **Install**: Grab the installer for your platform from [GitHub Releases](https://github.com/StudioEaZY/Visionary-Vault/releases) (Windows x64/ARM64 `.exe`/`.msi`, macOS `.dmg`, Linux `.AppImage`/`.deb`, or Web `.zip`), or watch for the [Microsoft Store listing](https://apps.microsoft.com/search?query=Visionary+Vault).
2. **Open or create a Vault**: Use the automatic **Gallery Vault** (discovers standard `Pictures`, `Videos`, `Downloads`, `ShareX`, and cloud photo folders) or open **Manage Vaults** to create a dedicated vault in `Documents`, `AppData`, or any custom path.
3. **Personalize your look**: Go to **Settings -> Appearance -> Palette Swatch Shape**, pick **Material 3 Expressive**, choose **Pixel**, and enable **On Hover**!
4. **Add & browse**: Attach existing folders, drag in loose files or clipboard pastes (`Ctrl+C` even copies files straight into your OS clipboard), or click **Port Eagle .library...** to preview an Eagle library safely. Use `Ctrl+K` for the command palette or `Space` to open the Lightbox.

---

<details>
<summary><b>Under the Hood &amp; Technical Architecture</b> (for developers)</summary>

<br />

- **Headless Rust core (`crates/vvault-core`)**: Sequential `Dispatcher` with concurrent SQLite WAL reads, FTS5 full-text + trigram + fuzzy/RRF hybrid search, partial BLAKE3 hash relinking, opt-in zero-KB hardlink Shadow Guard, bounded WebP thumbnailer, PSD/preview OCR fallback, and salience-aware OKLab palette extraction.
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
pnpm --dir apps/desktop tauri dev

# Build Windows NSIS & MSI installers
pnpm --dir apps/desktop tauri build --config src-tauri/tauri.msix.conf.json --bundles msi,nsis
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
