# AWE v2 Dogfooding Log (`StudioEaZY/awe-main` · `@awe/core`, `@awe/dom`, `@awe/react`)

> **Baseline:** `awe_main` `main` @ `eb6cd38` (*"split lean framework-agnostic core/dom/react/svelte packages and full-workspace popouts"*)
> **Previous Archive (Pre-Split AWE v1 / `T-000`–`T-005`):** [awe-v1-pre-split.md](./archive/awe-v1-pre-split.md)
>
> Signal tags: `WIN` · `FRICTION` · `DEFECT` · `TURN_AUDIT`

---

## Resolution of Pre-Split (`v1`) Issues

| Prior Issue (`awe-v1-pre-split.md`) | Status in AWE v2 (`eb6cd38`) | Verification |
| :--- | :--- | :--- |
| Tailwind v4 + Preflight collision (`awe-bridge.css` `@source` workaround) | **RESOLVED** | `@awe/dom/styles.css` (`awe.css`) has **zero Tailwind, zero Preflight**, `@layer awe` isolation, and `--awe-*` CSS tokens. Removed `tailwindcss` and `@tailwindcss/vite` completely from `apps/desktop`. |
| Missing `AppFrame` export in `@awe/extended` | **RESOLVED** | Built-in `AppFrameView` (`windowChrome: 'custom' \| 'native' \| 'embedded'`) is part of `@awe/dom` + `<AweWorkspace appTitle="...">`. |
| Consumer `tsc --noEmit` failing on raw `awe_main` source (`awe.d.ts` ambient shim) | **RESOLVED** | `@awe/core`, `@awe/dom`, and `@awe/react` now ship built `.js` + `.d.ts` in `packages/*/dist/`. Deleted `src/types/awe.d.ts` and passed strict `tsc --noEmit` (`0` errors). |

---

## Findings

### [T-006] `WIN` — `<AweWorkspace>` + Zero-Tailwind `awe.css` Migrated Cleanly & Cut Bundle Size
- **Context:** Migrating Visionary Vault's 3-pane workspace (`App.tsx` + `registerCommands.ts`) onto `@awe/core`, `@awe/dom`, and `@awe/react`.
- **Detail:**
  - Dropping `tailwindcss`, `@tailwindcss/vite`, `@awe/extended`, and `src/types/awe.d.ts` simplified `vite.config.ts` and reduced production output from `3,094 modules / 456.7 kB CSS / 1,078 kB JS` down to **`2,930 modules / 398.4 kB CSS / 968.0 kB JS`**.
  - `--awe-*` custom properties mapped directly onto `--praxis-*` tokens in `praxis-awe-bridge.css`, letting `.awe-app-frame`, `.awe-app-titlebar`, and `.awe-panel` inherit Praxis gradients and fractalNoise cleanly inside `@layer awe`.
  - Real `CommandDef` (`id`, `name`, `plugin`, `section`, `handler`) type-checked strictly under `tsc --noEmit`.

### [T-006] `DEFECT` — Hydrated Default `SeamGrid` Weights (`< 1fr`) + `minWidth` Leave Empty Right-Edge Space in CSS Grid
- **Context:** Initial 1280×800 Chromium render of `<AweWorkspace initialPanels={...}>` before adding an explicit `seamGrid` on `app-root`.
- **Detail:**
  - When `hydrateSeamGridFromPanels` (`awe-core/src/engine/seamGrid.ts`) builds a 3-column grid from `left` + `center` + `right` panels without an explicit `seamGrid`, it assigns `colTracks` fractional weights summing to **`1.0`** (`0.22fr`, `0.5928fr`, `0.1872fr`).
  - `SeamGridView.ts` emits `minmax(${minPx}px, ${track.weight}fr)`. When a side panel specifies `sizing: { minWidth: 260 }` at `1274px` grid width (`0.1872 * 1274 = 238.5px < 260px`), CSS Grid freezes the `right` column at `260px` and evaluates the remaining two tracks (`0.22fr + 0.5928fr = 0.8128fr`).
  - Per the CSS Grid spec, when the sum of `fr` factors is **`< 1.0`**, Grid leaves `(1 - 0.8128)` (`~190px`) of remaining space **unclaimed on the right edge**, crushing the panes to `223px` + `601px` + `260px` instead of filling `1274px`!
- **Consumer Workaround:** Provided explicit `seamGrid` on `app-root` with weights `2.2fr`, `5.3fr`, `2.5fr` (each track `> 1`, always summing `> 1` even when neighbors clamp), which immediately filled `1274px` (`280.3px` + `675.2px` + `318.5px`, `0px` gap).
- **Upstream Recommendation:** In `trackCssSize` (`packages/awe-dom/src/SeamGridView.ts`), scale track `fr` factors by e.g. `100` (or ensure hydrated weights in `hydrateSeamGridFromPanels` sum to `>= 100fr` / `10` instead of `1.0`) so `sum(fr) >= 1` holds even if one or more `minmax(...)` tracks clamp to `minPx`!
- **TURN_AUDIT:** `turn_necessary: true` — caught in live Chromium inspection and cleanly worked around in `App.tsx`.

