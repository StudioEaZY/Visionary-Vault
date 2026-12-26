# Visionary Vault: Microsoft Store & Parallax Marketing Blueprint

> Status: Prep only (`0.1.0-alpha`). Do not trigger non-Windows builds or bump version to Beta until local CPU semantic search (8 GB to 16 GB RAM budget) is verified.

---

## 1. Microsoft Store Listing Copy

### App Title
Visionary Vault

### Subtitle
Fast local-first media library with zero sidecars and zero forced copying.

### Short Description (Store Summary)
Organize tens of thousands of references, screenshots, videos, and design files without duplicating gigabytes of media or cluttering your folders with hidden sidecar files.

### Full Store Description
Visionary Vault indexes the folders you already own in place. Like Windows moving files on the same drive and copying across drives, attached folders stay untouched with optional zero-KB hardlink shadows, while loose clipboard pastes and browser drags are saved safely into your vault library.

Key features:
- Index existing folders across drives with zero sidecar clutter.
- Stay smooth at 10,000+ assets using virtualized Grid, Waterfall, River, Justified, Landscape, and List views.
- Filter instantly by perceptual OKLab color similarity, hierarchical tags, dimensions, and full-text search.
- Recover moved or renamed files in one click using the Missing & Relink workbench with BLAKE3 matching and batch folder prefix remapping.
- Review videos and images with spatial region pins, frame-accurate timeline notes, and range annotations.
- Explore hidden connections in your library with the multi-layer Relationship Graph (explicit links, shared tags, folders, dominant colors, and domains).
- Back up your library brain as sorted, Git-friendly JSONL or RDF Turtle snapshots.
- Automate workflows with the built-in CLI, local HTTP API, and Model Context Protocol (MCP) server.

### Store Visual Asset Checklist
| Asset | Dimensions | Notes |
|---|---|---|
| Store Logo | `300x300` PNG | Dark canvas `#111318`, crisp Visionary Vault mark, zero text clutter. |
| App Tile Icons | `44x44`, `150x150`, `310x310` PNG | Already exported under `apps/desktop/src-tauri/icons/`. |
| Desktop Hero Banner | `3840x2160` PNG/JPG | Dark studio desk backdrop with sharp composited 3-pane gallery screenshot. |
| Screenshot 1 (River Flow) | `1920x1080` | Mixed portrait and landscape UI references in River mode (offline Mobbin workflow). |
| Screenshot 2 (Color DNA) | `1920x1080` | OKLab Color filter popover open over warm/cool matching references. |
| Screenshot 3 (Relink Workbench) | `1920x1080` | KPI strip, Exact BLAKE3 badges, and Dry-Run Moved Folder remap preview. |
| Screenshot 4 (Relations Graph) | `1920x1080` | Multi-layer graph showing tags, folders, colors, and domains glowing in dark mode. |
| Screenshot 5 (Light Mode + Theme Editor) | `1920x1080` | Clean Light mode with the 5-group HSV+Alpha Theme Editor and live preview. |
| Screenshot 6 (Timeline Lightbox) | `1920x1080` | Video frame in Lightbox with Timeline Notes range spans and Info metadata drawer. |

### MSIX / MSI / ARM64 Build Readiness
- Config: `apps/desktop/src-tauri/tauri.msix.conf.json`
- Manifest template: `apps/desktop/src-tauri/msix/AppxManifest.template.xml`
- Manual release workflow: `.github/workflows/release-matrix.yml` (`workflow_dispatch` only; Windows x64 + ARM64 enabled by default, macOS and Linux gated behind manual flags)

---

## 2. Parallax Marketing Microsite Blueprint (`/nano-banana-parallax`)

Follows the `nano-banana-parallax` 5-stage 4K multi-plane storytelling workflow:
- **Opening Cover (`p = 0`)**: Hide all top chrome (`opacity: 0; visibility: hidden; pointer-events: none`) so the viewport opens like a cinema title card. Once scroll starts, reveal only a transparent bar-free corner header: wordmark top-left, 1 to 2 solid CTA buttons top-right (`Download Alpha`, `GitHub`).
- **Monumental Z-Sandwiched Title**: Place `VISIONARY VAULT` (`clamp(3.5rem, min(11vw, 18dvh), 11rem)`) inside the shared `16:9` layer stack between `z-scene` (behind) and `z-mid` or `z-near` (in front) so a studio monitor frame or floating reference stack partially overlaps the lower edge of the letters.
- **Style Anchor**: Crisp architectural dark-studio product photography, brushed anodized charcoal aluminum, subtle warm tungsten rim light, soft paper reference cards, calm deep-slate negative space, shot on 50mm lens, zero text baked into generated images.
- **Accessibility & Contrast QA**: High-contrast ink directly over calm negative space (`text-shadow: none` default); verify every scene with Playwright contrast QA on both `16:10` and `16:9` viewports before shipping.

### 5-Scene Shot, Sightline & Continuity Plan

| Scene | Role & Headline | `z-scene` (Background) | `z-mid` (Midground) | `z-near` (Foreground Frame) | Transition Into Next |
|---|---|---|---|---|---|
| 1. Cover | Full-bleed cinema title card (`VISIONARY VAULT`) | Vast calm obsidian studio horizon with subtle slate light pool behind title pocket | Angled ultrawide glass frame displaying sharp composited dark-mode River gallery | Softly defocused brushed aluminum desk edge and translucent glass prism along bottom-left/right borders | Zoom smoothly forward through the glass gallery frame into the folder archive |
| 2. Zero Sidecars | "Your folders stay yours." | Clean sunlit birch-and-slate shelving wall with open negative space on the right for copy | Two balanced floating archival folders showing the Windows analogy (attached stays put, loose paste copies in) | Foreground dark door jamb / shelf edge drifting 2.5x faster laterally | Track laterally past the solid vertical shelf pier (masked wipe, zero double exposure) |
| 3. Speed & Color DNA | "Ten thousand images, zero stutter." | Deep twilight gradient studio sweep with calm upper-left copy pocket | Fan of floating frameless UI screenshot cards sorted diagonally by perceptual OKLab color spectrum | Subtle glass lens edge and warm amber light leak along bottom-right edge | Vertical tilt upward following the diagonal spectrum arc into the graph space |
| 4. Connections & Recovery | "Nothing gets lost when folders move." | Calm charcoal architectural grid vault with generous bottom-third negative space | Floating linked nodes (tags, folders, colors, domains) bridging a moved file back to its glowing BLAKE3 anchor | Ultra-close frosted glass frame edge with subtle bokeh rack-focus | Rack focus smoothly through the glass plane into the closing studio desk |
| 5. Finale | "Build your own private visual brain." | Quiet dawn-lit minimalist studio desk overlooking soft atmospheric fog, wide open center-top sky | Sharp composited light and dark Visionary Vault desktop frames resting side by side on dark slate | Low foreground desk lip and brass pen silhouette framing the bottom edge | Static finale resting cleanly with native `<dialog>` buttons for `Download Windows Alpha` and `Read Roadmap` |

### Copy Tone Guidelines
- Keep headlines between 4 and 8 plain words telling visitors why it matters.
- Lead with concrete facts: 2 MB idle background footprint, 900 ms startup, zero sidecars, BLAKE3 relinking, MIT open-source stack.
- Avoid hype words, em-dashes, and AI clichés.
