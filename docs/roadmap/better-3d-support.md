# Better 3D Support

> **Status: Deferred beyond 0.5.0.** Viewer parity is tracked by R9 in
> [`../BACKLOG.md`](../BACKLOG.md); automatic companion texture/material linking remains deferred.

## Goals

- Automatically discover and associate companion files for 3D assets (textures, normal/roughness/metallic maps, `.mtl`, side-by-side texture folders) without requiring manual wiring.
- Improve material and texture loading in the previewer so models render accurately offline out of the box.
- Keep the zero-sidecar rule intact: texture/material relationships live in the vault database rather than writing helper files into user asset directories.
- Expand inspection metadata for 3D files (mesh/material/texture summary, broken or missing texture references).
