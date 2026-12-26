# Vault Galaksi (İkinci Beyin)

An Electron desktop app that turns an [Obsidian](https://obsidian.md) vault into a 3D galaxy centred on a black hole, and lets you read and edit the notes right inside it. Every note is a page, every `##` heading is a star, and every folder is a coloured cluster.

*The interface is in Turkish.*

![The galaxy home screen: a black hole at the centre with note groups orbiting it](docs/screenshots/galaxy.png)

> Screenshots were captured in browser development mode with the sample starter vault from `sablon/` (12 pages) and, for the second image, synthetic data. They are not from a personal vault.

![A denser galaxy with ~170 synthetic pages linked by constellation lines](docs/screenshots/galaxy-dense.png)

The notes workspace, with the file tree on the left and backlinks on the right:

![Notes workspace showing a Markdown note in the editor, the file tree and the backlinks panel](docs/screenshots/notes-workspace.jpg)

## Features

- **3D galaxy view** built with three.js: a volumetric black hole with gravitational lensing, stars for note sections, constellation lines for links between notes, comets, parallax background and HTML labels. Zoom, focus a group or page, pause, and a low-power mode.
- **Notes workspace** (lazy-loaded): file tree, tabs, full-text search, tags, bookmarks, backlinks, outline, command palette and a daily-note shortcut.
- **Editor** based on CodeMirror 6 with Markdown highlighting, plus a sanitized reading view (markdown-it + DOMPurify).
- **Safe file layer** (`electron/kasa.js`):
  - path traversal and symlink escapes are rejected;
  - writes are atomic and byte-exact, and use a SHA-256 check so an external edit is never silently overwritten (conflict instead);
  - a recovery version is stored before every overwrite, rename or delete;
  - deleting always goes to the system trash, never a permanent delete;
  - selected paths can be protected as read-only.
- **Live updates:** the vault is watched with `fs.watch` and the graph is rebuilt a couple of seconds after changes settle.
- **Works offline:** no CDN; the font is bundled locally.
- **Windows one-click installer** (`KUR-WINDOWS.bat`) that installs Node.js and Python if needed, finds your Obsidian vaults, optionally adds a starter structure, and creates shortcuts.

## Tech stack

- Electron, three.js 0.187, CodeMirror 6, markdown-it, DOMPurify, Inter (variable font)
- Vanilla ES modules for the UI (no framework)
- Python 3 (standard library only) to build the graph from Markdown (`tools/build_graph.py`)
- esbuild to bundle the vendored CodeMirror and markdown packages
- Node's built-in test runner

## How it works

```mermaid
flowchart LR
    V[("Obsidian vault<br/>Markdown files")] -->|read only| P[build_graph.py]
    P --> G[graph.json]
    G --> S[three.js galaxy]
    G --> U[Panels and search]
    V <-->|"kasa.js: SHA-256 check,<br/>atomic write, recovery copy"| E[Notes workspace<br/>CodeMirror 6]
    V -->|fs.watch| P
```

The galaxy opens immediately from the last saved graph while a fresh one is built in the background.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` | Quick switcher: open a note |
| `Ctrl+P` | Command palette |
| `Ctrl+N` | New note |
| `Ctrl+Shift+F` | Search the vault |
| `Ctrl+E` | Toggle source / reading view |
| `Ctrl+S` | Save |
| `Ctrl+W` | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Alt+←` / `Alt+→` | Back / forward |
| `Ctrl+,` | Settings |

## Project structure

```
electron/   main process: app:// protocol, IPC, settings, vault file layer (kasa.js) + tests
tools/      build_graph.py (vault -> graph.json), bundle-vendor.mjs
js/scene/   three.js galaxy: stars, black hole, comets, labels
js/ui/      HUD, welcome panel, dashboard, pages drawer, detail panel
js/notes/   notes workspace: core, shell, panels, commands, editor, reading
css/        design tokens and component styles
vendor/     generated CodeMirror and markdown bundles
sablon/     optional starter notes added by the installer
windows/    installer and sample-note cleanup scripts
```

## Getting started

Requires Node.js 22+ and Python 3.

```bash
npm install
npm start          # opens the Electron app (on Windows, .\galaksi.ps1 does the same)
```

The app reads your vault path from its settings. For development, point it at a **copy** of a vault:

```powershell
$env:GALAKSI_VAULT="C:\path\to\vault-copy"
$env:GALAKSI_USERDATA="C:\path\to\userdata"
npm start
```

On Windows you can instead run `KUR-WINDOWS.bat` for a guided install into `%LOCALAPPDATA%\IkinciBeyin`.

### Try it in a browser (no Electron)

```bash
npm install
py -3 tools/build_graph.py sablon data/graph.json   # graph from the sample notes
py -3 -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765/
```

In the browser the notes workspace uses an in-memory mock vault. Component test pages live in `js/scene/_dev/test.html` and `js/notes/editor/_dev/test.html`.

### Environment variables

`GALAKSI_VAULT` (vault root), `GALAKSI_USERDATA` (profile folder), `GALAKSI_DEBUG=1` (end-to-end self-test; refuses to run on a real vault), `GALAKSI_KULLANICI` (display name used by the graph builder).

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Launch the Electron app |
| `npm test` | Run the vault file-layer and editor tests (`node --test`) |
| `npm run graph` | Build `data/graph.json` from the vault |
| `npm run vendor` | Rebuild the vendored CodeMirror and markdown bundles |

## Status

The app is under active development and primarily targeted at Windows. The vault file layer and the editor have unit tests (44 passing); the Electron UI itself is covered by a built-in end-to-end self-test and manual testing, not by a full UI test suite.

## License

[MIT](LICENSE). Bundled dependencies keep their own licenses.
