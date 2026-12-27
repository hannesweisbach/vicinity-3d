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
- `src/worker/client.ts`
- `docs/architecture.md`

## Deliverables

- `src/mcp/server.ts`, stdio, bundled to `dist/mcp.cjs`
- Tools `list_annotations`, `describe_vicinity`, `list_geometry` (filter by surface, curve, radius, near a point), `measure` (distances), `update_annotation` (reply, ask, mark done)
- Tool descriptions that explain the vicinity idea and say to edit the source file, not the export
- When the client closes standard input or sends `SIGTERM` or `SIGINT`, the server ends with `process.exit()`, which also ends the process that reads a file. Without a handler, a signal would end only the server, and that process would stay busy until its file is read. On Windows, a signal from another program ends the server at once, without its handler. Closing standard input must therefore be enough, and tests of the signals do not run there.

## Acceptance check

- [ ] A test client calls every tool on the bracket and gets the known values.
- [ ] A `ref` from an older file version gives an error that explains what to do.
- [ ] The agent cannot set the status *accepted*.

## Watch out

- Only the protocol may go to standard output; logs go to standard error. Load the STEP kernel only through `src/core/occt.ts`, which silences its output.
- Relative paths start at the project folder of the client.
- Read models with `ModelLoader`, so that a slow file does not block the server. Nobody can press *Stop* here, so pass `AbortSignal.timeout(…)` as the signal and tell the agent when the time is over. `patienceFor` in `modelHost.ts` is a starting point. The setting for the memory is not known here either; a `MemoryError` tells the agent that the file is too large.
- Write only `*.notes.json` files.
- Keep answers short; offer filters and limits.

## Handoff notes

_None yet._
