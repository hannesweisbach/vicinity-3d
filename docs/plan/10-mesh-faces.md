# 10: Face recognition in meshes

Status: todo
Needs: 04
Size: L

## Goal

Find faces and edges in plain triangles, so that a click in an OpenSCAD model gives a face or an edge instead of one triangle.

## Read first

- `src/core/model.ts`
- `src/core/parsers/stl.ts`
- `test/fixtures/bracket.json`

## Deliverables

- `src/core/segment.ts`, step 1: join equal corners, find neighbours, merge coplanar triangles into flat faces, borders become edges and corners
- Step 2: merge strips of facets into cylinders and cones by fitting; fit circles and lines to edges
- Every recognised item is marked `inferred` with its fitting error

**Split point:** Step 1 alone is useful and can be merged first.

## Acceptance check

- [ ] Both bracket STL files give the known hole radii within the facet error, and the same number of flat faces as the STEP file.
- [ ] A hexagonal hole stays six flat faces.
- [ ] A mesh of 500,000 triangles is processed in a few seconds in the worker.

## Already there

- `src/core/creases.ts` joins equal corners and finds neighbours with hash tables, 0.4 s for a
  million triangles. The viewer draws its lines as outlines for every shape without `edges`,
  so it uses the real edges as soon as this package delivers them.

## Watch out

- OpenSCAD cylinders have 30 facets or fewer by default. Their corners lie on the true circle, the facet centres inside it.
- The triangles of a face must follow each other, so sort them by face. Triangles that belong to no recognised face form faces of the kind `other`.
- Meshes can have gaps and duplicate triangles. The result may be worse, but it must not fail.
- Real exports from OpenSCAD, SolidCraft or MitCad are very helpful here; ask the user whether some are available.

## Handoff notes

_None yet._
