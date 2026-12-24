# 11: Vicinity search and notes file

Status: todo
Needs: 05
Size: M

## Goal

The core of the project: turn a point into ranked candidates, and store annotations safely.

## Read first

- `docs/architecture.md`, *Annotation format* and *Who the parts serve*
- `src/core/model.ts`
- `schemas/notes.schema.json`
- `src/shared/notesFile.ts`

## Deliverables

- `src/core/vicinity.ts`: point and radius → faces, edges and corners with distance, geometry, adjoining surfaces and a position in words
- `src/core/notes.ts`: read, check, add, change; writes through a temporary file and rename; merges by annotation id

## Acceptance check

- [ ] A point on a face 0.6 mm from an edge returns that edge with the correct midpoint, length and adjoining surfaces.
- [ ] The nearest edges and corners are returned even if they lie outside the radius.
- [ ] Two processes that write 100 changes each at the same time lose nothing.
- [ ] A damaged notes file is reported and never overwritten.

## Watch out

- Distances are measured to the true edge line, not to its midpoint.
- Do not choose for the agent. Rank and describe, nothing more.
- Keep unknown fields when writing, so that newer versions do not lose data.
- Limit the number of candidates; an agent has to read them all.

## Handoff notes

_None yet._
