# Decisions

Newest last. One short entry per choice that is not obvious from the code:
what, why, and which packages it affects.

## 2026-12-24: Foundation (package 01)

- **Tests are TypeScript, run directly by Node 24.** No separate test build. This
  is why the code avoids syntax that needs a transpiler.
- **The extension bundle is `dist/extension.cjs`.** The package is `"type":
  "module"`, and a `.cjs` file loads in all supported VS Code versions.
- **Two view types, one provider.** A custom editor has a single priority, and
  `.gltf` should keep opening as text by default.
- **`npm audit` reports two moderate findings** in `minimatch`, used by
  `@vscode/vsce`. It is a packaging tool and not shipped. The suggested fix is a
  downgrade, so it stays until `vsce` updates.
- **Session rule 1 also looks at branches and pull requests.** Status on `main`
  alone does not show work that is not merged yet.
- **Pull requests are merged without squashing.** The user wants refactoring and
  feature work visible as separate commits, and usually as separate pull requests.
  The rules are in `CLAUDE.md`.

## 2026-12-24: STEP kernel (package 02)

- **`occt-wasm` 5.28.0 is the STEP kernel.** The fallback `occt-import-js` is not
  needed. In a bundled worker thread, under Node 24 and under the runtime of VS Code
  1.119 (Node 22.22, Electron 39.8), it reads the test bracket exactly: volume, hole
  radii, chamfer, names, colours and part positions.
- **Cost:** the VSIX grows from 6 KB to 6.9 MB. Loading the kernel takes about 0.2 to
  0.5 s and 80 MB of memory. After a small model the process uses about 330 MB, after
  a 27 MB file with 300 parts and 6,600 faces about 1.1 GB.
- **Speed:** measured only on a heavily loaded machine, so the absolute times say
  little: 1 s for the bracket, about a minute for the 27 MB file. Time grows in
  proportion to the file size. Reading the part tree (`importXCAFFromSTEP`) and
  reading the shape (`importStep`) take equally long, so package 05 should read once
  and take the shapes from the tree. Repeat with `scripts/kernel-check.mjs`.
- **STEP models are always in mm.** The kernel converts while reading; a file in
  inches arrives in mm. This is the one exception to "coordinates stay in the file's
  own system".
- **The kernel's own output is switched off** in `src/core/occt.ts`. It prints
  statistics to standard output, which would break the MCP protocol.
- **The worker is an ES module** (`.mjs`), because the kernel needs `import.meta.url`.

## 2026-12-24: Interfaces (package 03)

- **Shapes and bodies are separate.** A part that is used 300 times is stored once and
  placed 300 times. A placement only turns and moves, so lengths, radii and areas never
  need converting. Parsers apply scaling and mirroring to the shape.
- **No separate origin for large coordinates.** The placement has 64-bit numbers and the
  points of a shape have 32 bits, so the offset goes into the placement. The model check
  rejects a shape that is too far from zero.
- **`ref` is a letter and a number,** counted through all bodies: `f12`, `e31`, `c5`,
  `b0`. It is short for agents and unique for every use of a part.
- **The hash moved from `model` to each pointer** in the notes file. Annotations in one
  file can belong to different versions of the model, and a single hash would declare old
  `ref` values valid. Affects 11, 13 and 14.
- **The place in a later version (`match`) is already part of the format,** so that
  package 13 does not change it.
- **Holes and pins use the same word as edges:** `convex` is false for a hole. The
  `center` of a hole is the middle of its axis.
- **The schema is registered for `*.step.notes.json` and so on,** not for
  `*.notes.json`. The plain ending could belong to other tools, and VS Code would show
  errors in their files.
- **The schema accepts unknown fields,** so that an older version can keep the data of a
  newer one. It uses draft 7, which VS Code supports completely.
- **`ajv` is a development dependency** and checks the schema in tests. Package 11
  decides how the extension checks files at run time.

## 2026-12-24 to 27: OBJ files (package 23)

- **OBJ parts come from objects (`o`),** and from groups (`g`) only if a file has no
  objects. Groups inside an object are often regions of one solid. Split into bodies,
  the edges between them could not be found in package 10. Each `o` starts a new part, also with a
  name that was there before, so that two bolts can be annotated separately. Groups with the same
  name are one part, because files return to them.
- **An OBJ file that ends inside the line of a face only causes a warning.** The last face may be
  wrong, but complete files without a final line end look the same. A text STL is refused,
  because it needs an `endfacet`.
- **OBJ faces without normals are flat if others in the same part have some.** There is a warning,
  as for damaged normals. We know of no program that mixes them.
- **OBJ faces that cross themselves are covered roughly,** with a warning. The exact shape
  would need corners that are not in the file.
- **In OBJ, a comment needs a space before its `#`.** Older Windows programs write `1.#QNAN0` for
  numbers that are not valid, and that must not be read as 1. In names, the `#` needs a space
  behind it as well, because names such as "Material #25" are common. All names keep their
  spaces, also double ones, because file names can contain them.
