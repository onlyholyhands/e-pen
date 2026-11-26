# C-PEN

Desktop rich-text capture and automated keystroke utility built with Electron + Quill. Write or save drafts in the built-in editor, then press **Ctrl+Shift+T** (or click **Type into App**) to type that text character-by-character into any running desktop application or an isolated background web target. If the editor is empty, the global shortcut types your current clipboard contents instead.

Drafts are saved as Quill Delta JSON in the collapsible left sidebar; they can be searched, re-loaded into the editor, updated, and deleted.

## Features

- **Two-Pane Desktop Workspace**: Collapsible drafts sidebar with live search (`⌘/` / `Ctrl+/`), full-width Quill Snow editor, and bottom status bar (`⌘S` / `Ctrl+S` to save).
- **Targeted Application Typing**: Enumerate running desktop windows and choose where to send typing, or leave on **Active Window**.
- **Isolated Web Target (Background Typing)**: Open any URL in a dedicated Electron `BrowserWindow` (`persist:cpen-web-target`) and send keystrokes via `webContents.sendInputEvent` without focusing the window or interfering with your physical keyboard.
- **Granular Focus Guard & Pause/Resume**: Tracks exact character position, highlights typed text live in the editor, pauses automatically if a native target window loses focus, and supports manual Pause/Resume from the editor or global hotkeys.
- **Typing Speed Control**: Live keystroke delay slider (`0ms` Max to `120ms` Slow) persisted in `localStorage`.
- **Customizable Global Hotkeys**: Configure **Type / Pause / Resume** (default `Control+Shift+T`) and **Stop Typing** (default `Control+Shift+X`) from the toolbar keyboard popover.
- **System Tray / Menu Bar Icon**: Quick access to status (`Idle` / `Typing` / `Paused`), Show Window, Type/Pause/Resume, Stop, and Quit.
- **macOS Accessibility Check**: Inline banner on macOS when Accessibility permission is not yet granted.
- **Offline-First**: Lucide icons, Outfit font, and Quill are vendored locally—no CDNs at runtime.

## Requirements

- Node.js 18+ (Electron 42)
- **Windows** (`libnut-win32` + `src/win-helper.exe`) or **macOS** (`libnut-darwin` + `osascript` `System Events`)

## Getting Started

> **Important:** `node_modules/` contains platform-specific Electron and `@nut-tree-fork/libnut` binaries. If you copy this repository between Windows and macOS, delete `node_modules/` and run `npm ci` on the target OS.

```bash
npm ci
npm start        # dev mode (nodemon + electron)
```

## Platform Differences & Limitations

| Area | Windows (`win32`) | macOS (`darwin`) |
| --- | --- | --- |
| **Window enumeration & focus** | Uses `src/win-helper.exe` (`list`, `focus`, `active`, `release_modifiers`). | Uses `osascript` (`System Events` JXA) for window listing, active window detection, and focusing. |
| **Permissions** | No special OS permissions required for standard desktop apps. | Requires **Accessibility** and **Automation (`System Events`)** permissions; C-PEN shows an inline banner if Accessibility is missing. |
| **Tray / Menu Bar icon** | Uses an orange 18×18 PNG icon for visibility on light and dark taskbars. | Uses a monochrome 18×18 template PNG (`setTemplateImage(true)`). |
| **Native OS typing (`nut-js`)** | Shares the OS foreground HID keyboard focus; Focus Guard pauses if you switch windows. | Shares the OS foreground HID keyboard focus; Focus Guard pauses if you switch windows. |
| **Isolated Web Target** | Fully supported via `webContents.sendInputEvent` in the background. | Fully supported via `webContents.sendInputEvent` in the background. |
| **Packaging (`npm run build`)** | Builds `nsis` installer + `portable` `.exe` in `dist/`. | `package.json` currently defines `win` build targets only; macOS runs via `npm start` unless a `mac` target is added. |

## Architecture

- **[main.js](main.js)** — Main process. Manages the `BrowserWindow`, `Tray`, customizable `globalShortcut`s, Accessibility IPC checks, `webTargetWindow`, and `worker-saves.js` (spawned with `ELECTRON_RUN_AS_NODE=1` in dev).
- **[worker-saves.js](worker-saves.js)** — Local HTTP server (`127.0.0.1:42085`) handling save-file I/O and `/events` SSE live refresh.
- **[preload.js](preload.js)** — Exposes `window.electronAPI` (`fetch` to worker bridge + Electron IPC for typing, hotkeys, accessibility, and web targets).
- **[src/typing-engine.js](src/typing-engine.js)** — Typing loop supporting both native `nut-js` (with throttled Focus Guard + adaptive chunking) and background `webContents.sendInputEvent`.
- **[src/window-manager.js](src/window-manager.js)** — Cross-platform window manager (`win-helper.exe` on Windows, `osascript` JXA on macOS).
- **[src/renderer.js](src/renderer.js) & `src/ui/`** — Decoupled ES modules for the drafts sidebar, target picker, typing HUD, hotkeys popover, theme toggle, and utilities.

### Data Location

| Mode | Saves directory |
| --- | --- |
| Dev | `<repo>/saves/` |
| Packaged | `app.getPath('userData')/saves` (`%APPDATA%\C-PEN\saves` on Windows) |

## Security

- `contextIsolation: true`, `nodeIntegration: false`
- Strict Content-Security-Policy (`default-src 'self'`)
- No remote scripts, styles, or fonts at runtime

## License

ISC
