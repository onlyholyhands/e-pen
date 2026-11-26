const path = require('path')
const http = require('http')
const { spawn } = require('child_process')
const { WORKER_PORT } = require('./constants')
const WindowManager = require('./src/window-manager')
const typingEngine = require('./src/typing-engine')

// --- Worker bridge: HTTP server for save-file I/O (kept outside Electron IPC) ---
// In dev the bridge runs in its own child process; when packaged, the Electron
// binary can't re-launch with a script path, so the bridge runs in-process.
let workerProcess = null
let workerServer = null

async function startWorkerBridge(isPackaged, savesDir) {
  process.env.SAVES_WORKER_PORT = String(WORKER_PORT)
  process.env.SAVES_DIR = savesDir

  if (isPackaged) {
    const { server } = require('./worker-saves')
    workerServer = server
    return
  }

  return new Promise((resolve, reject) => {
    const worker = spawn(process.execPath, [path.join(__dirname, 'worker-saves.js')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SAVES_WORKER_PORT: String(WORKER_PORT), SAVES_DIR: savesDir }
    })
 
    worker.stdout.on('data', d => console.log('[worker]', d.toString().trim()))
    worker.stderr.on('data', d => console.error('[worker]', d.toString().trim()))
    worker.on('error', reject)
    worker.on('exit', code => {
      console.log(`[worker] exited with code ${code}`)
      workerProcess = null
    })
 
    // Wait for the worker to be ready by polling /ping
    const poll = setInterval(async () => {
      try {
        const res = await httpGet('/ping')
        if (res?.ok) {
          clearInterval(poll)
          workerProcess = worker
          resolve()
        }
      } catch (_) { /* still starting */ }
    }, 100)
  })
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${WORKER_PORT}${urlPath}`, res => {
      let body = ''
      res.on('data', c => body += c)
      res.on('end', () => {
        try { resolve(JSON.parse(body)) } catch { resolve(null) }
      })
    })
    req.on('error', reject)
  })
}

// --- Electron app ---
function tryElectron() {
  try {
    const mod = require('electron')
    if (mod?.app) return mod
  } catch (_) { /* not running under Electron yet */ }
  return null
}

async function bootstrap() {
  let electron
  try {
    // Poll up to 6 seconds for Electron APIs (handles non-standard require hook timing)
    for (let i = 0; i < 60; i++) {
      const mod = tryElectron()
      if (mod?.app && mod?.BrowserWindow) { electron = mod; break }
      await new Promise(r => setTimeout(r, 100))
    }
  } catch (_) { /* timed out */ }

  if (!electron) {
    console.error('[main] Electron not available — exiting')
    process.exit(1)
  }

  const { app, BrowserWindow, globalShortcut, clipboard, ipcMain, Tray, Menu, nativeImage, systemPreferences } = electron

  // Resolve saves dir for dev (source tree) vs packaged (userData)
  const isPackaged = app.isPackaged
  const savesDir = isPackaged
    ? path.join(app.getPath('userData'), 'saves')
    : path.join(__dirname, 'saves')

  // Start the worker bridge first (plain Node HTTP server)
  try {
    await startWorkerBridge(isPackaged, savesDir)
    console.log(`[main] Worker bridge ready on port ${WORKER_PORT}`)
  } catch (err) {
    console.error('[main] Worker bridge failed:', err.message)
  }

  let tray = null
  let currentTrayState = 'Idle'
  let webTargetWindow = null
  let activeShortcuts = {
    toggle: 'Control+Shift+T',
    stop: 'Control+Shift+X'
  }

  function createTrayIcon() {
    const zlib = require('zlib')
    const size = 18
    const raw = Buffer.alloc((size * 4 + 1) * size)

    const isMac = process.platform === 'darwin'
    const setPx = (x, y, a = 255) => {
      if (x < 0 || x >= size || y < 0 || y >= size) return
      const idx = y * (size * 4 + 1) + 1 + x * 4
      // Template image on macOS uses black; Windows/Linux taskbar uses brand orange for light/dark visibility
      raw[idx] = isMac ? 0 : 240
      raw[idx + 1] = isMac ? 0 : 104
      raw[idx + 2] = isMac ? 0 : 42
      raw[idx + 3] = a
    }

    // Crisp 18x18 diagonal pen nib icon (black + alpha for macOS template image)
    const pixels = [
      [13, 2], [14, 2], [12, 3], [13, 3], [14, 3], [15, 3],
      [11, 4], [12, 4], [14, 4], [15, 4], [10, 5], [11, 5], [13, 5], [14, 5],
      [9, 6], [10, 6], [12, 6], [13, 6], [8, 7], [9, 7], [11, 7], [12, 7],
      [7, 8], [8, 8], [10, 8], [11, 8], [6, 9], [7, 9], [9, 9], [10, 9],
      [5, 10], [6, 10], [8, 10], [9, 10], [4, 11], [5, 11], [7, 11], [8, 11],
      [3, 12], [4, 12], [6, 12], [7, 12], [3, 13], [4, 13], [5, 13], [6, 13],
      [2, 14], [3, 14], [4, 14], [2, 15], [3, 15]
    ]
    for (const [x, y] of pixels) setPx(x, y, 255)

    const crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[n] = c >>> 0
    }
    const crc32 = (buf) => {
      let c = 0xffffffff
      for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
    const chunk = (type, data) => {
      const len = Buffer.alloc(4)
      len.writeUInt32BE(data.length, 0)
      const typeBuf = Buffer.from(type, 'ascii')
      const crcBuf = Buffer.alloc(4)
      crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
      return Buffer.concat([len, typeBuf, data, crcBuf])
    }

    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(size, 0)
    ihdr.writeUInt32BE(size, 4)
    ihdr[8] = 8  // bit depth
    ihdr[9] = 6  // RGBA
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))
    ])

    const img = nativeImage.createFromBuffer(png)
    if (process.platform === 'darwin') {
      img.setTemplateImage(true)
    }
    return img
  }

  app.whenReady().then(() => {
    const win = new BrowserWindow({
      width: 1200,
      height: 900,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    win.loadFile('index.html')

    function updateTrayMenu(stateText = currentTrayState) {
      currentTrayState = stateText
      if (!tray) return
      const isBusy = typingEngine.isBusy()
      const isPaused = typingEngine.isPaused()
      const toggleLabel = isPaused ? 'Resume Typing' : (isBusy ? 'Pause Typing' : 'Type into App')

      const menu = Menu.buildFromTemplate([
        { label: `C-PEN · ${stateText}`, enabled: false },
        { type: 'separator' },
        {
          label: 'Show C-PEN',
          click: () => {
            if (win.isDestroyed()) return
            if (win.isMinimized()) win.restore()
            win.show()
            win.focus()
          }
        },
        {
          label: toggleLabel,
          click: () => triggerToggleTyping()
        },
        {
          label: 'Stop Typing',
          enabled: isBusy,
          click: () => typingEngine.abort()
        },
        { type: 'separator' },
        { label: 'Quit C-PEN', click: () => app.quit() }
      ])
      tray.setContextMenu(menu)
    }

    try {
      tray = new Tray(createTrayIcon())
      tray.setToolTip('C-PEN')
      updateTrayMenu('Idle')
    } catch (err) {
      console.error('[tray] Failed to create tray icon:', err.message)
    }

    function sendTypingHooks() {
      return {
        onProgress: (progressData) => {
          if (!win.isDestroyed()) {
            win.webContents.send('typing-progress', progressData)
          }
        },
        onStatus: (statusData) => {
          if (statusData?.state === 'TYPING' || statusData?.state === 'RESUMED') {
            updateTrayMenu('Typing')
          } else if (statusData?.state === 'PAUSED') {
            updateTrayMenu('Paused')
          } else {
            updateTrayMenu('Idle')
          }
          if (!win.isDestroyed()) {
            win.webContents.send('typing-status', statusData)
          }
        }
      }
    }

    async function triggerToggleTyping() {
      try {
        if (typingEngine.isPaused()) {
          await typingEngine.resume()
          return
        }
        if (typingEngine.isBusy()) {
          typingEngine.pause()
          return
        }
        if (win.isDestroyed()) return
        const editorData = await win.webContents.executeJavaScript(`
          (() => {
            if (!window.quill) return null;
            const sel = window.quill.getSelection();
            if (sel && sel.length > 0) {
              return { text: window.quill.getText(sel.index, sel.length), offset: sel.index };
            }
            return { text: window.quill.getText(), offset: 0 };
          })()
        `)
        const hasEditorText = Boolean(editorData?.text && editorData.text.trim())
        const targetText = hasEditorText ? editorData.text : clipboard.readText()
        const selectionOffset = hasEditorText ? (editorData.offset || 0) : 0
        if (!targetText || !targetText.trim()) {
          console.log('[hotkey] No text to type')
          return
        }

        const selectedTarget = await win.webContents.executeJavaScript('window.__selectedTargetApp || null')
        const useWebTarget = selectedTarget?.type === 'web-target' && webTargetWindow && !webTargetWindow.isDestroyed()
        typingEngine.startTyping({
          text: targetText,
          target: selectedTarget,
          webContents: useWebTarget ? webTargetWindow.webContents : null,
          selectionOffset,
          ...sendTypingHooks()
        })
      } catch (err) {
        console.error('[hotkey] error:', err)
      }
    }

    function registerHotkeys(nextShortcuts) {
      if (nextShortcuts && typeof nextShortcuts === 'object') {
        if (typeof nextShortcuts.toggle === 'string' && nextShortcuts.toggle.trim()) {
          activeShortcuts.toggle = nextShortcuts.toggle.trim()
        }
        if (typeof nextShortcuts.stop === 'string' && nextShortcuts.stop.trim()) {
          activeShortcuts.stop = nextShortcuts.stop.trim()
        }
      }

      globalShortcut.unregisterAll()
      const registered = { toggle: false, stop: false }

      if (activeShortcuts.toggle) {
        try {
          registered.toggle = globalShortcut.register(activeShortcuts.toggle, triggerToggleTyping)
        } catch (err) {
          console.error('[hotkey] Failed to register toggle shortcut:', err.message)
        }
      }

      if (activeShortcuts.stop && activeShortcuts.stop !== activeShortcuts.toggle) {
        try {
          registered.stop = globalShortcut.register(activeShortcuts.stop, () => {
            if (typingEngine.isBusy()) typingEngine.abort()
          })
        } catch (err) {
          console.error('[hotkey] Failed to register stop shortcut:', err.message)
        }
      }

      return { success: true, shortcuts: activeShortcuts, registered }
    }

    // --- IPC Handlers for Target App Detection & Focus Guard Typing ---
    ipcMain.handle('get-running-apps', async () => {
      return await WindowManager.listOpenWindows(process.pid)
    })

    ipcMain.handle('get-active-app', async () => {
      return await WindowManager.getActiveWindow()
    })

    ipcMain.handle('start-targeted-typing', async (_event, { text, target, delayMs, selectionOffset = 0 }) => {
      if (!text || typeof text !== 'string') {
        return { success: false, error: 'No text provided' }
      }

      const useWebTarget = target?.type === 'web-target'
      if (useWebTarget && (!webTargetWindow || webTargetWindow.isDestroyed())) {
        return { success: false, error: 'Isolated web target window is not open.' }
      }

      typingEngine.startTyping({
        text,
        target,
        webContents: useWebTarget ? webTargetWindow.webContents : null,
        delayMs,
        selectionOffset,
        ...sendTypingHooks()
      })

      return { success: true }
    })

    function getWebTargetInfo() {
      if (!webTargetWindow || webTargetWindow.isDestroyed()) {
        return { open: false, url: '', title: '' }
      }
      return {
        open: true,
        url: webTargetWindow.webContents.getURL(),
        title: webTargetWindow.getTitle() || 'Isolated Web Target'
      }
    }

    function notifyWebTargetUpdated() {
      if (!win.isDestroyed()) {
        win.webContents.send('web-target-updated', getWebTargetInfo())
      }
    }

    ipcMain.handle('get-web-target-status', () => {
      return getWebTargetInfo()
    })

    ipcMain.handle('open-web-target', async (_event, rawUrl) => {
      let targetUrl = String(rawUrl || '').trim()
      if (!targetUrl) return { success: false, error: 'URL is required' }
      if (!/^https?:\/\//i.test(targetUrl)) {
        targetUrl = `https://${targetUrl}`
      }
      try {
        new URL(targetUrl)
      } catch (_) {
        return { success: false, error: 'Invalid URL' }
      }

      if (!webTargetWindow || webTargetWindow.isDestroyed()) {
        webTargetWindow = new BrowserWindow({
          width: 1100,
          height: 760,
          title: 'C-PEN Web Target',
          webPreferences: {
            partition: 'persist:cpen-web-target',
            contextIsolation: true,
            nodeIntegration: false
          }
        })
        webTargetWindow.on('page-title-updated', notifyWebTargetUpdated)
        webTargetWindow.webContents.on('did-finish-load', notifyWebTargetUpdated)
        webTargetWindow.on('closed', () => {
          webTargetWindow = null
          notifyWebTargetUpdated()
        })
      }

      await webTargetWindow.loadURL(targetUrl)
      webTargetWindow.show()
      notifyWebTargetUpdated()
      return { success: true, ...getWebTargetInfo() }
    })

    ipcMain.handle('set-typing-speed', (_event, delayMs) => {
      const applied = typingEngine.setTypingSpeed(delayMs)
      return { success: true, delayMs: applied }
    })

    ipcMain.handle('pause-typing', () => {
      return { success: typingEngine.pause() }
    })

    ipcMain.handle('resume-typing', async () => {
      const ok = await typingEngine.resume()
      return { success: ok }
    })

    ipcMain.handle('cancel-typing', () => {
      typingEngine.abort()
      return { success: true }
    })

    ipcMain.handle('update-hotkeys', (_event, shortcuts) => {
      return registerHotkeys(shortcuts)
    })

    ipcMain.handle('check-accessibility', () => {
      if (process.platform === 'darwin') {
        return {
          platform: 'darwin',
          trusted: systemPreferences.isTrustedAccessibilityClient(false)
        }
      }
      return { platform: process.platform, trusted: true }
    })

    ipcMain.handle('request-accessibility', () => {
      if (process.platform === 'darwin') {
        const trusted = systemPreferences.isTrustedAccessibilityClient(true)
        return { platform: 'darwin', trusted }
      }
      return { platform: process.platform, trusted: true }
    })

    registerHotkeys(activeShortcuts)
  })

  app.on('will-quit', () => {
    try { globalShortcut.unregisterAll() } catch (_) { /* noop */ }
    if (workerProcess) workerProcess.kill('SIGTERM')
    if (workerServer) workerServer.close()
  })
}

bootstrap()
