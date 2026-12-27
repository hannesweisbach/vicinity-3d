# 04: STL parser and reading process

Status: done
Needs: 03
Size: M

## Goal

Read STL files into `ModelDoc`, in a process of their own. OBJ and glTF were planned here and are now
packages [23](23-obj.md) and [22](22-gltf.md).

## Read first

- `src/core/model.ts`
- `src/shared/formats.ts`
- `test/fixtures/bracket.json`
- `test/helpers/check-model.ts`

## Deliverables

- `src/core/parsers/stl.ts` (binary and ASCII)
- `src/core/parsers/index.ts`: chooses the parser from the format
- `src/worker/parse.ts` and a small client that runs one file per call and can cancel

## Acceptance check

- [x] Triangle counts and bounding boxes match the fixtures.
- [x] Empty, cut-off and wrong files each give an error that names the problem. None of them crashes the extension.

## Watch out

- A binary STL can start with the word `solid`. Decide by file size, not by the first word.
- STL has no units: report `unknown`, do not guess.

## Handoff notes

- **To read a file:** `new ModelLoader('…/dist/worker.mjs').load(path, { signal, onProgress, memoryLimit })`
  in the extension and in the MCP server. `loadModel(path)` directly gives the same, the
  `ModelDoc` and its hash, but nobody can stop it. It is for tests and scripts.
- **The reading process ends with the program that started it,** also after an error that nobody
  caught. Only if a signal ends the program, or Node itself crashes (for example without memory),
  it first reads its file to the end, or until its memory is used up.
- **A file that needs too much memory** fails with a `MemoryError`. A higher `memoryLimit` can
  help, up to `LARGEST_MEMORY_LIMIT`. Any other crash of the process is a normal `ModelError`.
  Parsers therefore need no checks for the size of their lists.
- **To add a parser:** write a function of the type `Parser`, add it to
  `src/core/parsers/index.ts`, and throw a `ModelError` with a message for the user.
  `test/helpers/parse.ts` runs it and checks the rules of `ModelDoc`.
- **Files that belong to a model** are read with `readCompanion` and listed in `companions`. STL has
  none, so the tests use the made-up format `parseLink` in `test/helpers/parse.ts`.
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
