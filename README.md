# Vicinity 3D

A VS Code extension that shows CAD and mesh files, reloads them when they
change, and lets you point at geometry to give instructions to coding agents.

Click near an edge, write "add chamfer", and the agent gets the 3D point
together with the faces, edges and corners in its vicinity. You do not have to
describe "the second gusset from the right rear corner".

> **Status:** in early development. The extension opens the files, but does not
> draw them yet. See [docs/plan](docs/plan/README.md) for the work packages.

**Planned formats:** STEP, STL, OBJ and DXF, and glTF/GLB after the first release.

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
