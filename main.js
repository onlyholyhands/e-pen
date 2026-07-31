const path = require('path')
const http = require('http')
const { spawn } = require('child_process')
const { keyboard } = require('@nut-tree-fork/nut-js')
const { WORKER_PORT } = require('./constants')

keyboard.config.autoDelayMs = 120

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
      env: { ...process.env, SAVES_WORKER_PORT: String(WORKER_PORT), SAVES_DIR: savesDir }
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

// --- Hotkey: type the editor content into the currently focused application ---
async function typeText(text) {
  for (const char of text) await keyboard.type(char)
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

  const { app, BrowserWindow, globalShortcut, clipboard } = electron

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

    globalShortcut.register('Control+Shift+T', async () => {
      console.log('[hotkey] triggered')
      try {
        const text = await win.webContents.executeJavaScript('window.quill ? window.quill.getText() : null')
        if (text && text.trim()) {
          await new Promise(r => setTimeout(r, 1000))
          await typeText(text)
        } else {
          const ct = clipboard.readText()
          if (ct) { await new Promise(r => setTimeout(r, 1000)); await typeText(ct) }
        }
      } catch (err) {
        console.error('[hotkey] error:', err)
        const ct = clipboard.readText()
        if (ct) { await new Promise(r => setTimeout(r, 1000)); await typeText(ct) }
      }
    })
  })

  app.on('will-quit', () => {
    try { globalShortcut.unregisterAll() } catch (_) { /* noop */ }
    if (workerProcess) workerProcess.kill('SIGTERM')
    if (workerServer) workerServer.close()
  })
}

bootstrap()
