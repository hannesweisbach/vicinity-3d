# Vicinity 3D

VS Code extension: 3D/CAD viewer plus an annotation interface between a human
and coding agents. Built in work packages, one per agent session.

## Session rules

"Do the next work package" means:

1. `git fetch`, then on an up-to-date `main` run
   `grep -HE '^(Status|Needs):' docs/plan/[0-9]*.md`.
   Also list unfinished work: `git branch -a --list '*wp-*'` and `gh pr list`.
   - A package that is not `done` on `main` but has a branch is in progress or
     waiting for review. If it is in progress, check out that branch and continue
     at its *Resume here* note. If its pull request waits for review, leave it.
   - Otherwise take the first `todo` whose `Needs` are all `done` on `main`.
   - If there is none, stop and say what is blocking.
2. Read this file, `docs/architecture.md`, the package file and the files it
   lists under *Read first*. Do not explore the whole repository.
3. `npm run check` must pass before you start. If it fails, repair that first.
4. **Never push to `main`.** Every change goes through a feature branch and a pull
   request, also small fixes and documentation. Packages use the branch
   `wp-NN-name`, one package per session. Commit after each working step, and
   follow *Commits and pull requests* below.
5. Finish only when the acceptance check passes. Set `Status: done`, fill in
   *Handoff notes* (what differs from the plan, what later packages must know),
   push and open a pull request. The user reviews and merges; never merge it
   yourself.
6. **When your budget runs low:** commit, push, set `Status: in progress`, and
   write a *Resume here* note with the next concrete step and any failing test.
   Do not open a pull request for review yet.
   An unfinished package with a good note is fine; a lost one is not.
7. Interfaces from package 03 (`src/core/model.ts`, `src/shared/messages.ts`,
   `schemas/notes.schema.json`) change only together with an entry in
   `docs/decisions.md` and an update of every user in the same pull request.

Status lives only in the package files. Do not add a second list.

## Commits and pull requests

The user merges without squashing, so every commit lands on `main` as it is.

- One commit is one logical change with a message that says why. `npm run check`
  passes at every commit.
- **Refactoring and features go into separate pull requests.** If a package needs
  existing code restructured, do that first on `wp-NN-refactor-topic`, without any
  change in behaviour. The feature branch builds on it, and its pull request names
  the refactoring it depends on. After the refactoring is merged, rebase the
  feature branch onto `main`.
- Only the feature pull request sets the package to `done`.
- Tidy the branch before asking for review: fold "work in progress" and "fix typo"
  commits into the commit they belong to. Rewriting your own feature branch with
  `git push --force-with-lease` is fine until the review starts. After that, add
  commits instead. Never rewrite `main`.

## Commands

```sh
eval "$(fnm env --shell zsh)" && fnm use   # needed in each new shell if node is missing
npm run check       # types, tests, build
npm run package     # check, production build, .vsix
npm run dev         # the viewer in a plain browser page, without VS Code
node --test test/formats.test.ts           # one test file
node scripts/vscode-check.mjs pictures file.stl   # opens models in the real VS Code, takes pictures
node scripts/make-fixtures.mjs             # recreate the test models
node scripts/kernel-check.mjs file.step    # what the STEP kernel reads, with times
```

The browser tests use the first installed browser of Chrome, Edge and Brave that has
version 128 or newer. `VICINITY_BROWSER=<path>` chooses another Chromium browser.

## Conventions

- Node 24 runs the TypeScript tests directly. So: relative imports end in `.ts`,
  types use `import type`, and there are no enums, namespaces or parameter
  properties.
- `src/core` and `src/shared` never import `vscode` or browser APIs. They also
  run in the parse worker and in the MCP server.
- Tabs for indentation, single quotes, `#private` fields.
- A failure is shown to the user with a reason. Nothing is dropped silently.
- Test geometry has known dimensions; tests compare against those, not against
  earlier output.
- The repository is public: no personal data, tokens or local paths. Commits use
  the GitHub no-reply address set in the repository-local git configuration.
- Record every deviation from the plan in `docs/decisions.md`.
