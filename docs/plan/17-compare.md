# 17: Before/after compare

Status: todo
Needs: 07
Size: M

## Goal

See what the agent changed.

## Read first

- `src/extension/modelHost.ts`
- Scene files in `webview/`

## Deliverables

- A baseline that stays fixed until the user accepts, so that several edits add up
- Modes: ghost overlay, toggle old/new, colouring by deviation with a legend
- Short summary: changed size, volume and number of faces

## Acceptance check

- [ ] Between `bracket.step` and `bracket-changed.step` only the changed hole is coloured.
- [ ] An unchanged reload shows no difference.

## Watch out

- Two triangulations of the same shape differ slightly. The threshold must be above that error.
- Compute deviations outside the main thread.

## Handoff notes

_None yet._
