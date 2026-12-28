# 22: glTF

Status: todo
Needs: 21
Size: M

## Goal

Open `.glb` and `.gltf` files, with a library that checks them. A reader exists on the branch
`gltf-reader`, but it still shows some files wrongly. This package finishes it. Do not start before
package 21, although the branch exists.

## Read first

- This file on the branch `gltf-reader`. It lists the known problems and what was tried.
- `docs/decisions.md` on that branch: *glTF*

## Deliverables

- The branch `gltf-reader`, rebased onto `main`, without its known problems
- A validator checks a file before the reader does
- `package.json` and `README.md` offer glTF. `.gltf` keeps opening as text by default.

## Acceptance check

- [ ] Damaged files give a message or a warning.
- [ ] The models of the repository `KhronosGroup/glTF-Sample-Assets` give the same number of triangles and the same size as a separate reader, or a message that names the reason.
- [ ] A `.gltf` file opens as text by default, and in the viewer with *Reopen Editor With…*.

## Handoff notes

_None yet._
