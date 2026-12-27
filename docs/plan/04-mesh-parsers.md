# 04: STL and glTF parsers

Status: done
Needs: 03
Size: M

## Goal

Read STL and glTF files into `ModelDoc`, in a process of their own. OBJ was planned here and is now
[package 23](23-obj.md).

## Read first

- `src/core/model.ts`
- `src/shared/formats.ts`
- `test/fixtures/bracket.json`
- `test/helpers/check-model.ts`

## Deliverables

- `src/core/parsers/stl.ts` (binary and ASCII), `gltf.ts` (glTF and GLB, base colours, node transforms)
- `src/core/parsers/index.ts`: chooses the parser from the format
- `src/worker/parse.ts` and a small client that runs one file per call and can cancel

## Acceptance check

- [x] Triangle counts, bounding boxes and colours match the fixtures.
- [x] Empty, cut-off and wrong files each give an error that names the problem. None of them crashes the extension.

## Watch out

- A binary STL can start with the word `solid`. Decide by file size, not by the first word.
- STL has no units: report `unknown`, do not guess.
- glTF is in metres with Y up by definition. Keep the coordinates and record that.
- Colours in glTF are linear, `ModelDoc` uses sRGB. Convert them.
- A placement only turns and moves. Scaling and mirroring in glTF nodes go into the shape; mirroring also reverses the corner order of the triangles.
- These meshes have no faces yet, so one body has one colour. Make one body for each material.
- List `.bin` files in `companions`; package 07 watches them.
- Textures are not planned. Say so in `warnings` if a file has some.

## Handoff notes

- **To read a file:** `new ModelLoader('…/dist/worker.mjs').load(path, { signal, onProgress, memoryLimit })`
  in the extension and in the MCP server. `loadModel(path)` directly gives the same, the
  `ModelDoc` and its hash, but nobody can stop it. It is for tests and scripts.
- **A file that needs too much memory** fails with a `MemoryError`. A higher `memoryLimit` can
  help, up to `LARGEST_MEMORY_LIMIT`. Any other crash of the process is a normal `ModelError`.
  Parsers therefore need no checks for the size of their lists.
- **To add a parser:** write a function of the type `Parser`, add it to
  `src/core/parsers/index.ts`, and throw a `ModelError` with a message for the user.
  `test/helpers/parse.ts` runs it and checks the rules of `ModelDoc`.
- `ModelBuilder` keeps those rules for plain triangles. It has no faces and edges yet;
  packages 05, 09 and 10 have to extend it or build their shapes themselves.
- **Unusual files that are not supported on purpose.** We know of no program that writes them, and
  each of them gives a message or only affects names:
  - several statements in one line of a text STL
  - text that mixes UTF-8 and Windows-1252
- **A few triangles can have vertices of their own,** where the normals of the file are
  wrong. See `withUsableNormals` in `modelBuilder.ts`.
- Speed on a busy machine: 2 million triangles of a binary STL in 2 s, 500,000 triangles of
  a text STL in 5 s.
- The bundled worker also ran in VS Code's own runtime (Node 24.22, Electron 43.8).
