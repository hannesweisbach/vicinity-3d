# 20: Model tree

Status: todo
Needs: 07, 09
Size: S

## Goal

Find, hide and isolate parts, bodies and layers.

## Read first

- `src/core/model.ts`
- Panel files in `webview/`

## Deliverables

- Tree of parts, bodies and DXF layers with colour and name
- Hide, show, isolate, zoom to; selection works in both directions

## Acceptance check

- [ ] The state survives a reload, matched by name and position in the tree.
- [ ] Hidden items cannot be picked.
- [ ] A tree of 2,000 entries stays fluid.

## Watch out

- If package 12 is finished, connect the selection with picking.

## Handoff notes

_None yet._
