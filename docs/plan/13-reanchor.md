# 13: Matching after reload and source link

Status: todo
Needs: 12
Size: M

## Goal

Annotations stay useful after the agent has changed the model.

## Read first

- `src/core/notes.ts`
- `src/shared/notesFile.ts`
- `src/core/vicinity.ts`
- `src/extension/modelHost.ts`

## Deliverables

- `src/core/reanchor.ts`: finds the old candidates in the new geometry; result *anchored*, *moved* or *lost*
- Markers and panel show that state
- Source file found by name (`bracket.sc`, `.scad`, `.mitcad` next to `bracket.step`) or set by a command

## Acceptance check

- [ ] With `bracket-changed.step` the annotation on the changed hole is *moved* or *anchored* with the new radius.
- [ ] With `bracket-no-hole.step` it is *lost*, and the original point and instruction are still there.

## Watch out

- Never change the original point; store the new match next to it, in the field `match` of the pointer.
- `ref` values are only valid for one file hash.
- Compare kind, type, size and position. The order of faces in the file is not reliable.

## Handoff notes

_None yet._
