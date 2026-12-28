# 22: glTF

Status: in progress
Needs: 21
Size: M

## Goal

Open `.glb` and `.gltf` files, with a library that checks them. Do not continue before package 21,
although the reader exists.

## Read first

- `docs/decisions.md`: *glTF (package 22)*
- `src/core/parsers/gltf.ts`
- `test/gltf.test.ts`
- `src/shared/formats.ts`

## Deliverables

- `gltf-validator` from Khronos checks a file before `gltf.ts` reads it. Remove the checks that it replaces.
- The size limit in `checkSize` accepts valid files whose parts share one vertex buffer. See *Watch out*.
- Parts with a skin have the right place and size, and embedded data is read with and without base64. See *Watch out*.
- Primitives of one mesh with the same material become one body, and thin copies keep their thickness. See *Watch out*.
- `package.json` and `README.md` offer glTF. `.gltf` keeps opening as text by default, with a second view type of the priority `option`.

## Acceptance check

- [ ] The tests in `test/gltf.test.ts` pass, also those for damaged files.
- [ ] The models of the repository `KhronosGroup/glTF-Sample-Assets` give the same number of triangles and the same size as a separate reader, or a message that names the reason.
- [ ] A `.gltf` file opens as text by default, and in the viewer with *Reopen Editor With…*.

## Resume here

The reader works for normal files: of 284 sample files from Khronos, 229 gave the same number of
triangles and the same size as a separate reader, and 25 were refused with a reason. The other 30
have data files larger than 2 MB and were not tested. `package.json` already offers the format.

1. Rebase this branch onto `main`. The editor of package 07 is not in it yet, so connect the second
   view type there again.
2. Try the validator, see *Watch out*, and remove the checks that it replaces.
3. Solve the known problems in *Watch out*, one commit each.
4. Name glTF as a working format in `README.md`.

## Watch out

Version 2.0.0-dev.3.10 of the validator (Apache-2.0, 380 KB) was tried on 11 variants of a box. Two were intact.

- It found 7 of 9 kinds of damage: 0 as the distance between vertices, a wrong or repeated place in sparse data, a wrong mesh number, a corner that does not exist, data that is too short, and damage in a second scene.
- It accepted a part without data, which is how compressed files look that do not declare the compression as required. Keep that check.
- A small file with 40 million corners in sparse data kept it busy for 27 s. Check the size first.
- It also reports damage that is not drawn, and probably damaged normals. Those must not stop the file, so decide for each code.

**The size limit is too strict for shared vertex buffers.** It counts all corners of the buffer
again for each part that uses it. So a model with 700,000 corners in one buffer opens with 80
parts, but not with 100. The message then only names the limits for parts and triangles, although
the limit for corners stopped the file. It must name that one.

- Counting a shared buffer only once is not enough. `keepUsed` in `modelBuilder.ts` goes through
  the whole buffer for each part, which takes about 3.5 ms for 500,000 corners. A small file with
  200,000 parts would block the worker for more than ten minutes again.
- So first let `keepUsed` only touch the corners that a part uses. Then count these.

**Parts with a skin can have the wrong place and size.** By the standard, only the joints move such
a part, and the transform of its own node is ignored. `gltf.ts` applies that transform. A part of
size 1 whose node has the scale 100 appears 100 times too large, and the warning only says
that the basic shape is shown. The validator reports `NODE_SKINNED_MESH_LOCAL_TRANSFORMS`, but only
as a warning. Either calculate the corners from the joints and their weights, or leave out the
transform and say in the warning that the part may be in the wrong place.

**Embedded data without base64 gives a wrong model without a message.** The standard also allows
`data:` addresses with `%` codes. `BufferUtils.createBufferFromDataURI` does not decode them, so a
triangle shrank to one point. The validator accepts such a file, because it is valid. In Node,
`fetch` read both kinds correctly in a test.

**Very thin copies of a part can get the thickness of another copy.** Copies with the same scaling
share one shape, and `keyOf` rounds the scaling. Copies scaled `[1000, 0.0002, 0.0002]` and
`[1000, 0.0004, 0.0004]` count as the same, so one of them has the wrong thickness. Round each
direction relative to its own size.

**A part that is stored face by face becomes many bodies.** `gltf.ts` makes a body of each primitive,
although `ModelDoc` needs one for each material. A box with one primitive for each face becomes six
bodies with the same name, and package 10 cannot find the edges between them. Files from
OpenCASCADE can look like this, because its writer only merges the faces of a part if a program asks
for it (`SetMergeFaces`). Collect the primitives of a mesh by material, as `obj.ts` does. `keyOf`, which
finds shapes that are used again, must then count for the collected primitives.

- glTF is in metres with Y up by definition. Keep the coordinates and record that.
- Colours in glTF are linear, `ModelDoc` uses sRGB. Convert them.
- Textures and animation are not planned. Say so in `warnings` if a file has some.

## Handoff notes

_None yet._
