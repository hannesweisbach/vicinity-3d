# 01: Repository and handoff files

Status: done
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

- [x] CI is green on all three systems.
- [x] The VSIX installs and the placeholder editor opens a model file.

## Handoff notes

Differs from the plan: `main` started with one direct commit (README, licence, git settings), because a pull request needs a branch to merge into. Everything after it goes through pull requests.

For later packages:

- `src/extension/editorProvider.ts` only sends file name, format and size. Package 07 replaces that message.
- `src/shared/formats.ts` is the single list of extensions. `test/manifest.test.ts` checks that `package.json` agrees with it.
- The page allows scripts by nonce only. Packages 06 and 08 may need to extend the policy in `src/extension/html.ts`, for example for workers.
- The installed VSIX was checked in a separate VS Code profile (`--extensions-dir`, `--user-data-dir`). This leaves the user's own setup untouched.
