# 09: DXF drawings

Status: todo
Needs: 03, 07
Size: M

## Goal

Show 2D drawings in the same viewer.

## Read first

- `src/core/model.ts`
- One parser of package 04 as an example

## Deliverables

- `src/core/parsers/dxf.ts`: line, arc, circle, ellipse, polylines with bulges, spline, blocks with nesting and scaling, text, hatch outlines, layers, colours, units
- Drawings open in top view, orthographic
- List of entities that are not supported, with counts, visible in the viewer

## Acceptance check

- [ ] Curves of the DXF fixture match their exact lengths, radii and end points.
- [ ] A drawing with large map coordinates is drawn without jitter.

## Watch out

- `dxf-parser` returns plain entities; the conversion to curves is ours.
- A DXF file ends with `EOF`. Without it, the file is cut off: say so.
- `ModelDoc` keeps large coordinates in the placement, not in the points. A placement cannot scale or mirror, so do that to the curves of a block.
- Colours can come from the entity, its layer or its block.
- The units come from `$INSUNITS`; report `unknown` if it is missing.
- `ModelScene` draws edges without a colour for a surface behind them: dark, and hidden without the option *Edges*. In a shape without triangles, they need the colour of the wireframe and must always be visible.

## Handoff notes

_None yet._
