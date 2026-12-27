# 07: Editor and automatic reload

Status: done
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

- [x] Overwriting a file updates the view and keeps the camera.
- [x] A half-written file keeps the last good model visible with a banner, and recovers when the file is complete.
- [x] A file that is deleted and created again is still watched.
- [x] Checked by hand in VS Code with one file per finished format.

## Watch out

- Many tools save by writing a new file and renaming it. Watch the folder with a pattern, not only the file.
- Models can lie outside the workspace.
- Watch the `companions` of the model as well. The hash covers them too. A `ModelError` also names them, in `companionStates`: a missing file may appear a moment later.
- If package 05 is finished, include STEP. If not, note it here.

## Handoff notes

- **STEP is not included,** because package 05 was not finished. No change is needed here
  when it is: a new parser works as soon as `parseModel` knows it. Until then the tab says
  that the format cannot be shown yet.
- **For 05:** files above 300 MB are only loaded after a click (`LARGE_FILE` in
  `modelHost.ts`). That fits binary STL. STEP probably needs a lower limit; measure it.
- **For 05:** `patienceFor` in `modelHost.ts` says after what time a file counts as unusually slow.
  Measure large STEP files and change it if needed. Also check that *Stop* ends the kernel.
- **For 05:** the memory limit counts JavaScript data. Check what happens when the STEP kernel needs
  too much, because WebAssembly has its own memory.
- **The host of a model** is `ModelHost` in `src/extension/modelHost.ts`. It does not know VS
  Code. `loaded` is the last good model with its hash; `subscribe` sends the current state
  and then every change. Several tabs can show the same host.
- **Known limits:** two versions of the same size that are written within 2 s on a FAT drive
  look the same; *Reload* shows the newer one. Nothing protects against failing storage.
- **For parsers (23 and others):** if a file has no proper end but can be shown, call
  `warnCutOff` of the `ModelBuilder` instead of `warn`. Then a half-written file does not
  replace a complete model.
- **For 12, 13 and 17:** the message `model` also arrives if the content is the same as
  before, for example after *Reload*. Compare `sha256`.
- **For 12:** the state that survives hiding and a restart is `SavedState` in
  `webview/main.ts`. The selection belongs there as well.
- **For 16:** a hidden tab has no page and receives nothing. `ModelHost` does not look for
  changes either while nobody listens, so `loaded` can be older than the file.
- **Tests:** `test/editor.browser.test.ts` runs the real page with the real host and worker.
  `scripts/vscode-check.mjs` opens files in the installed VS Code with a temporary profile;
  other scripts can import `startVsCode` from it.
- **Only on the very first start of VS Code** with a new profile, a file opened within the
  first seconds appears as text. VS Code does not know the extension yet at that moment.
- Measured in VS Code on a very busy computer: a small model appears after about 1 s, one
  with 5 million triangles (250 MB) after 23 s, and turning it takes 40 ms per picture.
