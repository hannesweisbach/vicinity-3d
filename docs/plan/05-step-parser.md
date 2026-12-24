# 05: STEP parser

Status: todo
Needs: 02, 03
Size: M

## Goal

Read STEP files with exact surfaces, edges, part names and colours.

## Read first

- `src/core/model.ts`
- Worker test and handoff notes of package 02
- `docs/architecture.md`, *Known facts*

## Deliverables

- `src/core/parsers/step.ts`: part tree, names, colours, triangles per face, lines per edge
- Surface and curve data for every face and edge, area, length, midpoint, adjoining faces, convex or concave
- Triangle size chosen from the model size, with a limit for very large models

## Acceptance check

- [ ] Hole radii, chamfer planes, volume and bounding box of the bracket match `bracket.json` to 1e-6.
- [ ] `assembly.step` gives two names, two colours and three positions.
- [ ] Loading 20 files in one worker does not keep growing its memory.

## Watch out

- Use the *indexed* groups of `occt-wasm`; hashes can collide.
- Release every shape, also when an error occurs.
- STEP files carry their own unit. Check what the kernel does with a file in inches and record it.
- If package 02 chose the fallback, faces come from `brep_faces`; edges and surfaces come from package 10.

## Handoff notes

_None yet._
