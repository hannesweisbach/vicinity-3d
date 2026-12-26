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

## 2026-12-24: STL, OBJ and glTF parsers (package 04)

- **OBJ parts come from objects (`o`),** and from groups (`g`) only if a file has no
  objects. Groups inside an object are often regions of one solid. Split into bodies,
  the edges between them could not be found in package 10.
- **STL and OBJ are shown with Z up.** Neither format says which axis is up. Z is usual
  in CAD; OBJ files from animation programs will lie on their back.
- **Text files with a wrong number fail, wrong colours do not.** Half of a coordinate
  gives a wrong model, but a damaged `.mtl` file is no reason to hide the geometry.
- **Normals that contradict their triangles are ignored** with a warning, and the part is
  shaded flat. The order of the corners decides what is outside.
- **`@gltf-transform/core` gets only the geometry,** after our own checks. Without an
  error, it cuts missing data short, drops connections between nodes that do not form a
  tree, and ignores the slant in a matrix.
- **Draco and meshopt compression are not supported.** The message says so and asks for an
  export without compression. It would need extra decoders; add them if users ask.
- **`earcut` is a new library,** for OBJ faces that are not convex.
- **A model may only name other files by relative paths.** An absolute path to a server
  would make Windows send the user's login there.
- **`companions` also lists missing files** (a change to `model.ts`), because an exporter
  may write them after the model.

## 2026-12-25: Renderer (package 06)

- **An own camera instead of `OrbitControls`** of three.js. It switches between
  perspective and parallel projection without a jump, has exact top and bottom views, zooms
  towards the surface under the pointer and not through it, and can be tested without a
  browser.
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
- **Outlines of a mesh are only a drawing.** `creasesOf` finds the lines where triangles meet
  at more than 31 degrees. They have no `ref`, because package 10 does the real recognition.
  Its edges replace them without a change in the viewer. The limit hides the strips of small
  round holes from OpenSCAD, and also slopes of 30 degrees or less; the light still shows
  those.
- **Wireframe means the edges of the model.** Parts whose edges are not known also show their
  triangles, faint, so that the outlines stand out.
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
  of a link. Instead, the host compares date and size of the model and its companions four
  times a second, but only while a tab shows the model.
- **A change stops the current loading at once.** It may have read half of the old and half
  of the new file. Some formats, such as OBJ, do not show that they are cut off.
- **Files above 300 MB are only loaded after a click.** A click on *Load anyway* or *Reload*
  also counts for later versions of the file, until the tab is closed.
- **The page of a hidden tab is not kept** (`retainContextWhenHidden` is off). Each page needs
  memory on the graphics card, and browsers allow only a few at once. Camera and switches are
  saved, and the host still has the model.
- **The message `file` was removed** from `messages.ts`. The page already contains the name,
  and nothing else used it.
- **The message `problem` has an `action`,** the label of its button. Without it, there is no
  button, for example for a version from Git, which is not a file on disk.
- **Remarks of the parsers are shown** at the bottom of the viewer, closed at first.
- **The same model can be open in several tabs.** They share the host, but each has its own
  camera.

## 2026-12-25: glTF after the first release

- **The extension does not open `.glb` and `.gltf` files yet.** This changes the list of formats
  in the plan. The reader from package 04 works: 229 official sample files gave the same number
  of triangles and the same size as a separate reader. But each review found more damaged files
  that it showed wrongly, and the CAD programs this extension is made for export STL or STEP.
- **The reader and its tests stay,** so that they keep working. `MODEL_EXTENSIONS` lists what is
  offered. `formatOf` and `loadModel` still know glTF.
- **When it returns, a library should check the files.** `@gltf-transform/core` only decodes, so
  package 04 contains many checks of its own. The validator of Khronos does most of them. See
  [package 22](plan/22-gltf.md).
