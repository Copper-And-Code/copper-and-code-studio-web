# Contributing to Copper and Code Studio Web

Thank you for your interest. This is a personal project, kept by one person: answers may take some
days, and not every proposal will be taken.

This repository is the IDE in the browser. Its Python core is the desktop IDE,
[Copper and Code Studio](https://github.com/Copper-And-Code/copper-and-code-studio), which runs
here unchanged from the submodule in `upstream/`. A change to the generated code, the project
file, the examples or the board profiles belongs there, not here.

## Reporting a bug

Open an issue with the **Bug** template. Say:

- the version: **Help → About Copper and Code Studio** names the upstream release the site runs;
- the browser and its version, and the operating system;
- whether the IDE was opened from the site or installed as an app;
- what you did, what you expected and what happened, with the text of any error (the browser's
  console too, if you can open it);
- if the bug needs a project, the smallest `project.json` that shows it.

A problem with a board (the connection over Web Serial, the upload, Install Firmware) goes in the
**Board** template, with the board's name and what `import os; os.uname()` prints on it. Problems
of the firmware itself belong to
[copper-and-code-mcu-boards](https://github.com/Copper-And-Code/copper-and-code-mcu-boards) or
[copper-and-code-linux-boards](https://github.com/Copper-And-Code/copper-and-code-linux-boards).

A security problem is not reported in an issue: see [SECURITY.md](SECURITY.md).

## Building and testing

The [Development](README.md#development) section of the README has the commands: Node, pnpm, the
submodule, the dev server and the test suites. Before a pull request:

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm goldens && pnpm test:py
pnpm e2e
```

The suites must pass, and a change in behaviour comes with a test. The CI runs lint, typecheck,
the unit tests and the Pyodide tests once, and the end-to-end tests on Chromium, Firefox and
WebKit each.

## Pull requests

- One change per pull request, with a description of what it changes and why.
- Code, comments, commit messages and documents in English. A text of the interface goes in
  `src/i18n/it-web.json` in Italian too, if you can; if not, say so and it will be done.
- What you write in a document is what you checked: a claim that was not verified stays out, or
  says that it was not verified. [`docs/status.md`](docs/status.md) marks a feature only as far
  as a test or a person has verified it.
- Never edit `upstream/`: it is the desktop IDE at a tag.
- The IDE is GPL-3.0-or-later, and what it generates for its users keeps upstream's MIT terms
  ([Licence](README.md#licence)): a contribution is accepted under GPL-3.0-or-later.

## Contributions written with an AI assistant

They are welcome. Say so in the pull request, with the tool you used, and read and test what you
submit as if you had written it yourself: you answer for it.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
