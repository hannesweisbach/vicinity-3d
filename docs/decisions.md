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

## 2026-12-24: STL parser and reading process (package 04)

- **OBJ and glTF have packages of their own,** [23](plan/23-obj.md) and [22](plan/22-gltf.md). Their
  readers exist, but reviews kept finding files that they showed wrongly. STL and the viewer
  should not wait for that.
- **glTF comes after the first release.** This changes the list of formats in the plan. The CAD
  programs this extension is made for export STL or STEP. `ModelFormat` and `package.json` do
  not name glTF until then, so VS Code treats these files as if the extension were not installed.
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

## 2026-12-25: Renderer (package 06)

- **An own camera instead of `OrbitControls`** of three.js. It switches between perspective and
  parallel projection, has exact top and bottom views, zooms towards the surface under the pointer
  and not through it, and can be tested without a browser.
- **The point around which the model turns is chosen anew at the start of each turn.** It is the
  middle of the picture, as deep as the middle of the model. Close to the model, that would bring the
  camera inside, and in parallel projection a detail would leave the picture after a few degrees. Then
  it is the visible surface. If a hole is there, it is the box around the model, and if the user looks
  past the model, its middle. Always using the surface would bring the camera into a cube after four
  steps of the wheel and half a turn.
- **A change of the projection** shows the whole model again if all of it was visible. Otherwise the
  surface in the middle keeps its size. Known limit: if a hole is there, the box around the model
  counts, and the size can jump.
- **A drag moves the grabbed spot with the pointer,** also in long parts, where the middle of the model
  is far behind the surface.
- **What is too close to the camera to be drawn** depends on the real distance to the model, the grid
  and the axes. A small fixed distance leaves too few digits for the depth: copper of 0.035 on a
  board of 100 was partly hidden by the board. So it is at least 1/10,000 of the model size, and less
  only close to the zoom limit. If a turn brings the camera even closer to a surface, that is cut away.
- **Front, right and top depend on the up axis.** With Z up, the front looks along +Y, as
  in CAD. With Y up, the front faces +Z, as glTF defines.
- **A named view also shows the whole model.** Tools and the MCP interface can rely on it.
- **Two soft gradients instead of a lamp.** With one lamp near the camera, the slope of a
  gusset and the base next to it had the same shade (difference 0.7 of 100; 1 is hardly
  visible). Now brightness changes from top to bottom and tint from left to right, relative
  to the camera. A test compares the faces of the bracket in six views; the smallest
  difference is 5.
- **Edges are on by default and can be switched off** (key E), as in other CAD programs. They
  are dark on surfaces and bright in a wireframe.
- **Meshes have no edges yet.** The file does not contain them, and finding them is package 10. A
  first version drew outlines where triangles meet at an angle. They have become package 24, because
  a file does not tell whether a very thin triangle is real or a rounding error. Real exports have to
  show which cases matter. The shades tell the faces apart without them.
- **The zoom stops in front of the surface** it goes to, at 1/5000 of the model size. This applies
  to the wheel, the keys and two fingers.
- **In a wireframe, only what is drawn stops the zoom.** Lines up to 10 pixels from the pointer come
  first, also those at the back. Between them the triangles of a mesh count, and where nothing is
  drawn, the zoom goes to the depth in the middle of the picture. Known limit: a mesh has no edges yet,
  so its lines are only found inside its outline. Beside it, not even one pixel away counts.
- **Wireframe means the edges of the model.** Parts whose edges are not known show their triangles
  instead, faint, because there can be very many.
- **Axes start at zero,** or at the corner of the model if zero is more than two model sizes
  away. The status line then says where they start. Inside the model they are faint.
- **Numbers always have a decimal point,** also on a computer with other settings. They
  match the source files, and "0,1, 0, 0" could not be read.
- **Keys work without clicking into the viewer first,** except while the user types.
- **The view cube is made of HTML buttons,** so tooltips and clicks need no extra code. The
  Tab key skips it, because the toolbar has the same views.
- **Browser tests run in installed browsers,** not in one that is downloaded. They need
  version 128 or newer, like the bundle.

## 2026-12-25: Editor and automatic reload (package 07)

- **No file watcher.** The plan was to watch the folder. In a test, a watcher reported nothing
  after its folder was deleted and created again, which is what many build scripts do.
  Watchers also miss changes on network drives, in WSL and in containers, and in the target
  of a link. Instead, the host compares dates and size of the model and its companions four
  times a second, but only while a tab shows the model.
- **A locked file is loaded as soon as it can be read.** The end of a lock changes neither dates nor
  size. So the host tries to read the first byte each time it looks. Loading the file again and again
  would make the banner flicker. After errors of the storage itself, nothing is repeated: the user
  presses *Try again*.
- **A change stops the current loading at once.** It may have read half of the old and half
  of the new file. Some formats, such as OBJ, do not show that they are cut off.
- **A model says whether its file may be cut off:** the new field `mayBeCutOff` in `ModelDoc`.
  A text STL without the last `endsolid` can be half written, or its program never writes that
  line. The first version is shown with a warning, as decided for package 04. If a complete
  version is already visible, it stays, and a banner offers *Show anyway*. After that click, later
  versions without a proper end appear at once. Known limit: a file with several solids that ends
  exactly between two of them looks complete.
- **Files above 300 MB are only loaded after a click.** A click on *Load anyway* or *Reload*
  also counts for later versions of the file, until the tab is closed.
- **The user can stop a file that takes unusually long.** After 10 s and half a second for each MB,
  the viewer says so and offers a button. Loading continues until then, and the message goes away
  when the model is ready. Nothing asks for a confirmation, because files are loaded again with every
  change. *Stop* cancels whatever is being loaded, also a reload that has just started. For this,
  `messages.ts` has a new message `stop`, and `progress` has an `action`.
- **The user can allow more memory.** If a model needs more than the setting `vicinity3d.memoryLimit`
  (2 GB), the message has the button *Allow 4 GB*. It counts for this file until the tab is closed.
  There is no higher choice, because VS Code cannot use more than 4 GB for the JavaScript data of
  a process. A workspace cannot change the setting, because it is about the computer. If its value
  is not a number, such as `"4 GB"`, 2 GB count. Nothing says so at once, but if a model needs more,
  the message names the 2 GB and offers 4 GB.
- **The page of a hidden tab is not kept** (`retainContextWhenHidden` is off). Each page needs
  memory on the graphics card, and browsers allow only a few at once. Camera and switches are
  saved, and the host still has the model.
- **The message `file` was removed** from `messages.ts`. The page already contains the name,
  and nothing else used it.
- **The message `problem` has an `action`,** the label of its button. Without it, there is no
  button, for example for a version from Git, which is not a file on disk. As soon as the file is
  loaded again, `progress` removes the problem. Its button would only start the loading anew.
- **Remarks of the parsers are shown** at the bottom of the viewer, closed at first.
- **The same model can be open in several tabs.** They share the host, but each has its own
  camera.
