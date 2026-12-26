# 07: Editor and automatic reload

Status: todo
Needs: 04, 06
Size: M

## Goal

The first usable viewer: open a file in VS Code and see it update when it changes.

## Read first

- `src/extension/editorProvider.ts`
- `src/worker/client.ts`
- `src/shared/messages.ts`
- `webview/main.ts`

## Deliverables

- `src/extension/modelHost.ts`: loads through the worker, caches, watches the file
- Reload after 300 ms without further changes (setting `vicinity3d.reloadDelay`), and a *Reload* command
- Progress display, error banner, and a warning before very large files
- Camera, toggles and selection kept across reloads and when the tab is hidden

## Acceptance check

- [ ] Overwriting a file updates the view and keeps the camera.
- [ ] A half-written file keeps the last good model visible with a banner, and recovers when the file is complete.
- [ ] A file that is deleted and created again is still watched.
- [ ] Checked by hand in VS Code with one file per finished format.

## Watch out

- Many tools save by writing a new file and renaming it. Watch the folder with a pattern, not only the file.
- Models can lie outside the workspace.
- Watch the `companions` of the model as well. The hash covers them too. A `ModelError` also has `companions`: the missing `.bin` file of a glTF model may appear a moment later.
- If package 05 is finished, include STEP. If not, note it here.

## Handoff notes

_None yet._