### [T-007] `WIN` — `<AweWorkspace>` Hosted 5 Dynamic Center Views, Fullscreen Lightbox Overlay & `Ctrl+K` Command Bus
- **Context:** Wiring Phase 4's dedicated center views (`TagManagerView`, `RelationsGraphView`, `TrashView`, `SalvageYardView`), global `paste`/`Space` listeners, and 4 new modal dialogs around `<AweWorkspace>`.
- **Detail:** Swapping center panel views inside `vvault.gallery`, registering 7 new `vvault.*` commands onto `globalCommandRegistry`, and switching `AweWorkspace`'s `theme` prop dynamically (`dark` / `light`) from `SettingsSnapshotsModal` worked seamlessly with `0` panel remounts, `0` console errors, and `0` layout regressions across `50/50` verified HTTP requests in Chromium.
- **TURN_AUDIT:** `turn_necessary: true` — confirmed AWE v2 handles rich multi-view DAM applications cleanly.

### [T-008] `WIN` — `<AweWorkspace>` Handled Live Non-Blocking Scan Banners, Shadow Guard & Multi-Stage Eagle Port Modals
- **Context:** Mounting `ShadowGuardModal` (`> 7` grouped batch & Focus Deck triage), `EaglePortModal` (Ghost Preview, Pinpoint Diagnostics, Cleanup Audit), and non-blocking scan banners over `<AweWorkspace>` while registering `vvault.eagle.port` and `vvault.shadow.reconcile`.
- **Detail:** Both modals opened cleanly over AWE panels with live background state updates (`scanProgress`, `shadowQueue` updates restoring entries back to the gallery in real time, and `1,512` ported Eagle items updating Sidebar folders & Gallery tiles immediately) with `0` layout shifts, `0` console errors, and clean keyboard shortcut isolation inside the Shadow Guard Focus Deck.
- **TURN_AUDIT:** `turn_necessary: true` — AWE v2 panel persistence and command registry scaled smoothly through heavy multi-modal DAM porting flows.

### [T-009] `WIN` — Deep `@awe/core` + `@awe/react` Integration: `deepCollapse`, Tear-Off `submenu-palette`, Layouts & Interleaved Undo
- **Context:** Wiring Phase 6 workspace ergonomics in `App.tsx`, `controllerBridge.ts`, `ViewOptionsPopover.tsx`, `GalleryHeader.tsx`, `SettingsSnapshotsModal.tsx`, and `AwePanelContextMenu.tsx`.
- **Detail:**
  - `onControllerReady`, `toggleCollapse(panelId, { deep: true })`, `onPanelContextMenu`, `addPanel({ type: 'submenu-palette', zone: 'floating', ... })`, `engine.serializeDocument` / `engine.restoreFromDocument`, `resetLayout()`, `history={{ documentAdapter }}`, and `renderBoundaryPrompt` all worked smoothly against compiled `@awe/core` + `@awe/react` with strict TS.
  - Verified live in Chromium: toggling `Left Sidebar` collapsed `Vault Tree` via `deepCollapse` (expanding Gallery from `545px` to `690px`), right-clicking `Gallery` opened fuzzy-searchable `AwePanelContextMenu`, and `Tear Off Floating Palette` spawned a live floating `Display & Filters` panel with `Column`/`Row` toggle.
- **TURN_AUDIT:** `turn_necessary: true` — AWE v2's `WorkspaceController` and `onPanelContextMenu` APIs supported full Studio IDE docking workflows without workarounds.


### [T-010] `FRICTION` — `AppFrameView` Hardcodes Blue `.awe-app-dot` Without an `appIcon` Prop; Titlebar & `deepCollapse` Stay Rock-Solid
- **Context:** Integrating the Visionary Vault logo into AWE's custom AppFrame titlebar (`Visionary Vault`) alongside `GalleryHeader`/`ViewOptionsPopover` `deepCollapse` sidebar toggles and lazy-mounted modals.
- **Detail:**
  - `WIN`: `@awe/core` + `@awe/react` AppFrame & Praxis bridge styling + `deepCollapse` panel controls inside `ViewOptionsPopover` (`PraxisSwitch`) and `GalleryHeader` (`PraxisIconButton`) worked cleanly across standalone SPA builds served by `vvault.exe serve --web-dir`.
  - `FRICTION`: `AppFrameView.renderDefaultTitlebar` (`packages/awe-dom/src/AppFrameView.ts:217-219`) hardcodes `<span class="awe-app-dot">` with no `appIcon` prop on `<AweWorkspace>`, forcing consumers to override `.awe-app-dot` (`width: 18px; height: 18px; background-image: url('/vvault-logo.png')`) in CSS to replace the default blue dot with their application logo.
- **Upstream Recommendation:** Add an optional `appIcon?: React.ReactNode | string` prop on `<AweWorkspace>` / `AppFrameSlots` so desktop & web apps can pass their branded logo cleanly without `!important` `.awe-app-dot` overrides.
- **TURN_AUDIT:** `turn_necessary: true` — verified `.awe-app-dot` logo replacement (`18×18`) and Praxis chrome live in Chromium (`http://127.0.0.1:3400/`).
