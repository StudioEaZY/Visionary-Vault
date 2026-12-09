# Praxis (+ Astryx Fallback) Dogfooding Log (`StudioEaZY/Praxis`)

Consumer-perspective engineering log for **Praxis (`@praxis/core`, `@praxis/themes`)** with **Astryx (`@astryxdesign/core`)** fallback during the Visionary Vault Tauri v2 + Rust rewrite.
Signal tags: `WIN` · `FRICTION` · `FALLBACK` · `DEFECT` · `TURN_AUDIT`

---

## Astryx Fallback Registry

| Component / Need | Missing / Incomplete in Praxis | Astryx Fallback Used | Notes |
| :--- | :--- | :--- | :--- |
| Typography (`Heading`, `Text`) | No `PraxisHeading` or `PraxisText` exported in `@praxis/core` | `Heading`, `Text` from `@astryxdesign/core` | Works seamlessly inside `<PraxisProvider withAstryxTheme>` |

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
