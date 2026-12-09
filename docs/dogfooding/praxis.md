# Praxis (+ Astryx Fallback) Dogfooding Log (`StudioEaZY/Praxis`)

Consumer-perspective engineering log for **Praxis (`@praxis/core`, `@praxis/themes`)** with **Astryx (`@astryxdesign/core`)** fallback during the Visionary Vault Tauri v2 + Rust rewrite.
Signal tags: `WIN` · `FRICTION` · `FALLBACK` · `DEFECT` · `TURN_AUDIT`

---

## Astryx Fallback Registry

| Component / Need | Missing / Incomplete in Praxis | Astryx Fallback Used | Notes |
| :--- | :--- | :--- | :--- |
| Typography (`Heading`, `Text`) | No `PraxisHeading` or `PraxisText` exported in `@praxis/core` | `Heading`, `Text` from `@astryxdesign/core` | Works seamlessly inside `<PraxisProvider withAstryxTheme>` (note: `Text` supports `sm`/`md`/`lg`, not `xs`) |

---

## Findings

### [T-000] `FRICTION` — StyleX Unplugin Requires Internal Monorepo `rootDir` & Alias Wiring
- **Context:** Consuming `@praxis/core` and `@praxis/themes` as raw TypeScript source packages from outside the `Praxis` repo.
- **Detail:** Because `@praxis/core` imports `@praxis/themes/tokens.stylex` and compiles via `@stylexjs/unplugin`, external consumers must replicate `Praxis/apps/preview/vite.config.ts` (`stylex.vite` before `react()`, `unstable_moduleResolution.rootDir` pointing at `Praxis`, and explicit StyleX `aliases`).
- **Upstream Recommendation:** Publish pre-built `dist/` artifacts with compiled StyleX CSS/JS or export a reusable `createPraxisVitePlugin()` helper for consumers.

### [T-001] `WIN` — Cross-Repo StyleX Compilation Succeeded Cleanly in `vite build`
- **Context:** Building `apps/desktop` with `@stylexjs/unplugin@0.19.2`, React 19.3, and Vite 6.4.6.
- **Detail:** `PraxisProvider`, `InspectorPanel`, `PraxisButton`, `PraxisBadge`, `PraxisStatusDot`, `PraxisToken`, and `praxisVars` compiled cleanly with StyleX when `stylex.vite(...)` ran before `react()` and `tailwindcss()`. Zero StyleX resolution failures!

### [T-001] `FRICTION` — Raw `@praxis/core` Source Files Fail Consumer `noUnusedLocals`
- **Context:** Running `tsc --noEmit` in `apps/desktop` with `"noUnusedLocals": true`.
- **Detail:** `Praxis/packages/praxis-core/src/components/*.tsx` contains 14 unused default `React` imports (`TS6133`), which fail consumer `tsc` when consuming raw `.tsx` source via `tsconfig.json` `paths`. Also `PraxisBadge` uses `variant` (not `tone`) and `PraxisStatusDot` uses `status` (not `tone`).
- **Consumer Workaround:** Set `"noUnusedLocals": false` and `"noUnusedParameters": false` in `apps/desktop/tsconfig.json`.
- **Upstream Recommendation:** Enable `noUnusedLocals` in `Praxis` CI or ship compiled `.d.ts` + JS outputs.

### [T-001] `FALLBACK` — Typography (`Heading`, `Text`) Falls Back to `@astryxdesign/core`
- **Context:** Rendering panel headings and body descriptions in Phase 0 3-pane shell.
- **Detail:** `@praxis/core` provides controls and atoms (`PraxisButton`, `PraxisBadge`, `PraxisToken`, `InspectorPanel`, etc.) but not general typography wrappers, so we imported `Heading` and `Text` from `@astryxdesign/core` inside `<PraxisProvider withAstryxTheme>`.

### [T-005] `WIN` — Full Praxis Atom Suite Rendered Live With Zero Tailwind Preflight Collisions
- **Context:** Authoring `SidebarPanel`, `GalleryPanel`, `FilterBar`, `GalleryCard`, `InspectorPanelView`, `VaultManagerModal`, and `CommandPaletteModal` purely with `@praxis/core` + `@stylexjs/stylex` + `praxisVars`.
- **Detail:** `PraxisAdaptiveDialog`, `PraxisTextInput`, `PraxisTextArea`, `PraxisSlider`, `PraxisSegmented`, `PraxisSelect`, `PraxisSwitch`, `PraxisToggleButton`, `PraxisToken`, `PraxisBadge`, `PraxisStatusDot`, `PraxisButton`, `PraxisIconButton`, `PraxisDropdownMenuItem`, `InspectorPanel`, and `ColorPalette` all compiled cleanly under `@stylexjs/unplugin` (`ast: false` Tailwind preflight confirmed in CSS bundle) and ran interactively with 0 console errors.

### [T-005] `FRICTION` — Consumer Form & Narrow-Pane Ergonomics (`PraxisTextInput`, `PraxisTextArea`, `PraxisSlider`, `InspectorPanel`)
- **Context:** Wiring live forms, notes editing, zoom slider, and 7 stacked `InspectorPanel` sections inside AWE's `~240px–330px` Right Dock at `1280×800`.
- **Detail:**
  1. **`PraxisTextInput`** does not accept `onKeyDown` in `PraxisTextInputProps`, forcing consumers to wrap single-line inputs in `<form onSubmit>` even for small tag/link quick-add rows.
  2. **`PraxisTextArea`** defaults `maxLength` to **`240`** characters — too short for Markdown DAM notes unless consumers remember to override `maxLength={10000}`.
  3. **`PraxisSlider`** makes `label: string` mandatory (disallowing icon/compact unlabeled zoom sliders with `aria-label`).
  4. **`InspectorPanel`** sets `overflow: 'hidden'` without `flexShrink: 0` (or internal flex safety), so placing multiple `InspectorPanel` instances inside a `flex-direction: column; overflow-y: auto` right dock causes Chromium flexbox to shrink all bodies vertically to fit the viewport, clipping content until wrapped in explicit `flexShrink: 0` containers.
  5. **Narrow Inline Input + Clear Button:** Inside `240px` inspector panes, `PraxisTextInput`'s built-in `20px` clear button plus `clearable` default leaves almost no readable width when placed horizontally beside a label + action button; passing `clearable={false}` and stacking label/input rows fixed readability (`CC-BY-4.0`, `crimson_mecha.png`).
- **Upstream Recommendation:** Forward standard `onKeyDown` on `PraxisTextInput`; default `PraxisTextArea` `maxLength` to `undefined` unless provided; allow optional `label` with `ariaLabel` on `PraxisSlider`; and set `flexShrink: 0` on `InspectorPanel` root styles.

### [T-005] `FALLBACK` — `@astryxdesign/core` `Text` Size Restriction (`xs` Invalid)
- **Context:** Rendering helper captions in `VaultManagerModal`, `GalleryPanel`, and `InspectorPanelView`.
- **Detail:** `Text` from `@astryxdesign/core` rejects `size="xs"` (`TS2322`); `size="sm"` must be used as the smallest Astryx `TextSize`.
- **TURN_AUDIT:** `turn_necessary: true` — caught and fixed flex clipping + narrow inspector input layout in the same live verification loop.
