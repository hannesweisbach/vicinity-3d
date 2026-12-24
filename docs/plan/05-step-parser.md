# 05: STEP parser

Status: todo
Needs: 02, 03
Size: M

## Goal

Read STEP files with exact surfaces, edges, part names and colours.

## Read first

- `src/core/model.ts`
- `src/core/occt.ts`, `test/helpers/step-probe.ts` and the handoff notes of package 02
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
- The kernel gives angles in radians and locations row by row; `ModelDoc` uses degrees and matrices column by column.
- A full circle has a start vertex in STEP, but no corner in the `ModelDoc`.
- Check whether the kernel gives colours in linear RGB; `ModelDoc` uses sRGB.
- The kernel converts every file to mm. Report `mm`.
- Face groups of `meshShape` count triangle indices, not triangles.
- The normal of `surfaceData` can point into the solid. Take the outward direction from `surfaceNormal`. The same applies to the question whether a cylinder is a hole or a pin.
- Read each file once: `importXCAFFromSTEP` gives the shapes as well (`shapeHandle` of a label). A separate `importStep` doubles the time.
- Parts that are used several times share one shape. Mesh it once.
- A full cylinder has a seam edge with only one face. It is not a real edge of the model; leave it out of the `ModelDoc`.
- Large files take long. Report progress between steps.

## Handoff notes

_None yet._
