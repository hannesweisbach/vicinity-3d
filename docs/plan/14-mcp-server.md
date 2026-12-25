# 14: MCP server

Status: todo
Needs: 11
Size: M

## Goal

Agents read and answer annotations and ask about geometry, also without VS Code running.

## Read first

- `src/core/notes.ts`
- `src/shared/notesFile.ts`
- `src/core/vicinity.ts`
- `src/core/parsers/index.ts`
- `docs/architecture.md`

## Deliverables

- `src/mcp/server.ts`, stdio, bundled to `dist/mcp.cjs`
- Tools `list_annotations`, `describe_vicinity`, `list_geometry` (filter by surface, curve, radius, near a point), `measure` (distances), `update_annotation` (reply, ask, mark done)
- Tool descriptions that explain the vicinity idea and say to edit the source file, not the export

## Acceptance check

- [ ] A test client calls every tool on the bracket and gets the known values.
- [ ] A `ref` from an older file version gives an error that explains what to do.
- [ ] The agent cannot set the status *accepted*.

## Watch out

- Only the protocol may go to standard output; logs go to standard error. Load the STEP kernel only through `src/core/occt.ts`, which silences its output.
- Relative paths start at the project folder of the client.
- Write only `*.notes.json` files.
- Accept only models with one of the `MODEL_EXTENSIONS`. `formatOf` also knows glTF, which is not offered yet (package 22).
- Keep answers short; offer filters and limits.

## Handoff notes

_None yet._
