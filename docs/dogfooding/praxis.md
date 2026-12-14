# Praxis Design System (+ Astryx Fallback) Dogfooding Log (`StudioEaZY/Praxis` · Batch 3 / `54/54 Ready`)

> **Baseline:** `Praxis` `main` @ `456c472` / `fea52c6` (*"Batch 3 (54/54 Ready), `@praxis/themes/vite`, `PraxisSurface`, `PraxisHeading`, `PraxisText`, strict TS, vVault dock/form fixes"*)
> **Previous Archive (Pre-Batch 3 / `T-000`–`T-005`):** [praxis-v1-pre-batch3.md](./archive/praxis-v1-pre-batch3.md)
>
> Signal tags: `WIN` · `FRICTION` · `FALLBACK` · `DEFECT` · `TURN_AUDIT`

---

## Astryx Fallback Registry

| Component / Need | Missing / Incomplete in Praxis | Astryx Fallback Used | Notes |
| :--- | :--- | :--- | :--- |
| *(None active)* | `PraxisHeading` & `PraxisText` (with `xs` / `2xs` sizes) shipped in Batch 3 | *Replaced `@astryxdesign/core` `Heading` / `Text` completely* | Only `@astryxdesign/core/reset.css` + `astryx.css` remain for base CSS tokens underneath `PraxisProvider`. **0 active component fallbacks!** |

---

## Resolution of Pre-Batch 3 (`v1`) Issues

| Prior Issue (`praxis-v1-pre-batch3.md`) | Status in Praxis Batch 3 (`fea52c6` / `456c472`) | Verification |
| :--- | :--- | :--- |
| Manual StyleX `rootDir` & alias boilerplate in `vite.config.ts` | **RESOLVED** | Replaced with `@praxis/themes/vite.mjs` (`createPraxisVitePlugins` + `getPraxisViteResolve`). |
| Consumer `tsc` failing `noUnusedLocals` on raw `@praxis/core` TSX | **RESOLVED** | Re-enabled `"noUnusedLocals": true` and `"noUnusedParameters": true` in `tsconfig.json`; `tsc --noEmit` exited `0` cleanly! |
| Missing typography primitives (`Heading`, `Text` fallback) | **RESOLVED** | Batch 3 exported `PraxisHeading` & `PraxisText` (including `size="xs"` / `2xs` and `tabularNums`). Zero Astryx typography imports remain. |
| `PraxisTextInput` lacking `onEnter`/`onKeyDown` | **RESOLVED** | Added `onEnter` & `onKeyDown`; removed redundant `<form onSubmit>` wrappers across modals and inspector rows. |
| `PraxisSlider` requiring `label` prop | **RESOLVED** | `label` is now optional with `ariaLabel` & `hideReadout` — clean compact gallery zoom slider. |
| `InspectorPanel` compressing inside `flex-direction: column` docks | **RESOLVED** | `InspectorPanel` now includes native `flexShrink: 0`, `panelGradient`, and `pattern="noise"` default. Removed all consumer wrapper divs! |

---

## Findings

### [T-006] `WIN` — `PraxisSurface`, Batch 3 Typography & `@praxis/themes/vite` Eliminated Every Consumer Workaround
- **Context:** Full Phase 3.5 migration across `vite.config.ts`, `tsconfig.json`, modals, `FilterBar`, `GalleryCard`, `SidebarPanel`, `GalleryPanel`, and `InspectorPanelView`.
- **Detail:**
  - `createPraxisVitePlugins(stylex)` + `getPraxisViteResolve()` replaced 30 lines of custom StyleX/tsconfig path glue in `vite.config.ts`.
  - Strict TypeScript (`strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`) passed cleanly directly against `@praxis/core` and `@praxis/themes`.
  - `PraxisSurface`, `InspectorPanel` (`panelGradient` + `pattern="noise"`), and `.praxis-noise-subtle` on `GalleryCard` and AWE `.awe-panel` shells unified the entire studio surface aesthetic seamlessly.
  - All 6 prior Batch 0–2 friction items logged in [praxis-v1-pre-batch3.md](./archive/praxis-v1-pre-batch3.md) were resolved upstream and verified cleanly in Chromium (`0` console errors).

