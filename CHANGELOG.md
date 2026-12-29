# Changelog

All notable changes to Visionary Vault are documented here. Normal releases use `0.5.0`
and later; pre-release builds use `-dev` and ship in the side-by-side Visionary Vault Dev app.

## [Unreleased]

### Added

- Canonical categorized backlog in [`docs/BACKLOG.md`](docs/BACKLOG.md).
- Nightly release-note draft in [`docs/releases/nightly-0.5.0-dev.md`](docs/releases/nightly-0.5.0-dev.md).

### Changed

- Version bumped to **0.5.0 Beta** for the normal build and **0.5.0-dev** for Visionary Vault Dev.
- Normal builds now exclude the search tuning lab and its mutating settings; tuning remains
  available only in the nightly channel.
- Update checks are channel-aware: normal builds track stable releases only; nightlies may
  include prereleases.
- Reconciled stale roadmap, Store, parity, and README status with the canonical backlog.

### Fixed

- AI update checking no longer offers nightly prereleases to normal builds.
- Documentation no longer reports implemented semantic search or the theme editor as missing.

## [0.1.0-alpha] - 2026-12-01

- Initial alpha release. See README and git history for the Rust/Tauri rewrite feature set.
