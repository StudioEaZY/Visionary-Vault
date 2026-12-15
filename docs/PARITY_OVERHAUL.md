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

## Known follow-ups

- Full custom theme token editor beyond accent, color mode, density, and AI-generated
  accent application.
- Dedicated Trash black-hole/event-horizon shader icon and soul-release particle
  variants beyond the shared WebGL atmosphere layer.
- External texture recovery for FBX/OBJ assets that reference textures outside the vault
  virtual file set; embedded textures and geometry load normally.
- Codec support for OGV remains dependent on the WebView's bundled codec set.
- Optional EXIF/XMP metadata inspector and further cross-platform packaging work.
