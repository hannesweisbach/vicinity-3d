# 06: Webview renderer

Status: done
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
- Toggles for grid (adapts to the model size), axes, edges and wireframe
- A development page that shows the box, and Chrome tests with `playwright-core`

## Acceptance check

- [x] A Chrome test covers every view and every toggle.
- [x] In each named view the correct side of the box faces the camera, for Z-up and for Y-up models.

## Watch out

- Render only when something changes; no permanent animation loop.
- With Z up, *front* looks along +Y.
- Use the installed Chrome (`channel: 'chrome'`). The CI machines have it.
- All controls need a tooltip and must work with the keyboard.

## Handoff notes

- **To use it:** `new Viewer(element)`, then `setModel(model)`. The first model is shown as
  a whole; for a new version the camera stays where it is. `camera` and `options` can be
  read and restored, for example after the tab was hidden. The constructor fails if the
  computer cannot draw 3D graphics; package 07 has to show that as a message.
- **For 07:** a browser can lose its graphics memory, for example after sleep, and Chrome on
  the Windows CI machines does so at every start. The viewer draws again as soon as the
  memory is back. If it never comes back, the view stays empty without a message.
- **`npm run dev`** shows the viewer in a browser. `?model=bracket-fine.stl&theme=light`
  chooses a fixture and the colours. The page puts `viewer`, `pixels` and `load` on
  `window`, for the console and for tests.
- **To add a button or a key,** add a `Command` in `webview/commands.ts`. Toolbar, tooltip
  and keyboard follow.
- **For 08:** the colours of surfaces and edges are set in `Viewer.setModel` and do not yet
  follow a change of the theme. Edges are 1.25 pixels wide.
- **For 09:** edges with their own colours are drawn. Texts and layers are not.
- **For 12:** `Viewer.zoomAt` finds the point under the pointer with a simple search through
  all triangles. With 1 million triangles that takes 0.2 s for the first step of the wheel;
  the point is then kept until the pointer or the camera moves. Replace the search when
  `three-mesh-bvh` is added.
- **For 16:** the picture can only be read directly after `viewer.render()`, in the same step.
