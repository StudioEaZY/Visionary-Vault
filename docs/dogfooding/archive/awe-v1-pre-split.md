# AWE Dogfooding Log (`StudioEaZY/awe-main`)

Consumer-perspective engineering log for **AWE (`@awe/core`, `@awe/extended`)** during the Visionary Vault Tauri v2 + Rust rewrite.
Signal tags: `WIN` · `FRICTION` · `DEFECT` · `TURN_AUDIT`

---

## Findings

### [T-000] `FRICTION` — Tailwind v4 Utility Dependency Collides With Astryx/Praxis Unless Isolated
- **Context:** Consuming `@awe/core` and `@awe/extended` alongside `@praxis/core` / `@astryxdesign/core`.
- **Detail:** AWE's toolkit JSX relies directly on Tailwind v4 utility classes (`flex-1`, `text-neutral-400`, etc.), while Astryx/Praxis strictly warn against loading CSS resets / Tailwind Preflight on top of Astryx tokens.
- **Consumer Workaround:** Imported only `tailwindcss/theme.css` + `tailwindcss/utilities.css` (omitting `preflight.css`) with `@source` scoped strictly to `awe_main/src/toolkit*` in `apps/desktop/src/styles/awe-bridge.css`.
- **Upstream Recommendation:** Ship pre-compiled scoped CSS for `@awe/core` + `@awe/extended` or use CSS modules/custom properties internally so consumers don't have to configure Tailwind v4 `@source` paths to sibling packages.

### [T-001] `DEFECT` — `@awe/extended` Barrel Misses Default-Exported `AppFrame`
- **Context:** Importing `AppFrame` from `@awe/extended` (`packages/awe-extended/index.ts` -> `src/toolkit-extended/index.ts`).
- **Detail:** `src/toolkit-extended/index.ts` uses `export * from './AppFrame'`, while `AppFrame.tsx` only exports `export default function AppFrame(...)`. TypeScript (`TS2305`) and Vite fail if a consumer imports `{ AppFrame } from '@awe/extended'`.
- **Consumer Workaround:** Added a dedicated `@awe/extended/AppFrame` alias in `vite.config.ts` and `src/types/awe.d.ts` pointing to `src/toolkit-extended/AppFrame.tsx`.
- **Upstream Recommendation:** Add `export { default as AppFrame } from './AppFrame'` (and `export { AppFrame }` in `AppFrame.tsx`).

### [T-001] `DEFECT` — Consuming Raw `awe_main` Source Breaks Consumer `tsc --noEmit`
- **Context:** Running strict TypeScript typechecking (`tsc --noEmit`) in `apps/desktop`.
- **Detail:** Because `@awe/core` and `@awe/extended` point directly to raw `.ts`/`.tsx` files in `awe_main`, consumer `tsc` typechecks `awe_main/src/**` and fails on errors inside AWE (`TS7016` missing `react-dom` declarations in `awe_main/node_modules`, `TS2339` `scopeId` on `ActiveContextStore.ts`, `TS2345` strict undefined callbacks in `usePanelMenuItems.tsx`/`ExtendedPanelHandle.tsx`, `TS2774` always-truthy checks in `ExtendedHeaders.tsx`, plus dozens of `TS6133` unused imports).
- **Consumer Workaround:** Removed `@awe/*` `paths` from `tsconfig.json` (keeping Vite's runtime/build aliases intact) and provided a typed consumer ambient declaration file `apps/desktop/src/types/awe.d.ts`.
- **TURN_AUDIT:** Diagnosing and shimming AWE's unpublished TS errors added ~1 extra round-trip (`turn_necessary: partial`).
- **Upstream Recommendation:** Run `tsc --noEmit` cleanly in `awe_main` CI and publish built `.d.ts` declarations (or `tsup`/`tsc -b` package outputs) for `@awe/core` and `@awe/extended`.

### [T-001] `WIN` — `createSeamLayoutEngine` + `WorkspaceLayout` + `globalPanelRegistry` Bundled Cleanly Under React 19
- **Context:** Wiring the 3-pane Explorer preset (`vvault.sidebar`, `vvault.gallery`, `vvault.inspector`, `app-frame`) in `apps/desktop/src/App.tsx`.
- **Detail:** Once aliased and CSS-bridged, `vite build` transformed all 3,073 modules cleanly into `dist/` (`930 kB` JS / `376 kB` CSS) with zero runtime bundler conflicts against React 19.3 or StyleX.

### [T-002] `WIN` — Verified Live 3-Pane Full-Viewport Layout (`1280x800`) Once `@source` Fixed
- **Context:** Live Chromium verification (`http://127.0.0.1:4173/`) after fixing the relative `@source` depth in `awe-bridge.css` and removing inline panel re-registration from render.
- **Detail:** `[data-panel-id="app-root"]` filled `1280x800` cleanly, top titlebar (`1278x33`) + Window Controls rendered horizontally at top, and all 3 panes (`280px` + `755px` + `238px`) rendered side-by-side with zero console/page errors and zero blank margins.
- **FRICTION Reminder:** When `@source` was off by 1 directory level, Tailwind silently emitted 0 utilities for AWE, collapsing `AppFrame` (`750x326px`) and turning the titlebar vertical — reinforcing why AWE should ship compiled CSS rather than relying on consumer Tailwind `@source` scanning.

### [T-005] `WIN` — `WorkspaceLayout` + `globalPanelRegistry` + `globalCommandRegistry` Hosted Live 3-Pane DAM With Zero Panel Remounts
- **Context:** Replacing Phase 0 smoke panels with real `SidebarPanel`, `GalleryPanel`, and `InspectorPanelView` connected to Zustand `useVaultStore`, `vvault.*` commands in `globalCommandRegistry`, and `AppFrame`.
- **Detail:** Docking layout, drag/drop assignment across AWE panes, Command Palette (`Ctrl+K`) dispatch, and live virtualized gallery state updates all ran smoothly with zero panel remounts (`PersistentViewHost` remained rock solid once panels were registered once at module init and read Zustand selectors).

### [T-005] `FRICTION` — Ambient Type Declarations Still Required (`awe.d.ts`) Until Package `.d.ts` Outputs Ship
- **Context:** Registering `vvault.*` commands on `globalCommandRegistry` and consuming `WorkspaceLayout` props under `strict: true` TS in Phase 3.
- **Detail:** Still depends on our consumer `src/types/awe.d.ts` + `@awe/extended/AppFrame` Vite alias because raw `awe_main` TS source fails `tsc --noEmit` directly.
- **TURN_AUDIT:** `turn_necessary: true` — core Phase 3 DAM UI shipped and verified live in Chromium.
