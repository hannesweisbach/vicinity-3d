# 16: Two-way view

Status: todo
Needs: 15
Size: M

## Goal

The agent can look at the model and point back: "do you mean this one?"

## Read first

- `src/mcp/server.ts`
- `src/shared/messages.ts`
- `src/extension/modelHost.ts`

## Deliverables

- `src/extension/bridge.ts`: local socket (named pipe on Windows) that only the same user can open
- Tools `open_model`, `screenshot` (named view or camera, optional highlights), `highlight` with label, `clear_highlights`
- Agent highlights look different from the user's own, and the user can dismiss them

## Acceptance check

- [ ] A screenshot reaches a test client as an image and shows the highlight.
- [ ] With the viewer closed, each tool says so and names `open_model`.
- [ ] With two VS Code windows, the one that holds the file answers.

## Watch out

- Remove left-over sockets from windows that crashed.
- Limit the image size; large images cost the agent much of its context.
- A screenshot must not move the user's camera.

## Handoff notes

_None yet._
