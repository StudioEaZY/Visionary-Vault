<div align="center">

<img src="apps/web-site/assets/brand/vvault-logo.webp" alt="Visionary Vault logo" width="76" />

# Visionary Vault

**Your references, organized and effortless to find. A faster, leaner, bloat-free visual organizer that lives alongside your file manager.**

[![Website](https://img.shields.io/badge/Website-vvault.studioeazy.com-e8883a.svg)](https://vvault.studioeazy.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Status: Alpha](https://img.shields.io/badge/Status-Alpha%200.1.0-orange.svg)](FEATURE_TRACKER.md)
[![GitHub Releases](https://img.shields.io/badge/Downloads-Win%20%7C%20ARM64%20%7C%20macOS%20%7C%20Linux%20%7C%20Web-24C8DB.svg)](https://github.com/StudioEaZY/Visionary-Vault/releases)
[![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-Pending%20Review-0078D4.svg)](https://apps.microsoft.com/detail/9NNQD7L8316D)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web-site/assets/app/waterfall-dark-2560.webp" />
  <source media="(prefers-color-scheme: light)" srcset="apps/web-site/assets/app/waterfall-light-2560.webp" />
  <img src="apps/web-site/assets/app/waterfall-dark-2560.webp" alt="Visionary Vault Waterfall workspace with folder tree, gallery, and Inspector" width="100%" />
</picture>

</div>

<details>
<summary><b>Preview Dark &amp; Light River, Search Proof, Relations Graph &amp; Batch Folders</b></summary>
<br />
<table>
  <tr>
    <td align="center" width="50%"><img src="apps/web-site/assets/app/river-dark-2560.webp" alt="Visionary Vault River Dark" width="100%" /><br /><sub><b>River Layout (Dark Mode)</b></sub></td>
    <td align="center" width="50%"><img src="apps/web-site/assets/app/river-light-2560.webp" alt="Visionary Vault River Light" width="100%" /><br /><sub><b>River Layout (Light Mode)</b></sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="apps/web-site/assets/app/search-proof-2560.webp" alt="Searching angel surfaces a 204 MB 19304x13816 PSD instantly" width="100%" /><br /><sub><b>Search Proof: finding "angel" inside a 204 MB 19,304x13,816 PSD</b></sub></td>
    <td align="center" width="50%"><img src="apps/web-site/assets/app/relations-graph-2560.webp" alt="Interactive Relations Graph" width="100%" /><br /><sub><b>Flat Relationships &amp; Interactive Relations Graph</b></sub></td>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="apps/web-site/assets/app/batch-folders-2560.webp" alt="Unified Create Folders modal with batch syntax" width="85%" /><br /><sub><b>Unified Manage &amp; Batch Create Folders Modal</b></sub></td>
  </tr>
</table>
</details>

> [!NOTE]
> **Microsoft Store Listing:** Reserved and preparing for Store certification at [`apps.microsoft.com/detail/9NNQD7L8316D`](https://apps.microsoft.com/detail/9NNQD7L8316D). Grab the latest installers right now from [GitHub Releases](https://github.com/StudioEaZY/Visionary-Vault/releases) or visit [vvault.studioeazy.com](https://vvault.studioeazy.com).

> [!TIP]
> **First-launch tip:** Open **Settings -> Appearance -> Palette Swatch Shape**, switch to **Material 3 Expressive**, select **Pixel**, and set randomization timing to **On Hover**! Hovering over any asset palette in the Inspector brings color exploration to life.

---

## Not a File Manager Replacement

Visionary Vault is **not** meant to replace File Explorer, Finder, or your OS file manager. Keep managing your real folders wherever you already love working.

Open Visionary Vault **alongside** your file manager whenever you want a calm, blazing-fast space to look at your work, explore inspiration, tag references, and pull up exact visuals in seconds.

---

## Two Doors, One Room (Zero Duplicate Storage)

Most asset managers force an uncomfortable choice: copy every file into a proprietary folder, or break links the second you rename or move something on disk. Visionary Vault uses hardlinks like **two doors opening into the exact same room**:

| What you add | What Visionary Vault does | Why |
| :--- | :--- | :--- |
| **Folders you already organize**<br /><sub>(`Pictures`, project drives, ShareX, cloud-synced folders)</sub> | **Leaves your files right where they live** with zero sidecar clutter and zero duplicate storage. Move or rename them anywhere and they stay found. If you delete a file in File Explorer by mistake, the second door holds the fort until you choose to restore it or let it go. *(Seamless fallbacks handle cloud drives automatically.)* | These files already have a home. Your disk space is not duplicated, and accidental deletes stop being scary. |
| **Loose or ephemeral drops**<br /><sub>(clipboard pastes, browser drags, stray one-off files)</sub> | **Copies them safely into your vault** with live previews for images, links, colors, text, code, and HTML. | Screenshots and web drops do not have a permanent home, so copying them in keeps your boards intact when `Downloads` gets cleared. |

---

## What Makes Visionary Vault Different

- **Find the file you forgot the name of:** Search across keywords, painted text inside images, color palettes, reverse image similarity, and saved **Smart Filters** that gather matching files automatically. Optional local AI search models stay light enough to run comfortably even on **4 GB of RAM**.
- **No nested tags. Real relationships:** Flat tags keep organization simple, while bidirectional **Relations** (in the Inspector and the interactive **Relations Graph**) connect concepts, variations, source files, and inspirations cleanly.
- **Built for how you actually browse:** Switch effortlessly between **Waterfall**, **River**, **Justified**, **Landscape**, **Grid**, and **List** views with Windows-style **Sort** and **Group By**, hover video/GIF seeking, Spacebar Lightbox, image pins, frame-accurate video timeline notes, and cropping.
- **Yours to shape, zero lock-in:** Fully dockable UI with layout undo, custom rebindable keybindings, deep Dark & Light theming, per-file Links, **Custom Fields** for anything you want to track, and plain open SQL & JSON databases you can always read or take with you.
- **Batch everything & port Eagle safely:** Build full folder trees in one expression, batch tag/rename/sort, paste almost anything from your clipboard (`Ctrl+V`), and preview legacy Eagle `.library` folders in read-only **Ghost Mode** before committing.
- **Contextual privacy you can inspect:** Zero silent tracking. If a feature ever asks for optional anonymous feedback, it asks only at the moment you touch it and links straight to the exact open-source file on GitHub.

---

## On the Roadmap

What we are building next, shipped as each piece earns its place (no arbitrary deadlines):

- **Infinite Reference Canvas:** Your files already exist in your vault, so why open a separate app to arrange a moodboard? Pin existing references onto a freeform, always-on-top canvas with zero duplicate copies. See [docs/roadmap/infinite-canvas-mode.md](docs/roadmap/infinite-canvas-mode.md).
- **Browser Extension:** Save full-resolution images, color palettes, and visual bookmarks from anywhere online in one click.
- **Vault & Folder Locking:** Password protection with planned passkey support for sensitive client work.
- **More Creative Disciplines:** Deeper tailored tools for 3D artists, DJs and audio producers, and UI/UX teams, plus native pure-Rust Affinity decoders ([docs/roadmap/future-photocraft-decoders.md](docs/roadmap/future-photocraft-decoders.md)).
- **Translations / i18n:** Multi-language UI and localized Store listings.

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

1. **Install:** Grab the installer for your platform from [GitHub Releases](https://github.com/StudioEaZY/Visionary-Vault/releases) (Windows x64/ARM64 `.exe`/`.msi`, macOS Universal `.dmg`, Linux `.AppImage`/`.deb`, or Web `.zip`), or visit the [Microsoft Store page](https://apps.microsoft.com/detail/9NNQD7L8316D).
2. **Open or create a Vault:** Use the automatic **Gallery Vault** (discovers standard `Pictures`, `Videos`, `Downloads`, `ShareX`, and cloud photo folders) or open **Manage Vaults** to create a dedicated vault anywhere on disk.
3. **Personalize your look:** Go to **Settings -> Appearance -> Palette Swatch Shape**, pick **Material 3 Expressive**, choose **Pixel**, and enable **On Hover**.
4. **Add & browse:** Attach existing folders, paste anything with `Ctrl+V`, or click **Port Eagle .library...** to preview an Eagle library safely. Press `Ctrl+K` for the command palette or `Space` to preview any file up close.

---

<details>
<summary><b>Under the Hood &amp; Technical Architecture</b> (for developers)</summary>

<br />

- **Headless Rust core (`crates/vvault-core`):** Sequential `Dispatcher` with concurrent SQLite WAL reads, FTS5 full-text + trigram + fuzzy/RRF hybrid search, partial BLAKE3 hash relinking, opt-in zero-KB hardlink Shadow Guard, bounded WebP thumbnailer, PSD/preview OCR fallback, and salience-aware OKLab palette extraction.
- **Version-control friendly metadata:** Deterministic, sorted JSONL and RDF/Turtle (`.ttl`) snapshot exports so your library's tags, notes, and palettes can live in Git without binary SQLite diffs.
- **Unified headless interfaces (`crates/vvault-cli`):** Every core operation is exposed 1:1 through the `vvault` CLI, local HTTP API & Range-streaming server (`vvault serve`), and stdio Model Context Protocol server (`vvault mcp`).
- **Custom UI foundation:** Built without Tailwind on our own studio libraries: **AWE** (`@awe/core`, `@awe/dom`, `@awe/react`) for the docked multi-pane workspace and **Praxis** (`@praxis/core`, `@praxis/themes`) for adaptive StyleX controls. Real-world wins and friction logs live in [`docs/dogfooding/`](docs/dogfooding).

### Repository Structure

| Path | Description |
| :--- | :--- |
| [`crates/vvault-core`](crates/vvault-core) | Pure Rust headless vault engine (SQLite WAL + FTS5, BLAKE3, thumbnails, Eagle porter) |
| [`crates/vvault-cli`](crates/vvault-cli) | Headless CLI, HTTP media/API server (`vvault serve`), and stdio MCP server (`vvault mcp`) |
| [`apps/desktop`](apps/desktop) | Tauri v2 desktop shell + React/TypeScript UI |
| [`apps/web-site`](apps/web-site) | Marketing website & privacy policy (`vvault.studioeazy.com`, Cloudflare Pages) |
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

Licensed under the [MIT License](LICENSE). Built by [studioEaZY](https://studioeazy.com).
