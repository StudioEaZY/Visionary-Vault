# Compact Semantic Search & Image Understanding

> **Status: Implemented and signed off for 0.5.0.** The local semantic engine ships in both
> channels; the Pre-RC1 tuning lab is retained only in Visionary Vault Dev nightly builds.
> Active follow-up work is tracked in [`../BACKLOG.md`](../BACKLOG.md).

## Goals

- Support thousands of fast semantic searches across tens of thousands of images using a single compact index ("one small brain").
- Provide general image understanding and semantic search without requiring heavyweight GPU setups or sprawling multi-model pipelines.
- Support batch image indexing routed to either:
  - A **local on-device model**, or
  - An **online model** (opt-in, for users who want cloud throughput or higher recall).

## Hard Constraint (On-Device Models)

- Every on-device model we ship or support **must run on CPU within 8 GB to 16 GB of system RAM**.
- If a model requires a dedicated GPU or exceeds the 8 GB to 16 GB CPU RAM envelope, **it is out**. That simple.

## Notes for Future Evaluation

- Favor small, quantized vision-embedding / image-understanding models paired with a compact vector index stored inside the vault directory so everything stays portable and fast on modest machines.
- Batch processing should remain non-blocking, resumable, and aligned with the existing chunked background worker model.
