# Development plan

The work is split into packages that one agent session can finish. To start one, open a new session in this folder and say:

> Do the next work package in docs/plan.

The rules are in [CLAUDE.md](../../CLAUDE.md). The status is at the top of each package file:

```sh
grep -HE '^(Status|Needs):' docs/plan/[0-9]*.md
```

Sizes are relative (S, M, L). An L package has a split point where its first part can be merged alone.

## A. Foundation

| Package | Needs | Size | Goal |
|---|---|---|---|
| [01: Repository and handoff files](01-repository.md) | – | S | A public repository with build, tests, CI and everything a fresh agent needs to continue. |
| [02: STEP kernel test and fixtures](02-step-kernel.md) | 01 | M | Find out whether `occt-wasm` is good enough before anything depends on it, and create the test models that all later packages use. |
| [03: Interfaces](03-interfaces.md) | 02 | S | Fix the types that let all later packages be built independently of each other. |

## B. Viewer

| Package | Needs | Size | Goal |
|---|---|---|---|
| [04: STL parser and reading process](04-mesh-parsers.md) | 03 | M | Read STL files into `ModelDoc`, in a process of their own. |
| [05: STEP parser](05-step-parser.md) | 02, 03 | M | Read STEP files with exact surfaces, edges, part names and colours. |
| [06: Webview renderer](06-renderer.md) | 03 | M | Draw a `ModelDoc` and move around it. Developed in a plain browser page, without VS Code. |
| [07: Editor and automatic reload](07-editor-reload.md) | 04, 06 | M | The first usable viewer: open a file in VS Code and see it update when it changes. |
| [23: OBJ files](23-obj.md) | 04 | S | Read OBJ files and their colours into `ModelDoc`. |

## C. Appearance and DXF

| Package | Needs | Size | Goal |
|---|---|---|---|
| [08: High contrast and colour schemes](08-appearance.md) | 07 | M | Make shapes easy to read, in colours the user chooses. |
| [09: DXF drawings](09-dxf.md) | 03, 07 | M | Show 2D drawings in the same viewer. |
| [24: Outlines of meshes](24-mesh-outlines.md) | 07 | S | Draw lines between the faces of a mesh. Not needed if package 10 is done first. |

## D. Annotations

| Package | Needs | Size | Goal |
|---|---|---|---|
| [10: Face recognition in meshes](10-mesh-faces.md) | 04 | L | Find faces and edges in plain triangles, so that a click in an OpenSCAD model gives a face or an edge instead of one triangle. |
| [11: Vicinity search and notes file](11-vicinity-notes.md) | 05 | M | The core of the project: turn a point into ranked candidates, and store annotations safely. |
| [12: Picking and annotation panel](12-annotations.md) | 07, 11 | L | Click, write an instruction, and see it in the notes file. |
| [13: Matching after reload and source link](13-reanchor.md) | 12 | M | Annotations stay useful after the agent has changed the model. |

## E. Agent interface

| Package | Needs | Size | Goal |
|---|---|---|---|
| [14: MCP server](14-mcp-server.md) | 11 | M | Agents read and answer annotations and ask about geometry, also without VS Code running. |
| [15: Connect Agent and version 0.1.0](15-connect-agent.md) | 10, 13, 14 | M | The first useful release: annotate, the agent edits, the viewer reloads, the user accepts. |
| [16: Two-way view](16-two-way-view.md) | 15 | M | The agent can look at the model and point back: "do you mean this one?" |

## F. Inspection

| Package | Needs | Size | Goal |
|---|---|---|---|
| [17: Before/after compare](17-compare.md) | 07 | M | See what the agent changed. |
| [18: Measuring](18-measure.md) | 12, 14 | M | Measure in the viewer, with the same functions the agent uses. |
| [19: Section plane](19-section.md) | 08, 12 | M | Look inside a model and annotate what is there. |
| [20: Model tree](20-model-tree.md) | 07, 09 | S | Find, hide and isolate parts, bodies and layers. |

## G. Release

| Package | Needs | Size | Goal |
|---|---|---|---|
| [21: Documentation and publishing](21-release.md) | 15 | M | Publish on the VS Code Marketplace and Open VSX. |

## H. After the first release

| Package | Needs | Size | Goal |
|---|---|---|---|
| [22: glTF](22-gltf.md) | 21 | M | Open `.glb` and `.gltf` files, with a library that checks them. |

## Order

- **Simple:** by number, one after the other.
- **Shortest way to the agent loop:** 01–07, then 10–15. Packages 08, 09 and 16–20 can follow in any order that respects *Needs*.
- **In parallel,** each session in its own git worktree: 04 + 05 + 06, then 08 + 09 + 10 + 11, then 12 + 14 + 17.

## Decided scope

- Annotations are stored next to the model as `<model file>.notes.json`. Agents use that file or the MCP server.
- Source files (`.scad`, `.sc`, `.mitcad`) are only linked. The user or the agent runs the export.
- Outlines of meshes wait for real exports. A version with known errors is on the branch `mesh-outlines`.
- glTF comes after the first release. An unfinished reader is on the branch `gltf-reader`.
- Not planned for now: opening source files directly, a "Send to Claude Code" button, Copilot tools, glTF textures and animation, vscode.dev.

## Needed from the user

- **After each package:** review and merge the pull request.
- **Before 10 or 24, if possible:** one or two real exports each from OpenSCAD, SolidCraft and MitCad.
- **For 15:** one complete run with a real model.
- **Before 21:** Microsoft Entra identity for the VS Code Marketplace and a token for Open VSX.
