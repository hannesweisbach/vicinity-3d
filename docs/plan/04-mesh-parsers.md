# 04: STL, OBJ and glTF parsers

Status: done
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

- [x] Triangle counts, bounding boxes and colours match the fixtures.
- [x] Empty, cut-off and wrong files each give an error that names the problem. None of them crashes or hangs the worker.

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

- **To read a file:** `new ModelLoader('…/dist/worker.mjs').load(path, { signal, onProgress })`
  in the extension, or `loadModel(path)` directly, for example in the MCP server. Both give
  the `ModelDoc` and its hash.
- **To add a parser:** write a function of the type `Parser`, add it to
  `src/core/parsers/index.ts`, and throw a `ModelError` with a message for the user.
  `test/helpers/parse.ts` runs it and checks the rules of `ModelDoc`.
- `ModelBuilder` keeps those rules for plain triangles. It has no faces and edges yet;
  packages 05, 09 and 10 have to extend it or build their shapes themselves.
- **A cut-off OBJ file cannot always be recognised.** The format has no end mark, so a file
  that stops exactly between two lines looks complete. If it stops inside a face, the last
  number may have lost digits. Then there is a warning, also for complete files without a
  line end after the last face. The reload in package 07 will show the rest as soon as it
  is written.
- **One huge OBJ face can still be slow.** A face with 10,000 corners that crosses itself
  takes 6 s, and the time grows with the square of the number. No real file is known to have one.
- **A few triangles can have vertices of their own,** where the normals of the file are
  wrong. See `withUsableNormals` in `modelBuilder.ts`.
- In OBJ files, a vertex appears once for each normal it has. Package 10 joins corners by
  position anyway.
- Speed on a busy machine: 2 million triangles of a binary STL in 2 s, 500,000 triangles of
  a text STL in 5 s.
- The bundled worker also ran in VS Code's own runtime (Node 24.22, Electron 43.8).
