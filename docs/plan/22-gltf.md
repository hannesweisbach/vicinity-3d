# 22: glTF

Status: todo
Needs: 21
Size: M

## Goal

Open `.glb` and `.gltf` files again, with a library that checks them.

## Read first

- `docs/decisions.md`: *STL, OBJ and glTF parsers* and *glTF after the first release*
- `src/core/parsers/gltf.ts`
- `test/gltf.test.ts`
- `src/shared/formats.ts`

## Deliverables

- `gltf-validator` from Khronos checks a file before `gltf.ts` reads it. Remove the checks that it replaces.
- `MODEL_EXTENSIONS`, `package.json` and `README.md` offer glTF again
- `.gltf` keeps opening as text by default: a second view type with the priority `option`

## Acceptance check

- [ ] The tests in `test/gltf.test.ts` pass, also those for damaged files.
- [ ] The models of the repository `KhronosGroup/glTF-Sample-Assets` give the same number of triangles and the same size as a separate reader, or a message that names the reason.
- [ ] A `.gltf` file opens as text by default, and in the viewer with *Reopen Editor With…*.

## Watch out

Version 2.0.0-dev.3.10 of the validator (Apache-2.0, 380 KB) was tried on 11 variants of a box. Two were intact.

- It found 7 of 9 kinds of damage: 0 as the distance between vertices, a wrong or repeated place in sparse data, a wrong mesh number, a corner that does not exist, data that is too short, and damage in a second scene.
- It accepted a part without data, which is how compressed files look that do not declare the compression as required. Keep that check.
- A small file with 40 million corners in sparse data kept it busy for 27 s. Check the size first.
- It also reports damage that is not drawn, and probably damaged normals. Those must not stop the file, so decide for each code.

## Handoff notes

_None yet._
