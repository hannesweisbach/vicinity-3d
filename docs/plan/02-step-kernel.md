# 02: STEP kernel test and fixtures

Status: todo
Needs: 01
Size: M

## Goal

Find out whether `occt-wasm` is good enough before anything depends on it, and create the test models that all later packages use.

## Read first

- `esbuild.mjs`
- `.vscodeignore`

## Deliverables

- `scripts/make-fixtures.mjs`, which builds with `occt-wasm` and writes to `test/fixtures/`:
  - `bracket.step`: base plate, upright plate, at least three gussets, through holes, one chamfered edge, one fillet
  - `bracket-changed.step`: the same with one hole diameter changed
  - `bracket-no-hole.step`: the same with one hole removed
  - `assembly.step`: two named, coloured parts, one of them used twice with different positions
  - `bracket-coarse.stl`, `bracket-fine.stl` (binary) and one ASCII STL
  - small OBJ, GLB (metres, Y up) and DXF files
- `test/fixtures/bracket.json` with the true dimensions: hole centres, radii, chamfer size, bounding box, volume. Tests compare against this file.
- A worker test that loads `bracket.step` and lists faces, edges and names. Run it with Node **and** with VS Code's own binary (`ELECTRON_RUN_AS_NODE=1`).
- Load time, memory use and VSIX size, written to `docs/decisions.md`

## Acceptance check

- [ ] The worker test passes under VS Code's runtime.
- [ ] `docs/decisions.md` states the choice: `occt-wasm`, or the fallback `occt-import-js` (faces only, no surface or edge data).

## Watch out

- Pin `occt-wasm` to exactly 5.28.0; it releases often.
- Keep the wasm file as a separate file in `dist/`, not embedded in the bundle. This is also what its LGPL licence expects. Ship its licence texts and `SOURCE.txt`.
- Commit the generated fixtures, so that other packages do not need the kernel. Keep them small.
- The GLB fixture must really be in metres with Y up. It protects against silent unit conversion.

## Handoff notes

_None yet._
