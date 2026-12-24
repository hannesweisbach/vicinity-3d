# 03: Interfaces

Status: todo
Needs: 02
Size: S

## Goal

Fix the types that let all later packages be built independently of each other.

## Read first

- `docs/architecture.md`, section *Annotation format*
- `src/shared/formats.ts`
- Handoff notes of package 02

## Deliverables

- `src/core/model.ts`: `ModelDoc` with part tree, bodies, faces, edges, corners, layers, units, up axis, bounding box, warnings
- `src/shared/messages.ts`: typed messages host ↔ webview and host ↔ MCP server
- `schemas/notes.schema.json`, registered under `contributes.jsonValidation` for `*.notes.json`
- `test/helpers/box.ts`: a hand-made `ModelDoc` of a 40 × 20 × 10 box with correct faces, edges and corners

## Acceptance check

- [ ] Types compile and the box passes a consistency check: triangle ranges cover all triangles, every edge names two faces, `ref` values are unique.
- [ ] The schema accepts the example in `docs/architecture.md` and rejects a broken one.

## Watch out

- Geometry goes in typed arrays that can be transferred to the webview and the worker without copying.
- Parts can be used several times with different positions. `ref` values must be unique for each occurrence, and all reported coordinates are world coordinates.
- Drawings may have very large coordinates (map data in DXF). 32-bit floats lose precision there, so store an origin offset as normal numbers.
- Models without faces (DXF) and without edges (raw meshes before package 10) must be valid.
- Surface and curve descriptions follow `SurfaceData` and `CurveData` of `occt-wasm`, plus `inferred` and `error` for results from meshes.

## Handoff notes

_None yet._
