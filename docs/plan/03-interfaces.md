# 03: Interfaces

Status: done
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

- [x] Types compile and the box passes a consistency check: triangle ranges cover all triangles, every edge names two faces, `ref` values are unique.
- [x] The schema accepts the example in `docs/architecture.md` and rejects a broken one.

## Watch out

- Geometry goes in typed arrays that can be transferred to the webview and the worker without copying.
- Parts can be used several times with different positions. `ref` values must be unique for each occurrence, and all reported coordinates are world coordinates.
- Drawings may have very large coordinates (map data in DXF). 32-bit floats lose precision there, so store an origin offset as normal numbers.
- Models without faces (DXF) and without edges (raw meshes before package 10) must be valid.
- Surface and curve descriptions follow `SurfaceData` and `CurveData` of `occt-wasm`, plus `inferred` and `error` for results from meshes.

## Handoff notes

The reasons for the choices are in `docs/decisions.md`; the rules are in the comments of
`src/core/model.ts`, `src/shared/notesFile.ts` and `src/shared/messages.ts`.

- **Every parser test ends with `assert.deepEqual(modelProblems(model), [])`** from
  `test/helpers/check-model.ts`. It checks the rules of `model.ts`, also
  that normals and the hole/pin flag `convex` agree with the triangles (except for a torus).
- **More files than planned:** `src/shared/notesFile.ts` has the types of the notes file.
  `test/notesFile.test.ts` fails, or does not compile, if they differ from the schema.
- `boxModel()` takes a list of placements, for tests with several bodies. For Y-up, use
  `{ ...boxModel(), up: '+Y' }`.
- The viewer still shows the placeholder, now with the typed `file` message.
- **Left open on purpose:** messages for the colour scheme (08) and for compare (17), and
  a `NotesChange` for matches and for the source file (13). Add them there, with an
  entry in `docs/decisions.md`.
