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

**Resume here:** the work is on branch `wp-01-repository`. `main` has only README, licence and git settings. Next: get CI green in the pull request on all three systems, tick the last check, set `Status: done` and remove this note. The user merges.

For later packages:

- `src/extension/editorProvider.ts` only sends file name, format and size. Package 07 replaces that message.
- `src/shared/formats.ts` is the single list of extensions. `test/manifest.test.ts` checks that `package.json` agrees with it.
- The page allows scripts by nonce only. Packages 06 and 08 may need to extend the policy in `src/extension/html.ts`, for example for workers.
- The installed VSIX was checked in a separate VS Code profile (`--extensions-dir`, `--user-data-dir`). This leaves the user's own setup untouched.
