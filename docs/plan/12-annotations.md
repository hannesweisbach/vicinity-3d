# 12: Picking and annotation panel

Status: todo
Needs: 07, 11
Size: L

## Goal

Click, write an instruction, and see it in the notes file.

## Read first

- `src/core/vicinity.ts`
- `src/core/notes.ts`
- `src/shared/notesFile.ts`
- Scene files in `webview/`
- `src/extension/modelHost.ts`

## Deliverables

- Step 1: hover shows the radius and highlights the candidates; a click sets a point; Shift+click adds more; a candidate can be pinned
- Step 2: instruction box, numbered markers, panel with status, replies, edit and delete; a click on an entry restores its view
- Actions *Accept* and *Reopen* for annotations that the agent marked as done
- Changes to the notes file from outside appear at once

**Split point:** Step 1 (picking and highlighting) can be merged first.

## Acceptance check

- [ ] A Chrome test clicks near an edge, writes "add chamfer", and the notes file contains the point and the edge.
- [ ] A drag never sets a point.
- [ ] Everything can be done with the keyboard after the point is set.

## Watch out

- The radius comes from a fixed size on screen, converted to model units at the clicked depth. Zooming in makes it more precise.
- Use `three-mesh-bvh` for picking.
- Hidden parts must not be picked.

## Handoff notes

_None yet._
