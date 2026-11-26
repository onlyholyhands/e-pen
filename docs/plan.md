# Implementation Plan: Target App Detection, Window Activation & Focus Guard Typing

This document specifies the technical design, architecture, and implementation plan for adding **Running Application Detection**, **Programmatic Window Focus**, and **Active Focus Guard (Auto-Pause / Resume)** to C-PEN.

---

## 1. Goal Description

Currently, C-PEN types text into whatever window happens to have OS focus when triggered via `Ctrl+Shift+T`. If the user accidentally clicks another window, or if a popup appears, C-PEN continues typing blind keystrokes into the wrong application.

### Objectives
1. **Application Enumeration**: Detect all running, visible desktop applications and present them in a "Target App" dropdown selector in the composer UI.
2. **Programmatic Window Activation**: When the user initiates typing, C-PEN automatically brings the selected target application to the foreground and restores it if minimized.
3. **Focus Guard (Auto-Pause & Resume)**:
   - While typing character-by-character, C-PEN continuously monitors the active/foreground window.
   - If the target application loses focus (user alt-tabs, clicks away, or a modal takes focus), C-PEN **instantly pauses typing**.
   - When the user switches back to the target application, C-PEN **automatically resumes typing** from the exact character where it stopped.
4. **Typing Status Banner & Controls**:
   - Live HUD/banner in the C-PEN UI showing progress (`Typing: 45% - 120/250 chars`), `Paused (Focus lost on Notepad)`, and `Completed`.
   - Emergency cancellation via `Escape` key or UI "Cancel" button.

---

## 2. Architecture & Workflow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as C-PEN Renderer (DOM)
    participant Preload as Preload API Bridge
    participant Main as Electron Main Process
    participant WinMgr as Window Manager (Win32 API)
    participant Nut as Keyboard Engine (nut.js)
    participant Target as Target App (e.g. Notepad)

    User->>UI: Selects "Notepad" from Target App Dropdown
    User->>UI: Clicks "Type into App" (or presses Hotkey)
    UI->>Preload: startTargetedTyping(text, targetPidOrHwnd)
    Preload->>Main: IPC start-typing
    Main->>WinMgr: focusWindow(targetHwnd)
    WinMgr->>Target: SetForegroundWindow & ShowWindow(SW_RESTORE)
    Target-->>Main: Window is in foreground
    
    loop For each character in text
        Main->>WinMgr: getForegroundWindow()
        alt Foreground window == Target App
            Main->>Nut: keyboard.type(char)
            Main-->>UI: IPC typing-progress (index / total)
        else Foreground window != Target App (Focus Lost!)
            Main-->>UI: IPC typing-status (PAUSED, "Focus lost on Notepad")
            Note over Main,Target: Polling every 100ms until Target App is active again...
            User->>Target: Clicks back into Notepad
            Target-->>Main: Target App is active again!
            Main-->>UI: IPC typing-status (RESUMED)
            Main->>Nut: Resumes typing next char
        end
    end
    Main-->>UI: IPC typing-status (COMPLETED)
```

---

## 3. User Review Required

> [!IMPORTANT]
> **Windows Platform Dependency**: Window enumeration and foreground focus switching use Windows Win32 APIs (`user32.dll` via PowerShell or native Windows helper). This matches C-PEN's existing Windows requirement (`@nut-tree-fork/nut-js` targeting Windows).
>
> **Emergency Kill Key**: Pressing `Escape` while typing is running will immediately abort the typing queue to ensure the user always retains full control.

---

## 4. Proposed Changes

### Component 1: Windows Window Management Module (`src/window-manager.js`)

#### [NEW] `src/window-manager.js`
A dedicated helper module running in the Node.js / Electron main process providing:
- `listOpenWindows()`: Queries visible top-level windows with non-empty titles (excluding C-PEN itself, hidden background tasks, and system overlays).
- `focusWindow(hwnd)`: Restores window if minimized and invokes `SetForegroundWindow` to bring it to the front.
- `getActiveWindow()`: Returns the HWND and PID of the currently active foreground window with ultra-low latency.

```javascript
// Outline of src/window-manager.js
const { execFile, execSync } = require('child_process');

class WindowManager {
  // Lists running windows with titles and HWNDs
  async listWindows(excludePid) { ... }

