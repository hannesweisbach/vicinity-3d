# 23: OBJ files

Status: done
Needs: 04
Size: S

## Goal

Read OBJ files and their colours into `ModelDoc`. This was planned as a part of package 04.

## Read first

- `src/core/parsers/input.ts`
- `src/core/parsers/modelBuilder.ts`
- `src/core/parsers/stl.ts`
- `test/helpers/parse.ts`

## Deliverables

- `src/core/parsers/obj.ts`: objects, groups, faces with any number of corners, `.mtl` files
- `test/obj.test.ts`

## Acceptance check

- [x] Triangle count, bounding box and colour match the fixture `box.obj`.
- [x] Empty, cut-off and wrong files each give an error or a warning that names the problem.
- [x] Bent and folded faces have no holes and no triangles that are turned around, or a warning.

## Watch out

- OBJ has no units and does not say which axis is up: report `unknown` and `+Z`, do not guess.
- List `.mtl` files in `companions`, also missing ones.
- These meshes have no faces yet, so one body has one colour. Make one body for each material.
- `.obj` is also the name of compiled object files on Windows; give a clear message for those.

## Handoff notes

- **A cut-off OBJ file cannot always be recognised.** The format has no end mark. There is
  a warning if the last line has no line end, also for complete files, and if no face uses the last
  points. A file that stops exactly after a face looks complete. The reload in package 07 will show
  the rest as soon as it is written.
- **A folded face can get another shape than intended,** see `docs/decisions.md`. It has no
  holes, and there is a warning if it has more than four corners and is clearly folded. A slightly
  bent face gives no warning, and neither does a face with four corners, such as one in a steep
  landscape.
- **Not supported on purpose:** a comment directly behind a number, as in `f 1 2 3# top`. We know of
  no program that writes it, and there is a message.
- **A face with very many corners takes long,** for example 10,000 corners that cross each other, or
  200,000 on a circle (4 minutes). The user can stop the loading, see package 07.
- In OBJ files, a vertex appears once for each normal it has. Package 10 joins corners by
  position anyway.
- The README does not name OBJ as a format that works yet. Whichever of this package and
  package 07 is merged last has to add it.
