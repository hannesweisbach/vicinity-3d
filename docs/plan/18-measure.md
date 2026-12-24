# 18: Measuring

Status: todo
Needs: 12, 14
Size: M

## Goal

Measure in the viewer, with the same functions the agent uses.

## Read first

- Picking files of package 12
- `src/mcp/server.ts`
- `test/fixtures/bracket.json`

## Deliverables

- `src/core/measure.ts`: distance between any two items, angle, radius and diameter, length, area, bounding box
- Measuring mode in the viewer with labels; a measurement can be copied or attached to an annotation
- The MCP tool `measure` uses the same functions

## Acceptance check

- [ ] Known dimensions of the bracket, in the viewer and through MCP.
- [ ] Values from recognised mesh faces are marked as approximate.

## Watch out

- Between parallel faces give the perpendicular distance, between holes the distance of the axes.
- Show the unit, or say that it is unknown.

## Handoff notes

_None yet._
