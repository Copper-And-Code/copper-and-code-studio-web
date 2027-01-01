# Copper and Code Studio Web

**Copper and Code Studio Web** — the visual GUI builder for MicroPython and LVGL, in the browser.

Formerly LVGL MPY Studio Web.

The [Copper and Code Studio](https://github.com/Copper-And-Code/copper-and-code-studio) IDE in the browser:
page designer, code editor, simulator, board over Web Serial and publishing a game for the web.
It runs alongside the desktop IDE and does not replace it.

> **Status: release
> [0.10.2](https://github.com/Copper-And-Code/copper-and-code-studio-web/releases/tag/v0.10.2)
> (2027-01-01), at upstream `v0.10.2`, whose number it takes; the first was 0.9.2.** The designer, the code editor, the simulator, the board
> over Web Serial (with LVGL or without), the web version of a game, offline use and the Italian translation are there;
> [`docs/status.md`](docs/status.md) says, feature by feature, what is done against the desktop
> IDE and what was tested how. Real boards have been tried from the test bench, not yet by a
> person in a browser.

- Site: <https://copper-and-code.github.io/copper-and-code-studio-web/>
- Copper and Code, the IDE, the boards and their firmware:
  <https://copper-and-code.github.io/copper-and-code/>
- Upstream: the desktop IDE is a git submodule in `upstream/`, pinned to a tag. Its Python core
  runs in the browser through Pyodide, unchanged.

## Browsers

Current Chrome, Edge, Firefox and Safari. The board, through Web Serial, works only in Chromium
browsers: Chrome and Edge on the PC, and Chromebooks.

After the first visit the IDE works offline, and the browser can install it as an app. A new
version is shown in a banner under the menus, with Update now; one downloaded in an earlier visit
is taken when the IDE opens, if no other tab of the IDE is open.

## Languages

English and Italian: Settings → Language. Without a choice, the browser's language decides. The
Italian is upstream's own catalogue, `translations/it.json`.

## Development

```bash
git clone --recurse-submodules https://github.com/Copper-And-Code/copper-and-code-studio-web.git
cd copper-and-code-studio-web
pnpm install
pnpm dev          # http://localhost:5173/copper-and-code-studio-web/
pnpm lint && pnpm typecheck && pnpm test
pnpm goldens      # upstream on the host, Python 3.11 or later
pnpm test:py      # upstream in Pyodide: goldens, audit, upstream's own tests
pnpm exec playwright install --with-deps chromium firefox webkit
pnpm e2e          # Chromium, Firefox and WebKit
pnpm coverage     # which lines of src/ the three suites run, file by file
```

Node 22.12 or later, and pnpm, at the version in `package.json`.

## Documents

- [`docs/status.md`](docs/status.md): parity with the desktop IDE
- [`docs/architecture.md`](docs/architecture.md): how the pieces fit
- [`docs/decisions.md`](docs/decisions.md): decisions and why
- [`docs/upstream-requests.md`](docs/upstream-requests.md): changes proposed to the desktop IDE
- [`docs/capture.md`](docs/capture.md): the capture mode, for programs that record the IDE
- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to report a bug and propose a change;
  [`SECURITY.md`](SECURITY.md): how to report a vulnerability;
  [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## Licence

The IDE is GPL-3.0-or-later, as upstream, whose core it runs: see [`LICENSE`](LICENSE). What
the IDE generates for its users (generated code, a game's web folder, the runtime files) keeps
upstream's MIT terms, as described in `upstream/LICENSING.md`. Third-party components are listed
in [`THIRD_PARTY.md`](THIRD_PARTY.md).

Built on [omnipython-lvgl](https://github.com/PyDevices/omnipython-lvgl) by PyDevices (contributor:
[#6](https://github.com/PyDevices/omnipython-lvgl/pull/6),
[#58](https://github.com/PyDevices/omnipython-lvgl/pull/58),
[#60](https://github.com/PyDevices/omnipython-lvgl/pull/60)).

Copper and Code Studio Web is a personal project. Its author works at STMicroelectronics, which
makes the chips of some of the boards it supports; the project is not part of that work and uses
public documentation only. It is not sponsored or endorsed by ST or by any other manufacturer of
the boards and chips named here; their names only identify the hardware.

It is not affiliated with or endorsed by MicroPython, LVGL or PyDevices, whose names belong to
their owners.
