# Decisions

Newest last. One short entry per choice that is not obvious from the code:
what, why, and which packages it affects.

## 2026-12-24: Foundation (package 01)

- **Tests are TypeScript, run directly by Node 24.** No separate test build. This
  is why the code avoids syntax that needs a transpiler.
- **The extension bundle is `dist/extension.cjs`.** The package is `"type":
  "module"`, and a `.cjs` file loads in all supported VS Code versions.
- **Two view types, one provider.** A custom editor has a single priority, and
  `.gltf` should keep opening as text by default.
- **`npm audit` reports two moderate findings** in `minimatch`, used by
  `@vscode/vsce`. It is a packaging tool and not shipped. The suggested fix is a
  downgrade, so it stays until `vsce` updates.
- **Session rule 1 also looks at branches and pull requests.** Status on `main`
  alone does not show work that is not merged yet.
- **Pull requests are merged without squashing.** The user wants refactoring and
  feature work visible as separate commits, and usually as separate pull requests.
  The rules are in `CLAUDE.md`.

## 2026-12-24: STEP kernel (package 02)

- **`occt-wasm` 5.28.0 is the STEP kernel.** The fallback `occt-import-js` is not
  needed. In a bundled worker thread, under Node 24 and under the runtime of VS Code
  1.119 (Node 22.22, Electron 39.8), it reads the test bracket exactly: volume, hole
  radii, chamfer, names, colours and part positions.
- **Cost:** the VSIX grows from 6 KB to 6.9 MB. Loading the kernel takes about 0.2 to
  0.5 s and 80 MB of memory. After a small model the process uses about 330 MB, after
  a 27 MB file with 300 parts and 6,600 faces about 1.1 GB.
- **Speed:** measured only on a heavily loaded machine, so the absolute times say
  little: 1 s for the bracket, about a minute for the 27 MB file. Time grows in
  proportion to the file size. Reading the part tree (`importXCAFFromSTEP`) and
  reading the shape (`importStep`) take equally long, so package 05 should read once
  and take the shapes from the tree. Repeat with `scripts/kernel-check.mjs`.
- **STEP models are always in mm.** The kernel converts while reading; a file in
  inches arrives in mm. This is the one exception to "coordinates stay in the file's
  own system".
- **The kernel's own output is switched off** in `src/core/occt.ts`. It prints
  statistics to standard output, which would break the MCP protocol.
- **The worker is an ES module** (`.mjs`), because the kernel needs `import.meta.url`.
