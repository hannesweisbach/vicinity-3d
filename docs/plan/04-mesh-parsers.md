# 04: STL, OBJ and glTF parsers

Status: todo
Needs: 03
Size: M

## Goal

Read the three mesh formats into `ModelDoc`, in a worker thread.

## Read first

- `src/core/model.ts`
- `src/shared/formats.ts`
- `test/fixtures/bracket.json`
- `test/helpers/check-model.ts`

## Deliverables

- `src/core/parsers/stl.ts` (binary and ASCII), `obj.ts`, `gltf.ts` (glTF and GLB, base colours, node transforms)
- `src/core/parsers/index.ts`: chooses the parser from the format
- `src/worker/parse.ts` and a small client that runs one file per call and can cancel

## Acceptance check

- [ ] Triangle counts, bounding boxes and colours match the fixtures.
- [ ] Empty, cut-off and wrong files each give an error that names the problem. None of them crashes or hangs the worker.

## Watch out

- A binary STL can start with the word `solid`. Decide by file size, not by the first word.
- STL and OBJ have no units: report `unknown`, do not guess.
- glTF is in metres with Y up by definition. Keep the coordinates and record that.
- Colours in glTF are linear, `ModelDoc` uses sRGB. Convert them.
- A placement only turns and moves. Scaling and mirroring in glTF nodes go into the shape; mirroring also reverses the corner order of the triangles.
- These meshes have no faces yet, so one body has one colour. Make one body for each material.
- List `.mtl` and `.bin` files in `companions`; package 07 watches them.
- Textures are not planned. Say so in `warnings` if a file has some.
- `.obj` is also the name of compiled object files on Windows; give a clear message for those.

## Handoff notes

_None yet._
