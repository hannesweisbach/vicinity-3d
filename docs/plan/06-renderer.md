# 06: Webview renderer

Status: todo
Needs: 03
Size: M

## Goal

Draw a `ModelDoc` and move around it. Developed in a plain browser page, without VS Code.

## Read first

- `src/core/model.ts`
- `test/helpers/box.ts`
- `webview/main.ts`
- `webview/style.css`

## Deliverables

- Scene with faces and edges, built from `ModelDoc`
- Orbit, pan, zoom to the pointer, fit; perspective and orthographic
- Views iso, top, bottom, front, back, left, right: toolbar, number keys and a clickable view cube
- Toggles for grid (adapts to the model size), axes and wireframe
- A development page that shows the box, and Chrome tests with `playwright-core`

## Acceptance check

- [ ] A Chrome test covers every view and every toggle.
- [ ] In each named view the correct side of the box faces the camera, for Z-up and for Y-up models.

## Watch out

- Render only when something changes; no permanent animation loop.
- With Z up, *front* looks along +Y.
- Use the installed Chrome (`channel: 'chrome'`). The CI machines have it.
- All controls need a tooltip and must work with the keyboard.

## Handoff notes

_None yet._
