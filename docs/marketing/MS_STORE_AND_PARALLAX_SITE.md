# Visionary Vault: Microsoft Store & Parallax Marketing Blueprint

> Status: **4 of 6 Partner Center sections Complete** for Submission 1 (`9NNQD7L8316D`, `0.1.0-alpha`). All visual assets are Upscayl 4K PNGs under `docs/marketing/ms-store/`.

---

## 0. Live Partner Center Status (`9NNQD7L8316D`)

- **Store ID:** `9NNQD7L8316D`
- **Direct Store URL:** `https://apps.microsoft.com/detail/9NNQD7L8316D`
- **Partner Center Overview:** `https://partner.microsoft.com/en-us/dashboard/products/9NNQD7L8316D/overview`
- **Package Identity Name:** `StudioEaZY.VisionaryVault`
- **Package Identity Publisher:** `CN=2F2D5E60-CB87-4C52-8FF6-18644E38D8F7`
- **Publisher Display Name:** `StudioEaZY`
- **Package Family Name (PFN):** `StudioEaZY.VisionaryVault_brddcah7cnpaj`

| Section | Status | Notes |
|---|---|---|
| **Pricing and availability** | `Complete` | Free (`USD 0`), all worldwide markets, public Store visibility, release ASAP |
| **Packages** | `Complete` | `VisionaryVault_0.1.0.0_x64.msix` (`19.0 MB`, `Validated`, 0 errors) |
| **Store listings** | `Complete` | `English (United States)` copy, 7 SEO keywords (`vVault`, etc.), all 5 4K assets |
| **Submission options** | `Complete` | `runFullTrust` restricted capability justification saved |
| **Properties** | `Incomplete` | Category `Photo + video`, Website `https://vvault.studioeazy.com`, Support `vvault@studioeazy.com` saved. **Blocked on Privacy Policy** (`Based on the capabilities your submission declares, a privacy policy URL is required.`). |
| **Age ratings** | `Not started` | Requires completing the IARC age ratings questionnaire manually |

### Remaining Items Before Clicking **Submit for certification**
1. **Website & Privacy Policy (`vvault.studioeazy.com`):** Build and deploy `https://vvault.studioeazy.com` (using `/nano-banana-parallax`) including a public privacy policy at `https://vvault.studioeazy.com/privacy` (local-first storage, optional cloud vision/AI routing only when configured, zero tracking by default). Alternatively, Partner Center offers a **Provide privacy policy text** radio button inside **Properties** if you want to submit before the site is live.
2. **Age ratings (IARC):** Complete the short IARC questionnaire in Partner Center.
3. **Click Submit for certification:** Microsoft signs `VisionaryVault_0.1.0.0_x64.msix` for free during review.

### Next Priority Roadmap Item (Documented Only)
- **Translations / i18n:** Add multi-language UI strings and localized Microsoft Store listings (`Store listings -> Add/remove languages`) as a high-priority follow-up once the initial English (`en-us`) Store submission clears certification.

---

## 1. Microsoft Store Listing Copy

### App Title
Visionary Vault

### Subtitle
A faster, leaner, more beautiful visual organizer that lives alongside your file manager.

### Short Description (Store Summary)
Browse, tag, and rediscover tens of thousands of references, screenshots, videos, and design files without moving your folders or cluttering them with sidecar files.

### Full Store Description
Visionary Vault is not a file manager replacement. It is the visual companion you open alongside File Explorer when you want somewhere genuinely beautiful to browse, curate, and look at your work.

Built in native Rust and Tauri v2, Visionary Vault stays dramatically lighter and faster than traditional tagging managers like Eagle, TagStudio, Adobe Bridge, and DigiKam.

Key features:
- Index existing folders in place with zero forced copying and zero sidecar clutter.
- Stay smooth at 10,000+ assets with virtualized Grid, Waterfall, River, Justified, Landscape, and List views.
- Customize your Inspector palettes with Material 3 Expressive shapes (try Pixel with On Hover in Settings -> Appearance).
- Filter instantly by perceptual OKLab color similarity (with drag/Shift/Ctrl swatch selection and right-click color search), flat tags, custom fields with per-asset eye toggles, and blended exact/fuzzy/semantic search.
- Recover moved or renamed files with the Missing & Relink workbench, BLAKE3 fingerprinting, and optional zero-KB hardlink shadows.
- Review images and videos with spatial region pins and frame-accurate timeline notes.
- Explore connections in the interactive Relationship Graph.
- Automate workflows with the built-in CLI, local HTTP API, and Model Context Protocol (MCP) server.

### Staged Store Visual Assets (`docs/marketing/ms-store/`)
| Asset | File | Dimensions | Source |
|---|---|---|---|
| Store Logo | `store-logo-300x300.png` | `300x300` PNG | Nano Banana generated mark tile (`#111318`) |
| Desktop Hero Banner | `hero-3840x2160.png` | `3840x2160` PNG | 4K Nano Banana studio backdrop + 4K Lanczos-upscaled Waterfall capture |
| Screenshot 1 (Waterfall Dark) | `screenshot-1-waterfall-dark-3840x2160.png` | `3840x2160` PNG | 4K upscaled real `01_INSPIRATION` (`2025-08` expanded, `2025-09` collapsed, multi-select Inspector) |
| Screenshot 2 (River Dark) | `screenshot-2-river-dark-3840x2160.png` | `3840x2160` PNG | 4K upscaled real `01_INSPIRATION` River mixed-aspect flow |
| Screenshot 3 (Light Mode) | `screenshot-3-river-light-3840x2160.png` | `3840x2160` PNG | 4K upscaled real Light Mode with redesigned multi-select Inspector |

### Microsoft Partner Center Submission Steps
1. Sign in to [Microsoft Partner Center](https://partner.microsoft.com/dashboard) and reserve/select **Visionary Vault**.
2. Upload the Windows x64 + ARM64 installer (`.msi` or MSIX packaged from `apps/desktop/src-tauri/msix/AppxManifest.template.xml` and `tauri.msix.conf.json`).
3. Upload the staged assets from `docs/marketing/ms-store/`:
   - `store-logo-300x300.png`
   - `hero-3840x2160.png`
   - `screenshot-1-waterfall-dark-3840x2160.png`
   - `screenshot-2-river-dark-3840x2160.png`
   - `screenshot-3-river-light-3840x2160.png`
4. Paste the Title, Subtitle, Short Description, and Full Store Description above.
5. Once certification finishes and the direct `apps.microsoft.com/detail/<product-id>` URL is live, swap the pending search link in `README.md`.

### MSIX / MSI / ARM64 Build Readiness
- Config: `apps/desktop/src-tauri/tauri.msix.conf.json`
- Manifest template: `apps/desktop/src-tauri/msix/AppxManifest.template.xml`
- Release workflow: `.github/workflows/release-matrix.yml` (Windows x64 + ARM64, macOS Universal, Linux AppImage + deb, Web zip, auto-upload to GitHub Releases)
