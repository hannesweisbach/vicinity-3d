# 24: Outlines of meshes

Status: in progress
Needs: 07
Size: S

## Goal

Draw lines between the faces of a mesh, so that an STL file looks as clear as a STEP file. Only a
drawing: the lines have no `ref`, and nobody can select them.

**Not needed if package 10 is done first.** It finds real edges, and the viewer already draws those.

## Read first

- `src/core/parsers/modelBuilder.ts`
- `webview/modelScene.ts`
- `src/core/creases.ts` and `test/creases.test.ts`

## Already there

This branch has a version that works for the fixtures. It draws a line where triangles
meet at more than 31 degrees, and takes 0.4 s for a million triangles.

It was taken out of package 06, because every correction for one kind of file made another kind worse.
A mesh does not say whether a very thin triangle is a thin face or a rounding error. These cases are
still wrong:

- Coordinates that were written with 32 bits and are far from zero: false lines.
- Small holes with very many facets in a large part: missing lines.
- A corner on the side of another triangle, without a triangle that fills the gap: false lines.
- Text files with few decimals, such as two for a part of 80 mm: false lines at such corners.
- Meshes with very many sharp edges look almost black. The key E hides the lines.

## Deliverables

- Outlines that are right for real exports, found while the file is read
- The switch *Edges* and the wireframe use them

## Acceptance check

- [ ] Two or three real exports each from OpenSCAD, SolidCraft and MitCad have no wrong and no missing lines that a person notices at once.
- [ ] The lines of `box-ascii.stl` and `bracket-fine.stl` match the known shapes.
- [ ] A file with a million triangles opens at most one second later than without outlines.

## Watch out

- Look at the real files first, and only correct what goes wrong there. Extra or missing lines are ugly, but not dangerous.
- Try the simplest rule first. The version of `creases.ts` in the first commit of this branch gives the same lines for all fixtures as the last one.
- Shapes with `edges` must not have outlines.

## Handoff notes

**Resume here:** open real exports with the version of the first commit and with the last one, and
compare the lines. If the simple one is good enough, remove the second commit. Do not correct the
cases above before a real file shows them. No test fails.
