# 21: Documentation and publishing

Status: todo
Needs: 15
Size: M

## Goal

Publish on the VS Code Marketplace and Open VSX.

## Read first

- `README.md`
- `.github/workflows/ci.yml`
- `docs/architecture.md`, *Known facts*

## Deliverables

- Icon, screenshots, a short recording, user guide
- Guide for OpenSCAD, SolidCraft and MitCad: export STEP where possible, because it needs no face recognition
- Licence notices for all shipped libraries, with the LGPL texts and source reference of `occt-wasm`
- Release workflow for version tags: VSIX, both marketplaces, GitHub release

## Acceptance check

- [ ] The extension installs from both marketplaces on a clean profile.
- [ ] The whole loop from package 15 works with the published version.

## Watch out

- Azure DevOps global tokens were retired on 1 December 2026. Use Microsoft Entra sign-in from GitHub Actions and `vsce publish --azure-credential`. The user has to set up the identity first.
- Open VSX needs a token, stored as a repository secret by the user.
- The user's extension PDF Live is already on both marketplaces. Ask whether its release workflow can be copied.
- Publishing needs the user's agreement.

## Handoff notes

_None yet._