- **In OBJ, a backslash directly behind a character that is not ASCII does not continue the line.**
  In Shift-JIS, GBK and Big5 it can be a half of a character, for example of “表”, and the next line
  would be lost. After a space it continues any line, because long lists of `.mtl` files need that.
- **If two `.mtl` files define the same name, the first one counts,** as the format says. There is
  a warning if they differ.
- **`Tr` in `.mtl` files only counts without a `d`,** because programs do not agree on its
  meaning. Usually it is the opposite of `d`, but some programs write `Tr 1` for opaque
  parts. A `Tr` of 1 is therefore read as opaque, and all other values as usual.
- **`earcut` is a new library,** for OBJ faces that are not convex.
- **Where an OBJ face is folded is not in the file,** because the format only allows flat faces. A
  face is therefore divided as it looks along its own normal, which leaves no holes. If one with
  more than four corners is bent by more than a tenth of its size, there is a warning that it is
  only shown approximately.

## 2026-12-24: glTF (package 22)

- **In glTF files, only damage in the shown scene matters.** Other scenes, lines, points and
  animations are not drawn, so their data is not read.
- **`@gltf-transform/core` only decodes the data of the geometry,** after our own checks.
  Without an error, it cuts missing data short, ignores wrong references, and reads the same
  vertex again and again if a file gives 0 as the distance between them. Positions are
  calculated from the file itself, because the library changes matrices that slant or
  flatten a part.
- **Draco and meshopt compression are not supported.** The message says so and asks for an
  export without compression. It would need extra decoders; add them if users ask. What
  counts is whether a part has data, not whether the file names the compression: some files
  contain an uncompressed copy, and others do not say that they need a decoder. By the
  standard, a part without data has all its corners at zero. It is refused, because nobody
  could see it.
- **glTF models have a maximum size:** 20 million triangles, 60 million corners and 200,000
  parts, with every copy counted. A small file can describe any number of copies, and without a
  limit it would block the worker for minutes. In other formats, the size
  of the file limits the model. A model just below the limit takes about 13 s and 1 GB. A part that only lists
  the corners that are not at zero may have at most one million.

## 2026-12-24: STL parser and reading process (package 04)

- **OBJ and glTF have packages of their own,** [23](plan/23-obj.md) and [22](plan/22-gltf.md). Their
  readers exist, but reviews kept finding files that they showed wrongly. STL and the viewer
  should not wait for that.
- **glTF comes after the first release.** This changes the list of formats in the plan. The CAD
  programs this extension is made for export STL or STEP. `ModelFormat` and `package.json` did
  not name glTF until package 22.
- **STL is shown with Z up,** as is usual in CAD. The format does not say which axis is up.
- **Text files with a wrong coordinate fail, wrong colours and normals do not.** Half of a
  coordinate gives a wrong model. Without colours and normals the geometry is complete, so
  they only cause a warning. A facet in a text STL needs exactly three corners, otherwise the
  file fails too. So does a file that ends inside a facet, because the last number may have lost
  some of its digits. If only the last `endsolid` is missing, the model is shown with a warning.
- **Triangles that contradict their normals are shaded flat,** and only those. The order of
  the corners decides what is outside. Rounding turns very thin triangles around, so there
  is no warning if they are too small to be seen. If most of the surface contradicts, the
  part has no normals.
- **Text that is not UTF-8 is read as Windows-1252,** always the whole file. If a file mixes both,
  its names are garbled. Line ends may be mixed. They are counted as
  in VS Code, so that the line numbers in messages are the same there.
- **Text STL is read line by line,** and only the start of a line counts. So comments can stand
  anywhere, also before the first `solid`. The format allows several statements in one line too,
  but we know of no program that writes that. Such a file is refused, because its facets do not
  have three corners.
- **A model may only name other files by relative paths.** An absolute path to a server
  would make Windows send the user's login there.
- **Models are read in a process of their own,** not in a thread as planned. When a list in V8
  gets too long, V8 ends the whole process, also from a thread and whatever memory limit the
  thread has. With an OBJ file of 200 MB, that would have ended all extensions of VS Code. Now only
  the process that reads the file ends, and the user gets a message. Starting it takes 0.1 to
  0.3 s, and handing over a model of 250 MB about 1 s more than from a thread. The process ends
  after 30 s without work. Otherwise it would keep up to 1 GB after a large model.
- **The process may use 2 GB of memory for its JavaScript data.** That was enough for an OBJ file
  with 4.5 million triangles. Callers can allow up to 4 GB. More has no effect in VS Code. Binary
  data is not included; for that, the size of the file is the limit.
- **`transferables` is gone** from `model.ts`, because buffers cannot be handed over to another
  process. `src/worker/packing.ts` copies them.
- **`companions` also lists missing files** (a change to `model.ts`), because an exporter
  may write them after the model.
