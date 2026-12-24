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
