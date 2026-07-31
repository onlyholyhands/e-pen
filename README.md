# C-PEN

Desktop rich-text capture built with Electron + Quill. Write a draft in the built-in editor, then press **Ctrl+Shift+T** to type that text into whichever application is currently focused (via `@nut-tree-fork/nut-js` keyboard simulation). If the editor is empty, the shortcut types the current clipboard contents instead.

Drafts are saved as Quill Delta JSON and listed in the app's card grid; they can be re-loaded into the editor, updated, and deleted.

## Features

- Quill rich-text editor (snow theme)
- Global `Ctrl+Shift+T` hotkey types editor content into any focused app
- Clipboard fallback when the editor is empty
- Auto-saved drafts with hash-based dedup (updating a loaded draft overwrites it)
- Live grid refresh via SSE (no native IPC required)
- Light/dark theme toggle (persisted in `localStorage`)
- Fully offline: Lucide icons, Outfit font, and Quill are vendored locally — no CDNs

## Requirements

- Node.js 18+ (Electron 42)
- Windows (keyboard simulation targets Windows via libnut-win32)

## Getting Started

```bash
npm install
npm start        # dev mode (nodemon + electron)
```

## Building

```bash
npm run build    # NSIS installer + portable exe (electron-builder)
```

Output lands in `dist/`:

- `dist/C-PEN Setup <version>.exe` — installer
- `dist/C-PEN <version>.exe` — portable executable

## How It Works

Three-process Electron layout:

- **main.js** — Main process. Creates the `BrowserWindow` (1200×900, `contextIsolation: true`, `nodeIntegration: false`), registers the `Ctrl+Shift+T` global shortcut, and feeds characters to nut-js's keyboard.
- **worker-saves.js** — Small HTTP server (`127.0.0.1:42085`) that handles all save-file I/O (`/save`, `/load`, `/saves`, `/delete`, `/events` SSE). In dev it runs as a separate child process; in the packaged app it runs in-process (the packaged Electron binary cannot re-launch with a script path).
- **preload.js** — Exposes `window.electronAPI` (save/load/list/delete + live refresh hook) over `fetch` to the worker bridge.
- **renderer.js** — DOM logic: theme toggle, tabs, save wiring, card grid rendering, resources popover.
- **index.html** — Single-page UI combining the Quill editor, Lucide icons, and the card grid.

### Data location

| Mode      | Saves directory                              |
| --------- | -------------------------------------------- |
| Dev       | `<repo>/saves/`                              |
| Packaged  | `%APPDATA%\C-PEN\saves` (writable userData)  |

## Security

- `contextIsolation: true`, `nodeIntegration: false`
- Strict Content-Security-Policy meta tag (`default-src 'self'`)
- No remote scripts, styles, or fonts at runtime

## License

ISC