  // Brings a specific HWND to the foreground
  async focusWindow(hwnd) { ... }

  // Ultra-fast check of current active foreground window
  getActiveWindowHwnd() { ... }
}
```

---

### Component 2: Focus Guard Typing Engine (`src/typing-engine.js` & `main.js`)

#### [NEW] `src/typing-engine.js`
Manages the state machine for active typing sessions:
- **States**: `IDLE`, `TYPING`, `PAUSED`, `ABORTED`, `COMPLETED`.
- Loops through characters with configurable delay (default `20ms`).
- Before each keystroke:
  - Calls `windowManager.getActiveWindowHwnd()`.
  - If mismatch: transitions to `PAUSED`, notifies renderer with progress and target title, enters a 100ms polling wait until the target window is reactivated.
  - If match: transitions back to `TYPING` and types the character.
- Listens for `abort()` signals (triggered by `Escape` or stop button).

#### [MODIFY] `main.js`
- Registers IPC handlers:
  - `get-running-apps`: Returns the list of visible applications.
  - `start-targeted-typing`: Begins the Focus Guard typing session.
  - `cancel-typing`: Aborts the active session.
- Registers global shortcut for `Escape` during active typing to abort immediately.
- Updates the existing `Ctrl+Shift+T` shortcut to trigger targeted typing if a target is selected, or active window typing if set to "Current Focused Window".

---

### Component 3: Preload Bridge (`preload.js`)

#### [MODIFY] `preload.js`
Expose the new window management and typing control methods safely on `window.electronAPI`:
- `window.electronAPI.getRunningApps()`
- `window.electronAPI.startTargetedTyping(text, target)`
- `window.electronAPI.cancelTyping()`
- `window.electronAPI.onTypingStatus(callback)`
- `window.electronAPI.onTypingProgress(callback)`

---

### Component 4: UI & Styling (`index.html`, `src/renderer.js`, `src/style.css`)

#### [MODIFY] `index.html`
- Replace the mock "Content Type" button with an interactive **"Target App Selector"** dropdown in the composer action bar:
  - Shows `[ 🖥️ Target App: Active Window ▼ ]` or `[ 📝 Notepad (Untitled) ▼ ]`.
  - Dropdown displays list of detected apps with a "Refresh List" button.
- Add a **Typing Status HUD / Banner**:
  - Displays progress bar, character count, current state badge (`🟢 Typing`, `🟡 Paused: Focus lost on [App]`, `🔴 Aborted`, `✅ Finished`), and a "Stop" button.

#### [MODIFY] `src/renderer.js`
- Populate the Target App dropdown on load and when the dropdown is clicked.
- Connect "Send / Type" button and hotkeys to initiate targeted typing.
- Listen for typing status and progress events to update the HUD banner dynamically.

#### [MODIFY] `src/style.css`
- Add styles for the Target App dropdown, app icon badges, and the live Typing Status HUD banner (with dark/light theme support).

---

## 5. Verification Plan

### Automated / Syntax Verification
- Run `node -c main.js`, `node -c src/window-manager.js`, `node -c src/typing-engine.js` to ensure syntax validity.
- Test window enumeration script output and verify JSON parsing.

### Manual Verification
1. **Target App Selection**:
   - Open Notepad, VS Code, and Chrome.
   - Open C-PEN and verify the Target App dropdown lists all open windows with correct titles.
2. **Auto-Focus & Typing**:
   - Write a draft in C-PEN, select "Notepad", and click "Type into App".
   - Verify C-PEN automatically focuses Notepad and starts typing the draft.
3. **Focus Guard (Pause on Alt-Tab)**:
   - While typing is halfway through in Notepad, Alt-Tab or click another window (e.g. Chrome).
   - Verify C-PEN immediately pauses typing (no characters leak into Chrome).
   - Verify C-PEN UI shows `🟡 Paused — Click Notepad to resume`.
4. **Auto-Resume**:
   - Click back into Notepad.
   - Verify C-PEN resumes typing from the exact character it stopped at until 100% complete.
5. **Emergency Cancellation**:
   - Start typing a long text and press `Escape` or click "Stop".
   - Verify typing halts immediately and returns to `IDLE`.