### [T-006] `FRICTION` — Consumer Wrapper Styles Needed to Mirror Praxis Noise/Gradient Into Third-Party Shells (`praxis-awe-bridge.css`)
- **Context:** Applying Praxis gradient + calibrated fractalNoise directly to AWE's outer `.awe-app-frame`, `.awe-app-titlebar`, and `.awe-panel` containers.
- **Detail:** `textures.css` currently defines `.praxis-noise-subtle` as a class selector rather than exposing a reusable CSS custom property for the SVG fractalNoise URL (`--praxis-noise-image`) and `--praxis-panel-gradient` directly as standard CSS variables alongside the StyleX `praxisVars` contract (note: `--praxis-noise-opacity` is in `textures.css`, whereas `panelGradient` and `panelShadow` live in StyleX-hashed `stylexThemes.ts`). Bridging them into `.awe-panel` required duplicating the `linear-gradient(...)` and `feTurbulence` data-URI rule in `praxis-awe-bridge.css`.
- **Upstream Recommendation:** Expose `--praxis-panel-gradient`, `--praxis-panel-shadow`, and `--praxis-noise-svg` CSS custom properties in `@praxis/themes/textures.css` (scoped by `[data-praxis-platform][data-praxis-mode]`) so hybrid containers (like AWE panels, Tauri shells, or third-party docks) can inherit exact Praxis materiality cleanly in CSS without duplicating gradient strings.
- **TURN_AUDIT:** `turn_necessary: true` — migration completed cleanly in one cohesive pass.

### [T-007] `WIN` / `FRICTION` — Praxis Adaptive Controls Powered All Phase 4 Modals & Power Views With Minor Token Constraints
- **Context:** Building `LightboxModal`, `OfflineAssetViewer`, `EmmetFolderModal`, `FolderDeleteModal`, `SettingsSnapshotsModal`, `TagManagerView`, `RelationsGraphView`, `TrashView`, and `SalvageYardView` on `@praxis/core` Batch 3 + `@praxis/themes` (`0` Tailwind utilities).
- **Detail:**
  - `PraxisAdaptiveDialog`, `PraxisSegmented`, `PraxisSelect`, `PraxisTextInput`, `PraxisTextArea`, `PraxisCheckboxListItem`, `PraxisSlider`, `PraxisSurface`, `PraxisBadge`, `PraxisHeading`, and `PraxisText` composed cleanly under strict TypeScript (`noUnusedLocals: true`, `noUnusedParameters: true`) with dynamic `platform` (`desktop`/`web`/`mobile`) and `colorMode` (`dark`/`light`) switching.
  - **Minor Friction Notes:** `PraxisText` `color` union (`inherit | disabled | primary | secondary | muted | accent`) omits `'error'`/`'danger'` (used `PraxisBadge variant="error"` cleanly instead), and `PraxisText` weights/tags remain cohesive via `PraxisHeading` + `PraxisBadge`.
- **TURN_AUDIT:** `turn_necessary: true` — zero Astryx component fallbacks required throughout all of Phase 4.

### [T-008] `WIN` / `FRICTION` — Praxis Built Phase 5 Shadow Guard & Eagle Port Wizard With Strict TS Token Audit
- **Context:** Authoring `ShadowGuardModal.tsx` and `EaglePortModal.tsx` plus updating `VaultManagerModal.tsx`, `SidebarPanel.tsx`, and `GalleryPanel.tsx` using only `@praxis/core`, `@praxis/themes`, and StyleX (`0` Tailwind classes).
- **Detail:**
  - Strict TypeScript (`noUnusedLocals: true`, `noUnusedParameters: true`) caught 3 ergonomic API differences against consumer intuition:
    1. `PraxisButtonProps` supports `variant?: 'primary' | 'secondary' | 'ghost'` (no `'danger'` / `'destructive'` variant and no `size` prop unlike `PraxisIconButton`).
    2. `PraxisSwitchProps` accepts `{ label, checked, onChange }` with no `isDisabled` prop (unlike `PraxisButton`, forcing a consumer wrapper with `pointerEvents: 'none'` + reduced opacity for cross-volume disabled root Shadow Guard switches).
    3. `PraxisSurface` uses `variant: 'inset' | 'panel' | 'elevated'` (with `praxisVars.surfacePanel`) and `PraxisText` uses `weight: 'normal' | 'medium' | 'semibold' | 'bold'` (not `'regular'`).
  - Once aligned, `tsc --noEmit`, `vite build`, and live Chromium inspection of both multi-step dialogs passed with `0` console errors and `0` failed requests.
- **Upstream Recommendation:**
  - Add `variant?: 'danger'` (or `tone?: 'destructive'`) to `PraxisButtonProps` for irreversible confirmation actions (e.g., Purge Trash / Delete Originals), and add optional `isDisabled?: boolean` to `PraxisSwitchProps` for consistent accessibility (`disabled` / `aria-disabled`).
