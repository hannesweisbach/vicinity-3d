# 19: Section plane

Status: todo
Needs: 08, 12
Size: M

## Goal

Look inside a model and annotate what is there.

## Read first

- Scene and picking files in `webview/`

## Deliverables

- A plane along X, Y, Z, a picked face or the current view, moved by dragging or by number
- Filled cut surface with a clear outline
- The plane is stored in the view of an annotation

## Acceptance check

- [ ] A Chrome test picks a face inside a hole that is only visible through the cut.
- [ ] Cut-away geometry cannot be picked.

## Watch out

- The cut surface itself is not a face of the model. A click on it must pick the point, with the nearest real faces and edges as candidates.
- Open meshes cannot be filled reliably; show the outline only.

## Handoff notes

_None yet._
