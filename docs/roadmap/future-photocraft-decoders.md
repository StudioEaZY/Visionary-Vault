# Future Roadmap: Craft-Libs / PhotoCraft Read-Only Format Decoders

> **Status: Partially piloted in 0.5.5 (Labs `craft-psd` dual engine); full suite deferred to 0.5.6 / 0.6.0.** Tracked under Deferred in [`../BACKLOG.md`](../BACKLOG.md).

**Source Upstream:** [`storytold/craft-libs`](https://github.com/storytold/craft-libs) (Apache-2.0 / MIT, extracted from [`storytold/photocraft`](https://github.com/storytold/photocraft)).

---

## 0.5.5 Pilot Milestone (Labs)

In Visionary Vault `0.5.5`, `craft-psd` is wired behind a **Labs -> PSD Decoder Engine** toggle (`Legacy` vs `Craft PSD`) so real PSD/PSB libraries can be compared safely against the existing `psd` crate without changing the default decoder yet.

## Objective (0.5.6 / 0.6.0 Full Suite)

Once the `craft-psd` Labs pilot proves out across large PSD/PSB files, replace the legacy `psd` crate and expand native pure-Rust read-only decoders across the formats supported by `storytold/craft-libs`:

- Layered design & raster editors: `psd` / `psb`, `xcf` (GIMP), `pdn` (Paint.NET), `kra` (Krita), `ora` (OpenRaster), `cdr` (CorelDRAW), `indd` (InDesign)
- UI & vector tools: `fig` (Figma), `sketch`, `eps` / `ps`
- High-dynamic-range & modern imaging: `jxl`, `heif`, `exr`, camera RAW
- Affinity `.afphoto` / `.afdesign` / `.afpub` pure-Rust decoders (beyond the O(1) embedded thumbnail extractor already shipped in `0.5.5`)

## Execution Principles

1. **Read-Only Integration in Visionary Vault**:
   - Use `craft-libs` decoders strictly as **read-only** thumbnailers, metadata extractors, and Lightbox composite/layer viewers inside `vvault-core` and the `vault://` media pipeline.
   - Never mutate or re-save proprietary source files.
2. **Standalone, Open-Source Package Discipline**:
   - Where standalone extraction makes sense, keep decoder wrappers clean and UI-free so they can be reused cleanly without pulling in app chrome.
3. **Strict Attribution & Downstream Discipline**:
   - Preserve Apache-2.0 / MIT attribution for **PhotoCraft / `storytold/craft-libs`** in `Cargo.toml`, `LICENSE`, `NOTICE`, and `README.md`.
   - Maintain a documented pinned-rev sync workflow against upstream `storytold/craft-libs` so decoder fixes flow cleanly downstream.

