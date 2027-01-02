# Architecture

```
VS Code extension host ── worker process: parse file → ModelDoc
   │        │                        (same core code)
   │        └─ local socket ──────── MCP server (stdio process) ── Claude Code / other clients
   │                                    │
webview (three.js) ◄─ geometry          └─ reads model and notes itself, also with VS Code closed
                         bracket.step.notes.json  ◄─ written by both sides
```

- **One geometry model.** Each parser produces a `ModelDoc` (parts tree, triangles, faces, edges, corners, units, up axis), so viewer and agent talk about the same geometry.
- **Parsing runs in Node, not in the webview**, so agent queries work without an open viewer.
- **Coordinates stay in the file's own system.** Units and up axis are recorded, never silently converted. The one exception is STEP, which the kernel always delivers in mm. SolidCraft, for example, writes GLB in metres with Y up, while its design space is mm with Z up.

```
src/core/       model.ts, loadModel.ts (file → ModelDoc and hash), parsers/{step,stl,obj,dxf,gltf}.ts,
                creases.ts (outlines of a mesh, only for drawing; `ModelBuilder` calls it),
                segment.ts, vicinity.ts, notes.ts, reanchor.ts, measure.ts
src/shared/     messages.ts (host ↔ webview, host ↔ MCP), notesFile.ts (format of the notes)
src/extension/  extension.ts, editorProvider.ts (tabs), modelHost.ts (one open file: load, reload, tell
                the webviews; without VS Code), bridge.ts, launcher.ts
src/worker/     parse.ts (runs in a process of its own), client.ts (starts it)
src/mcp/        server.ts
webview/        main.ts (page of an editor tab), notices.ts (progress, problems, remarks),
                viewer.ts (ties all of the picture together), orbitCamera.ts, modelScene.ts, guides.ts (grid, axes),
                lighting.ts,
                commands.ts (toolbar and keys), navigation.ts, viewCube.ts, dev/ (page without VS Code);
                later picking, palettes, annotations, compare, section, tree
schemas/        notes.schema.json
test/           unit, webview and MCP tests, fixtures
```

The formats are fixed in `src/core/model.ts`, `src/shared/notesFile.ts` with `schemas/notes.schema.json`, and `src/shared/messages.ts`. Their comments hold the rules. Parser tests run their result through `test/helpers/check-model.ts`.

**Libraries:** `three` 0.188, `three-mesh-bvh` 0.10, `occt-wasm` 5.28.0 (pinned exactly), `@gltf-transform/core` (package 22), `dxf-parser` 1.1, `@modelcontextprotocol/sdk`. Tooling follows PDF Live: esbuild, TypeScript, `node --test`, `playwright-core`, `vsce`, `ovsx`, `engines.vscode ^1.100.0`.

## Annotation format

```jsonc
{
  "schema": "vicinity-3d/notes@1",
  "about": "Points are approximate. Use the instruction to decide which nearby candidate is meant; ask if unclear.",
  "model": { "file": "bracket.step", "units": "mm", "up": "+Z" },
  "source": { "file": "bracket.sc" },
  "annotations": [{
    "id": "a1", "status": "open", "instruction": "add chamfer",
    "pointers": [{
      "point": [42.1, 18.7, 10.0], "normal": [0, 0, 1],
      "radius": 1.8,                       // from zoom level: closer zoom = more precise
      "where": "top, right, rear",         // position within the bounding box
      "candidates": [                      // nearest first
        { "ref": "f12", "kind": "face", "distance": 0, "surface": "plane", "normal": [0, 0, 1],
          "area": 960, "center": [30.7, 0, 10] },
        { "ref": "e31", "kind": "edge", "distance": 0.6, "curve": "line", "length": 40,
          "midpoint": [42.7, 0, 10], "between": ["plane", "plane"], "convex": true },
        { "ref": "e30", "kind": "edge", "distance": 1.3, "curve": "line", "length": 24,
          "midpoint": [30.7, 20, 10], "between": ["plane", "plane"], "convex": true },
        { "ref": "c20", "kind": "corner", "distance": 1.43, "point": [42.7, 20, 10] }
      ],
      // the version of the model that the point and the refs belong to
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    }],
    // camera, to restore what the user saw
    "view": { "position": [90, -70, 60], "target": [20, 0, 5], "up": [0, 0, 1],
              "projection": "perspective", "height": 80 },
    "thread": [{ "from": "agent", "text": "1 mm or 2 mm?" }]
  }]
}
```

- The nearest edges and corners are always included, even outside the radius.
- One annotation can have several points (Shift+click). The user can pin a candidate to be exact.
- `ref` values are valid only for one file version. Each pointer carries the hash of its version, because the annotations in one file can be older or newer than each other. Coordinates are the lasting reference.
- After a reload, the place in the new version is stored next to the original pointer, as `match`. The original never changes.
- The agent marks an annotation *done*; only the user *accepts* or *reopens* it. Replies are not pushed; the agent reads them at its next call.

## Known facts (checked in December 2026; no need to research them again)

- **Runtime:** VS Code 1.119 has Node 22.22, Chrome 142. SIMD, tail calls and WebAssembly exceptions, which `occt-wasm` needs, are present. The main development machine is an Intel Mac with integrated graphics, so keep rendering light.
- **`occt-wasm` calls:** `importXCAFFromSTEP` (tree, names, colours), `meshShape` (triangles with `faceGroupsIndexed`), `wireframe(shape, {source: "triangulation"})` (edge lines with `edgeGroupsIndexed`), `surfaceData`, `curveData`, `ancestorsIndexed` (edge → faces). Use the *indexed* groups; hashes can collide. Release shapes after use. Two traps, both covered by `test/step-kernel.test.ts`: face groups count triangle *indices* (three per triangle), not triangles; and the normal from `surfaceData` ignores the face orientation, so use `surfaceNormal` for the outward direction. The wasm file is 21.5 MB, about 4.5 MB compressed.
- **How agents select edges:** SolidCraft lists edges with midpoints in `body_topology` and accepts a midpoint for fillet and chamfer, in mm. MitCad filters by curve type, radius and adjoining surfaces. Hence the edge data in the format above.
- **Claude Code:** its documentation says servers from VS Code's own MCP configuration must be added separately, so we register with `claude mcp add --scope user <name> -- <command>`. It shows images from tool results.
- **MCP without Node:** VS Code's own binary runs scripts as Node with `ELECTRON_RUN_AS_NODE=1` (tested on macOS).
- **Marketplace:** Azure DevOps global tokens were retired on 1 December 2026. Publishing needs Microsoft Entra sign-in (`vsce publish --azure-credential`). Open VSX still uses a token.

## Who the parts serve

- **Source files:** agents edit `.scad` (OpenSCAD), `.sc` (SolidCraft) or `.mitcad` (MitCad) and export STL or STEP. The viewer only shows the export. The notes file names the source, so the agent edits that and not the export.
- **Vicinity:** a click is a pointer with a radius, not a selection. For "add chamfer" near an edge, the agent must be able to conclude that the edge is meant and not the face. Give it ranked candidates with geometry; do not decide for it.
