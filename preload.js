// Preload: expose save/load/getSaves via fetch → worker HTTP bridge,
// and expose window detection + Focus Guard typing via Electron IPC.

const { ipcRenderer, contextBridge } = require('electron')

const WORKER_PORT = Number(process.env.SAVES_WORKER_PORT) || 42085
const BASE_URL = `http://127.0.0.1:${WORKER_PORT}`

function httpPost(url, body) {
  return fetch(`${BASE_URL}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(r => r.json())
}

function httpGet(url) {
  return fetch(`${BASE_URL}${url}`).then(r => r.json())
}

const API = {
  // --- Save file I/O (Worker HTTP Bridge) ---
  saveContent: (delta, uuid) => httpPost('/save', uuid ? { delta, uuid } : { delta }),
  getSaves: () => httpGet('/saves'),
  loadSave: (uuid) => httpPost('/load', { uuid }),
  deleteSave: (uuid) => httpPost('/delete', { uuid }),

  // Live refresh hook: registers a callback fired on worker 'saves-updated' SSE events.
  _setRefreshListener: (cb) => {
    const es = new EventSource(`${BASE_URL}/events`)
    es.addEventListener('saves-updated', (e) => {
      try { cb(JSON.parse(e.data)) } catch (_) { /* noop */ }
    })
    window.addEventListener('unload', () => es.close())
    return () => es.close()
  },

  // --- Window Detection & Focus Guard Targeted Typing ---
  getRunningApps: () => ipcRenderer.invoke('get-running-apps'),
  getActiveApp: () => ipcRenderer.invoke('get-active-app'),
  startTargetedTyping: (text, target, delayMs, selectionOffset = 0) =>
    ipcRenderer.invoke('start-targeted-typing', { text, target, delayMs, selectionOffset }),
  setTypingSpeed: (delayMs) => ipcRenderer.invoke('set-typing-speed', delayMs),
  pauseTyping: () => ipcRenderer.invoke('pause-typing'),
  resumeTyping: () => ipcRenderer.invoke('resume-typing'),
  cancelTyping: () => ipcRenderer.invoke('cancel-typing'),
  updateHotkeys: (shortcuts) => ipcRenderer.invoke('update-hotkeys', shortcuts),
  checkAccessibility: () => ipcRenderer.invoke('check-accessibility'),
  requestAccessibility: () => ipcRenderer.invoke('request-accessibility'),

  // --- Isolated Web Target Window (Background Keystroke Isolation) ---
  openWebTarget: (url) => ipcRenderer.invoke('open-web-target', url),
  getWebTargetStatus: () => ipcRenderer.invoke('get-web-target-status'),
  onWebTargetUpdated: (cb) => {
    const handler = (_e, data) => {
      try { cb(data) } catch (err) { console.error(err) }
    }
    ipcRenderer.on('web-target-updated', handler)
    return () => ipcRenderer.removeListener('web-target-updated', handler)
  },

  onTypingStatus: (cb) => {
    const handler = (_e, data) => {
      try { cb(data) } catch (err) { console.error(err) }
    }
    ipcRenderer.on('typing-status', handler)
    return () => ipcRenderer.removeListener('typing-status', handler)
  },

  onTypingProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data) } catch (err) { console.error(err) }
    }
    ipcRenderer.on('typing-progress', handler)
    return () => ipcRenderer.removeListener('typing-progress', handler)
  }
}

if (contextBridge) {
  contextBridge.exposeInMainWorld('electronAPI', API)
  console.log('[preload] electronAPI exposed successfully')
} else {
  window.electronAPI = API
}
