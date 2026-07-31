const http = require('http')
const path = require('path')
const crypto = require('crypto')
const fs = require('fs').promises

const SAVES_DIR = process.env.SAVES_DIR || path.join(__dirname, 'saves')
const IPC_PORT = Number(process.env.SAVES_WORKER_PORT) || 42085

async function ensureSavesDir() {
  await fs.mkdir(SAVES_DIR, { recursive: true })
}

async function computeHash(delta) {
  return crypto.createHash('sha256').update(JSON.stringify(delta)).digest('hex')
}

async function extractPlainText(delta) {
  return (delta.ops || []).filter(op => typeof op.insert === 'string').map(op => op.insert).join('')
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(obj))
}

function readBody(req) {
  return new Promise(resolve => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks))) } catch { resolve(null) }
    })
    req.on('error', () => resolve(null))
  })
}

function broadcast(event, data) {
  for (const client of (global._sseClients || [])) {
    try { client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) } catch (_) { /* client gone */ }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${IPC_PORT}`)

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' })
    res.end()
    return
  }

  // Ping/health
  if (url.pathname === '/ping' && req.method === 'GET') {
    return json(res, 200, { ok: true })
  }

  // Save Quill delta with dedup — if body.uuid provided, overwrite that file directly
  if (url.pathname === '/save' && req.method === 'POST') {
    const body = await readBody(req)
    const delta = body?.delta
    if (!delta) return json(res, 400, { success: false, error: 'No delta provided' })

    await ensureSavesDir()
    const hash = await computeHash(delta)
    const now = new Date().toISOString()
    const payload = JSON.stringify({ delta, hash, createdAt: now, lastModified: now }, null, 2)

    // If caller provided a uuid, overwrite that specific file (tracked-edit flow)
    const targetUuid = body?.uuid
    if (targetUuid) {
      const targetPath = path.join(SAVES_DIR, `${targetUuid}.json`)
      let existingCreatedAt = now
      try {
        const existing = await fs.readFile(targetPath, 'utf-8')
        existingCreatedAt = JSON.parse(existing).createdAt || now
      } catch (_) { /* new save */ }
      const updatedPayload = JSON.stringify({ delta, hash, createdAt: existingCreatedAt, lastModified: now }, null, 2)
      await fs.writeFile(targetPath, updatedPayload)
      broadcast('saves-updated', { uuid: targetUuid, updated: true })
      return json(res, 200, { success: true, uuid: targetUuid, updated: true })
    }

    // Otherwise dedup by hash
    const files = await fs.readdir(SAVES_DIR)
    let matchedFile = null
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const content = await fs.readFile(path.join(SAVES_DIR, file), 'utf-8')
        if (JSON.parse(content).hash === hash) { matchedFile = file; break }
      } catch (_) { continue }
    }

    if (matchedFile) {
      const uuid = matchedFile.replace('.json', '')
      await fs.writeFile(path.join(SAVES_DIR, matchedFile), payload)
      broadcast('saves-updated', { uuid, updated: true })
      return json(res, 200, { success: true, uuid, updated: true })
    } else {
      const uuid = crypto.randomUUID()
      await fs.writeFile(path.join(SAVES_DIR, `${uuid}.json`), payload)
      broadcast('saves-updated', { uuid, updated: false })
      return json(res, 200, { success: true, uuid, updated: false })
    }
  }

  // List all saves
  if (url.pathname === '/saves' && req.method === 'GET') {
    await ensureSavesDir()
    const files = (await fs.readdir(SAVES_DIR).catch(() => []))
    const saves = []
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const raw = await fs.readFile(path.join(SAVES_DIR, file), 'utf-8')
        const data = JSON.parse(raw)
        const pt = await extractPlainText(data.delta || {})
        saves.push({
          uuid: file.replace('.json', ''),
          hash: data.hash,
          createdAt: data.createdAt,
          lastModified: data.lastModified,
          preview: pt.trim().slice(0, 120),
          charCount: pt.trim().length
        })
      } catch (_) { continue }
    }
    saves.sort((a, b) => new Date(b.lastModified) - new Date(a.lastModified))
    return json(res, 200, { success: true, saves })
  }

  // Load a specific save
  if (url.pathname === '/load' && req.method === 'POST') {
    const body = await readBody(req)
    const { uuid } = body || {}
    if (!uuid) return json(res, 400, { success: false, error: 'No uuid' })
    try {
      const raw = await fs.readFile(path.join(SAVES_DIR, `${uuid}.json`), 'utf-8')
      const d = JSON.parse(raw)
      return json(res, 200, { success: true, delta: d.delta, createdAt: d.createdAt, lastModified: d.lastModified })
    } catch (err) {
      return json(res, 404, { success: false, error: err.message })
    }
  }

  // SSE for live saves-updated events
  if (url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    })
    ;(global._sseClients = global._sseClients || new Set()).add(res)
    const hb = setInterval(() => { try { res.write(':\n\n') } catch (_) { cleanup() } }, 15000)
    const cleanup = () => { clearInterval(hb); global._sseClients?.delete(res) }
    req.on('close', cleanup)
    return
  }

  // Delete a save
  if (url.pathname === '/delete' && req.method === 'POST') {
    const body = await readBody(req)
    const { uuid } = body || {}
    if (!uuid) return json(res, 400, { success: false, error: 'No uuid' })
    try {
      await fs.unlink(path.join(SAVES_DIR, `${uuid}.json`))
      broadcast('saves-updated', { uuid, deleted: true })
      return json(res, 200, { success: true })
    } catch (err) {
      return json(res, 404, { success: false, error: err.message })
    }
  }

  json(res, 404, { error: 'not found' })
})

server.listen(IPC_PORT, '127.0.0.1', () => {
  console.log(`[worker-saves] HTTP IPC listening on 127.0.0.1:${IPC_PORT}`)
})

server.on('error', err => {
  console.error('[worker-saves] Server error:', err.message)
  process.exit(1)
})

module.exports = { server }
