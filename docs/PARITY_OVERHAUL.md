# Visionary Vault Tauri — Parity Overhaul

Branch: `feat/tauri-parity-overhaul` (based on `ba2156d`).

This document records the parity work implemented across the approved workstreams, the
verification evidence collected on the branch, and the remaining follow-ups.

## Delivered workstreams

### Phase 1 — AI platform, clipboard, and folder management

- BYOK OpenAI-compatible AI provider with configurable base URL, headers, optional key,
  model discovery, capability routing, test calls, and secret references.
- AI query path is read-only and separate from the Dispatcher write path.
- AI tag suggestions, folder suggestions, lore, and theme prompt support.
- Internal focus-zone clipboard for entries, folders, and tags with copy/cut/paste and
  keyboard integration.
- Atomic duplicate, move, assignment, and reorder engine operations with metadata and
  physical file handling.
- Smart paste: append text/HTML to notes, create `.eml`/`.vcf`/`.txt`/`.md` virtual
  entries, and preserve focus targets.
- Manage Folders modal with full-path fuzzy search, multi-select tree, nested/Emmet
  creation, folder icons, and batch apply.
- Entry export copies physical files and materializes virtual entries.

### Phase 2 — Gallery, cards, and Lightbox

- Grouped gallery loading, seeded random sort, keyboard navigation, Shift range selection,
  Home/End jumps, and expandable group previews.
- Rich cards: audio hover/scrub, video seek/progress, animated image hover, lazy GLB/GLTF
  model hover preview, color copy affordances, and image/URL hover previews.
- Lightbox renderers: URL/iframe, PDF, DOCX, ODT, RTF, ZIP, PSD, Markdown/code, font
  Preview/Glyphs/Info tabs, 3D, audio, video, animated GIF/APNG/WebP with timeline,
  and generic images.
- Code viewer line numbers and lazy Prism language loading.
- Font inspector, GIF/APNG/WebP timeline scrubbing, and OGV video support.
- OBJ/FBX mesh viewer using a lazy Three.js chunk with auto-fit camera, orbit controls,
  lighting, and resource disposal.
- Image marquee selection with PNG clipboard copy and in-memory cropped preview.
- HSV color picker with screen eyedropper and editable palette.
- Image/URL hover preview portal with image zoom/pan and sandboxed iframe.

### Phase 3 — Preferences, Trash/Salvage, atmosphere

- Versioned app preferences: paste behavior, delete confirmation, default Trash
  retention, density, popup opacity/blur, salvage layout, accent color, atmosphere,
  and shortcut overrides.
- Tabbed settings: General, Appearance, AI, Shortcuts, Workspace, About.
- Configurable keyboard shortcut registry with capture, conflict clearing, unbinding,
  and reset.
- Hierarchical Trash tree with folder-only vs folder+contents restore confirmation,
  link visibility, and thumbnail metadata.
- Salvage Yard load-more pagination and configurable layout.
- WebGL nebula atmosphere canvas with intensity preference, reduced-motion support, and
  pause on hidden windows.

## Verification evidence

Collected on the branch:

- `cargo test --workspace` — all Rust tests pass.
- `pnpm --dir apps/desktop typecheck` — passes.
- `pnpm --dir apps/desktop build` — passes.
- Desktop dev app launches with `pnpm --dir apps/desktop tauri dev`.

Engine coverage includes trash listing/folder-only restore, AI provider secrets,
clipboard operations, random search ordering, and existing scale/lifecycle tests.

## Interim parity refinement pass

Additional focus-area fixes landed on the same branch after the first parity pass:

- **Vision-aware AI** — provider presets cover OpenAI, Claude, Google Gemini, DeepSeek,
  and custom OpenAI-compatible endpoints. DeepSeek defaults to `deepseek-flash`
  (DeepSeek V4.1 Flash) with vision enabled; provider setup now tests unsaved connection
  details and auto-populates the discovered model list before saving. Describe, tags, and
  folder suggestions request the vision route whenever the target model supports it.
- **Configurable hover previews** — off by default, with beside-card and anchored modes.
  Anchored mode uses the Praxis 3×3 `AnchorGrid` and defaults to the bottom-right corner;
  a contextual search hint appears on preview-capable cards when the user hovers.
- **Tabbed Inspector** — top icon tabs for Details, Tags, Folders, AI Studio, Custom
  fields, and Properties. The title is click-to-edit instead of a permanent input; palette
  editing uses the Praxis `ColorPicker`; reveal/open actions are icon-only. Multi-select
  shares tags, folders, notes, links, custom fields, and read-only property summaries, and
  hides AI actions that only make sense for one entry.
- **Folder picker unification** — a reusable searchable two-column `FolderGridPicker` now
  backs the folder filter, Emmet parent selection, and Manage Folders create-under control.
  The limited top-level right-click “Add to Folder” submenu was replaced by the Manage
  Folders modal; the folder tree remains the Manage Folders source of truth.
- **AI Emmet builder** — the Emmet Batch Virtual Folders modal can turn a plain-language
  folder description into an Emmet expression. The `ai.emmet_from_prompt` query asks for a
  JSON `{ "emmet": "…" }` response, validates it through the folder Emmet parser, enforces
  an 80-node ceiling, and only then updates the preview expression for the user to apply.
- **Reveal actions** — Reveal in Sidebar expands the sidebar if it is collapsed, opens all
  ancestor folders, selects the owning virtual folder, and scrolls it into view. Reveal in
  Explorer now launches `explorer.exe` with a raw `/select,"<path>"` argument on Windows.
- **Modal dropdowns** — Select menus now portal into the nearest open modal `<dialog>` so
  native `showModal()` inertness cannot block option clicks; the app also keeps a z-index
  safety rule for non-native overlays. The core fix is in `PraxisSelect` in the sibling
  Praxis repository and is included in the local nightly build.

Additional verification collected during this pass:

- `cargo test -p vvault-core --test ai_provider` — provider routing, inline model probing,
  and validated AI Emmet generation pass.
- `cargo check -p vvault-core` and `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml`.
- `pnpm --dir apps/desktop typecheck` and `pnpm --dir apps/desktop build`.
- WebView2 CDP smoke checks: AI settings tab, provider-type mouse selection inside a modal,
  multi-select Inspector tabs, temporary-vault Reveal in Sidebar (collapsed → opened,
  ancestor expansion, scroll), and Explorer `/select` reveal.
- Dev app launch via `pnpm --dir apps/desktop tauri dev`.

## Known follow-ups

- Full custom theme token editor beyond accent, color mode, density, and AI-generated
  accent application.
- Dedicated Trash black-hole/event-horizon shader icon and soul-release particle
  variants beyond the shared WebGL atmosphere layer.
- External texture recovery for FBX/OBJ assets that reference textures outside the vault
  virtual file set; embedded textures and geometry load normally.
- Codec support for OGV remains dependent on the WebView's bundled codec set.
- Optional EXIF/XMP metadata inspector and further cross-platform packaging work.
