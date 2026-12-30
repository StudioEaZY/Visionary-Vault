# Future Roadmap: PhotoCraft Read-Only Format Decoders & Standalone MIT Packages

> **Status: Deferred beyond 0.5.0.** Tracked under Deferred in [`../BACKLOG.md`](../BACKLOG.md).

**Source Upstream:** [`storytold/photocraft`](https://github.com/storytold/photocraft) — *PhotoCraft: An open-source photo editor written from scratch in pure Rust* (MIT License).

---

## Objective (Post-vVault Stabilization)

Once Visionary Vault's core 10k+ asset engine, UI, and MCP workflows are stable and verified, we will expand native format support—specifically targeting proprietary/closed creative formats that PhotoCraft already decodes in pure Rust, such as **Affinity Photo/Designer/Publisher (`.afphoto`, `.afdesign`, `.afpub`)** and any other raster/vector formats PhotoCraft supports.

## Execution Principles

1. **Read-Only Integration in Visionary Vault**:
   - Use PhotoCraft's decoders strictly as **read-only** thumbnailers, metadata extractors, and Lightbox composite/layer viewers inside `vvault-core` and the `vault://` media pipeline.
   - Never mutate or re-save proprietary `.afphoto`/Affinity files.
2. **Standalone, Open-Source Package Redistribution**:
   - Extract/adapt the format decoders into clean, zero-UI standalone Rust crates (and optionally WASM/npm bindings if needed for Web/Lightbox layer inspection) published independently so the wider Rust/creative-tools ecosystem can use them without pulling in all of PhotoCraft or vVault.
3. **Strict Attribution & Downstream Discipline**:
   - Preserve the **MIT License** across all extracted/adapted decoder crates.
   - Explicitly credit **PhotoCraft (`storytold/photocraft`)** as the original author/owner in `Cargo.toml`, `LICENSE`, `NOTICE`, and `README.md` of every standalone crate.
   - Maintain a documented downstream sync workflow (tracking upstream `storytold/photocraft` commits/releases) so decoder bugfixes and newly added formats flow cleanly downstream.
