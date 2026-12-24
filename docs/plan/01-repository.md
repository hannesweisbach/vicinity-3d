# 01: Repository and handoff files

Status: in progress
Needs: none
Size: S

## Goal

A public repository with build, tests, CI and everything a fresh agent needs to continue.

## Deliverables

- Node 24 through `fnm`, `.node-version`
- Manifest, esbuild and TypeScript setup, placeholder custom editor, first tests
- CI on Linux, macOS and Windows that builds a VSIX
- `CLAUDE.md`, `docs/architecture.md`, `docs/decisions.md`, one file per package
- GitHub repository `hannesweisbach/vicinity-3d`

## Acceptance check

- [ ] CI is green on all three systems.
- [x] The VSIX installs and the placeholder editor opens a model file.

## Handoff notes

**Resume here:** the GitHub repository exists but is empty. The first push was refused with 403, because the access token has no write access to it. Once the user has changed that:

1. `git push -u origin main`
2. Check that `main` is the default branch on GitHub.
3. Wait for CI on all three systems and repair what fails.
4. Tick the last check, set `Status: done`, remove this note and push. Package 01 goes directly to `main`, because there is nothing to compare a pull request with.

For later packages:

- `src/extension/editorProvider.ts` only sends file name, format and size. Package 07 replaces that message.
- `src/shared/formats.ts` is the single list of extensions. `test/manifest.test.ts` checks that `package.json` agrees with it.
- The page allows scripts by nonce only. Packages 06 and 08 may need to extend the policy in `src/extension/html.ts`, for example for workers.
- The installed VSIX was checked in a separate VS Code profile (`--extensions-dir`, `--user-data-dir`). This leaves the user's own setup untouched.
