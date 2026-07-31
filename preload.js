// Preload: expose save/load/getSaves via fetch → worker HTTP bridge.
// Falls back gracefully if contextBridge isn't available.

const WORKER_PORT = Number(process.env.SAVES_WORKER_PORT) || 42085
const BASE_URL = `http://127.0.0.1:${WORKER_PORT}`

function getContextBridge() {
  try {
    const mod = require('electron')
    if (mod?.contextBridge) return mod.contextBridge
  } catch (_) { /* noop */ }
  return null
}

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
  }
}

const cb = getContextBridge()
if (cb) {
  cb.exposeInMainWorld('electronAPI', API)
  console.log('[preload] electronAPI exposed via worker bridge')
} else {
  // Poll then expose
  let tries = 0
  const tick = () => {
    const mod = require('electron')
    if (mod?.contextBridge && tries < 100) {
      mod.contextBridge.exposeInMainWorld('electronAPI', API)
      console.log('[preload] electronAPI exposed (delayed)')
      return
    }
    tries++
    if (tries < 100) setTimeout(tick, 60)
    else console.error('[preload] contextBridge never available')
  }
  tick()
}
