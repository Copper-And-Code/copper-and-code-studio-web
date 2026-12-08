# Security

## Reporting a vulnerability

Report it in private, by email to **copper.e.code@gmail.com**, not in a public issue. Say what
is affected (the IDE, the page of `ha_panel.json` or a game's web version), the browser, the
version where there is one (**Help → About** in the IDE), and how to reproduce it. This is a
personal project kept by one person, and there is no bounty.

## What is in scope

- The IDE in the browser, as published at
  <https://copper-and-code.github.io/copper-and-code-studio-web/> and in this repository: what it reads from a project, a file or a link, what it keeps in the browser's
  storage, and its service worker.
- Its access to boards: Web Serial, WebUSB and the files written to a board's drive by Install
  Firmware.
- The page that writes Home Assistant Panel's `ha_panel.json`
  (<https://copper-and-code.github.io/copper-and-code-studio-web/ha-panel-file.html>).
- The web version of a game that the IDE makes for publishing.

## What is not

- The desktop IDE and the Python core that runs here unchanged (the generated code, the project
  file, the examples): it belongs to
  [copper-and-code-studio](https://github.com/Copper-And-Code/copper-and-code-studio); report it
  by email to copper.e.code@gmail.com all the same.
- The firmware of the boards: it belongs to
  [copper-and-code-mcu-boards](https://github.com/Copper-And-Code/copper-and-code-mcu-boards) or
  [copper-and-code-linux-boards](https://github.com/Copper-And-Code/copper-and-code-linux-boards);
  report it by email to copper.e.code@gmail.com all the same.
- Pyodide, MicroPython, LVGL, omnipython-lvgl, the browsers and the other projects this one uses:
  report to them.
- The code a user writes in a project.

## Supported versions

Only the latest release, which is the one the site serves. A fix goes into the next one.
