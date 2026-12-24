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
- Textures are not planned. Say so in `warnings` if a file has some.
- `.obj` is also the name of compiled object files on Windows; give a clear message for those.

## Handoff notes

_None yet._
