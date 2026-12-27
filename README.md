# Vicinity 3D

A VS Code extension that shows CAD and mesh files, reloads them when they
change, and lets you point at geometry to give instructions to coding agents.

Click near an edge, write "add chamfer", and the agent gets the 3D point
together with the faces, edges and corners in its vicinity. You do not have to
describe "the second gusset from the right rear corner".

> **Status:** in early development. The viewer works for STL files.
> Annotations and the connection to agents are still missing. See
> [docs/plan](docs/plan/README.md) for the work packages.

**Planned formats:** STEP, OBJ and DXF, and glTF/GLB after the first release.

## Use

- Open an STL file.
- Drag to turn, Shift and drag to move, turn the wheel to zoom. Every button shows
  its key in the tooltip.
- When the file changes, the view updates and the camera stays where it is. If your
  program writes files slowly, raise the setting `vicinity3d.reloadDelay`.
- Reading a model may use 2 GB of memory. If a very large one needs more, you can allow
  4 GB with one click, or change the setting `vicinity3d.memoryLimit`.

## Development

Node.js 24 is required (see `.node-version`; [fnm](https://github.com/Schniz/fnm)
selects it automatically).

```sh
npm ci
npm run check     # types, tests, build
npm run package   # builds vicinity-3d-<version>.vsix
```

Press F5 in VS Code to start a window with the extension.

## License

[MIT](LICENSE)
