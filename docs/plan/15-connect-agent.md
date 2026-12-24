# 15: Connect Agent and version 0.1.0

Status: todo
Needs: 10, 13, 14
Size: M

## Goal

The first useful release: annotate, the agent edits, the viewer reloads, the user accepts.

## Read first

- `src/mcp/server.ts`
- `src/extension/extension.ts`
- `docs/architecture.md`, *Known facts*

## Deliverables

- `src/extension/launcher.ts`: writes a small start script that runs the server with VS Code's own Node and always points to the installed version
- Command *Vicinity 3D: Connect Agent*: shows the `claude mcp add --scope user` line and runs it after confirmation, or copies the configuration for other clients
- README section for users; version 0.1.0; VSIX attached to a GitHub pre-release

## Acceptance check

- [ ] The server starts through the launcher with no `node` on the PATH.
- [ ] It still works after the extension was updated.
- [ ] The user completes the whole loop once with a real model. Ask them; do not simulate this step.

## Watch out

- Paths can contain spaces (`Application Support` on macOS). Windows needs a `.cmd` script.
- `claude` may be missing from the PATH of VS Code. Then only offer to copy.
- Publishing the pre-release needs the user's agreement.

## Handoff notes

_None yet._
