# 08: High contrast and colour schemes

Status: todo
Needs: 07
Size: M

## Goal

Make shapes easy to read, in colours the user chooses.

## Read first

- Scene and toolbar files of package 06
- Handoff notes of package 07

## Deliverables

- Shading modes: shaded with thick edges (default), flat, wireframe, X-ray
- Presets: Auto (follows the VS Code theme), Light, Dark, High Contrast Dark, High Contrast Light, Blueprint, Colour-blind Safe
- Settings `vicinity3d.colorScheme` and `vicinity3d.customColorSchemes` with a schema
- Palette panel with live preview that saves custom palettes to the settings

## Acceptance check

- [ ] Reference screenshots for every preset.
- [ ] Edges against faces, and faces against the background, reach a contrast of at least 3:1 in every preset and 7:1 in the high-contrast ones. A test measures it.
- [ ] Changing the VS Code theme updates *Auto* at once.

## Already there

- `webview/lighting.ts` gives every direction of a surface its own shade. The default look has
  edges with a width of 1.25 pixels, with a switch and the key E. Their colours are fixed in
  `Viewer.setModel` and do not follow the theme yet. Meshes have no edges before package 10 or 24.
- `difference` in `test/viewer.browser.test.ts` measures how different two colours look.

## Watch out

- Neighbouring faces must differ in brightness even without edges.
- Colours stored in the file can be switched on and off.
- No costly effects by default; integrated graphics must stay fluid.

## Handoff notes

_None yet._
