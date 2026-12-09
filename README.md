# Visionary Vault (vVault) — Tauri v2 + Rust Rewrite

A fast, non-destructive, zero-sidecar Digital Asset Manager (DAM) engineered for **10,000+ assets minimum**, built on:
- **Pure Rust Headless Core (`crates/vvault-core`)** — Nested enum message-passing (`VaultMessage`) processed by a central sequential `Dispatcher` + concurrent WAL read pool + SQLite FTS5 + deterministic JSONL/Turtle snapshots + BLAKE3 hash auto-relinking.
- **Headless CLI & Stdio MCP Server (`crates/vvault-cli`)** — `vvault ops`, `vvault call`, `vvault mcp`, `vvault serve`.
- **Tauri v2 Desktop (Windows x86_64 primary) + Web + Mobile-ready UI (`apps/desktop`)** — Powered by **AWE** (`@awe/core`, `@awe/extended`) and **Praxis** (`@praxis/core`, `@praxis/themes` with Astryx fallback), governed by **AFWE** (`.afwe/`).

## Quick Checks (Phase 0)

```powershell
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo run -p vvault-cli -- ops --json
pnpm --dir apps/desktop typecheck
pnpm --dir apps/desktop build
```
