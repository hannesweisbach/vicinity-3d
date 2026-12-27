# 23: OBJ files

Status: todo
Needs: 04
Size: S

## Goal

Read OBJ files and their colours into `ModelDoc`. The reader was a part of package 04 and is on the
branch `wp-23-obj`.

## Read first

- `src/core/parsers/input.ts`
- `src/core/parsers/modelBuilder.ts`
- `src/core/parsers/stl.ts`
- `test/helpers/parse.ts`

## Deliverables

- `src/core/parsers/obj.ts`: objects, groups, faces with any number of corners, `.mtl` files
- `test/obj.test.ts`

## Acceptance check

- [ ] Triangle count, bounding box and colour match the fixture `box.obj`.
- [ ] Empty, cut-off and wrong files each give an error or a warning that names the problem.
- [ ] Bent and folded faces have no holes and no triangles that are turned around, or a warning.

## Watch out

- OBJ has no units and does not say which axis is up: report `unknown` and `+Z`, do not guess.
- List `.mtl` files in `companions`, also missing ones.
- These meshes have no faces yet, so one body has one colour. Make one body for each material.
- `.obj` is also the name of compiled object files on Windows; give a clear message for those.

## Handoff notes

_None yet._