- **TURN_AUDIT:** `turn_necessary: true` — zero Astryx component fallbacks used; clean StyleX compilation throughout.

### [T-009] `WIN` / `FRICTION` — Enforced Mandatory Iconography Rule, Fixed `PraxisAdaptiveDialog` 460px Clipping, and Caught `Popover` / `SpacingStep` Constraints
- **Context:** Enforcing `AGENTS.md`'s mandatory no-Sparkles/Star/Wand rule across all icons and building `StudioDialog`, `FiltersModal`, `ManageTagsModal`, `ViewOptionsPopover`, `FilterBar`, and power views (`TagManagerView`, `SalvageYardView`, `TrashView` + `Incinerator`).
- **Detail:**
  - `PraxisAdaptiveDialog` hardcodes `maxWidth: 460px` without a `width` prop, clipping rich multi-column modals; switching to `@praxis/core`'s re-exported `Dialog` + `DialogHeader` + `Layout` primitives in `StudioDialog.tsx` cleanly unlocked responsive `min(780px, 92vw)` / `min(820px, 92vw)` dialogs without Astryx package bloat.
  - **Two `@praxis/core` `Popover` / layout findings caught in live Chromium E2E:**
    1. `Popover` expects numeric `SpacingStep` (`padding={3}`) rather than string tokens (`"md"`).
    2. Because `Popover` renders anchored DOM in-flow rather than portaling to `document.body`, putting `<Popover>` inside an `overflow-x: auto` container (`FilterBar`) clipped `Color Filter`; switching `FilterBar` to `flexWrap: 'wrap'` resolved it, while upstream portal support on `@praxis/core` `Popover` would protect scrollable toolbars automatically.
- **Upstream Recommendation:** Add optional `width` / `size` prop to `PraxisAdaptiveDialog`, and portal `@praxis/core` `Popover` content (or expose `portal={true}`) so popovers never clip inside `overflow: auto`/`hidden` containers.
- **TURN_AUDIT:** `turn_necessary: true` — 0 Sparkles/Star/Wand icons remain; Chromium visual verification confirmed unclipped `StudioDialog`, `Color Filter` popover, and flat Studio panels.


### [T-010] `FRICTION` — `GalleryHeader` & `ViewOptionsPopover` Fully Migrated to `@praxis/core`; `Dialog` vs `Popover` Label & Button Size Inconsistencies
- **Context:** Replacing raw HTML range inputs, buttons, and CSS keycaps in `GalleryHeader.tsx` and `ViewOptionsPopover.tsx` with authentic Praxis primitives (`PraxisIconButton`, `PraxisTextInput`, `PraxisSlider`, `PraxisDivider`, `PraxisText`, `PraxisDropdownMenuRadioItem` + `PraxisKbd`, `PraxisSegmented`, `PraxisSwitch`, `PraxisSurface`, `PraxisButton`), plus fixing `StudioDialog.tsx` TypeScript props.
- **Detail:**
  - `WIN`: `PraxisSlider` (`hideReadout`), `PraxisTextInput` (`clearable` + `leadingIcon`), `PraxisDropdownMenuRadioItem` (built-in `PraxisKbd` caps for `Alt+1`..`Alt+5`), `PraxisSegmented`, `PraxisSwitch`, and `PraxisSurface` (`variant="inset"`) produced cohesive Studio UI chrome with `0` console/popover accessibility warnings in Chromium.
  - `FRICTION`:
    1. `@praxis/core`'s `Dialog` (`DialogProps` from `@astryxdesign/core`) expects `aria-label`, whereas `Popover` expects `label` (mapped internally to `dialogLabel`) — passing `label` on `<Dialog>` in `StudioDialog.tsx` failed `tsc` with TS2322 (`aria-label` resolved it).
    2. `PraxisIconButton` and `PraxisButton` don't spread DOM `...rest` props or `ref` onto their underlying `<button>` (and `PraxisButton` omits `size="sm"`), so wrapping `<PraxisIconButton>` inside `<Popover>` relies on Astryx's DOM-traversal trigger binder rather than React `cloneElement` props.
- **Upstream Recommendation:** Align `label` / `ariaLabel` naming between `Dialog` and `Popover`, forward `ref` + `...rest` DOM props on `PraxisIconButton`/`PraxisButton`, and add `size?: 'sm' | 'md'` to `PraxisButton`.
- **TURN_AUDIT:** `turn_necessary: true` — verified `0` `<input type="range">` elements, authentic `role="slider"` / `role="menuitemradio"` / `PraxisKbd` / `role="switch"` controls, and `0` console errors in Chromium.
