// Apply persisted theme immediately before anything renders to prevent styling flashes
const savedTheme = localStorage.getItem('theme')
if (savedTheme === 'dark') {
  document.body.classList.add('dark-theme')
}

// Initialize the Quill editor (quill.js is loaded before this module runs, so the global exists)
window.quill = new Quill('#chat-input', { theme: 'snow' })

document.addEventListener('DOMContentLoaded', () => {
  // Initialize Lucide Icons
  if (typeof lucide !== 'undefined') lucide.createIcons()

  // Theme Toggle Logic
  const themeBtn = document.getElementById('theme-toggle')
  if (themeBtn) {
    const icon = themeBtn.querySelector('i')

    // Sync button icon state with active theme on load
    if (icon) {
      icon.setAttribute('data-lucide', document.body.classList.contains('dark-theme') ? 'sun' : 'moon')
      if (typeof lucide !== 'undefined') lucide.createIcons()
    }

    themeBtn.addEventListener('click', () => {
      document.body.classList.toggle('dark-theme')
      const isDark = document.body.classList.contains('dark-theme')
      localStorage.setItem('theme', isDark ? 'dark' : 'light')

      const icon = themeBtn.querySelector('i')
      if (icon) {
        icon.setAttribute('data-lucide', isDark ? 'sun' : 'moon')
        if (typeof lucide !== 'undefined') lucide.createIcons()
      }
    })
  }

  // Tab Switching Logic
  const tabs = document.querySelectorAll('.tab-btn')
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'))
      tab.classList.add('active')
    })
  })

  // Live refresh via worker SSE events (no native IPC needed)
  if (window.electronAPI?._setRefreshListener) {
    window.electronAPI._setRefreshListener(() => {
      loadAndRenderSaves()
    })
  }

  // Save Button — saves the Quill delta (dedup/overwrite handled by the worker)
  const saveBtn = document.getElementById('save-btn')
  const sendBtn = document.getElementById('save-item')
  let currentSaveUuid = null // tracks which save is loaded in the editor

  async function handleSave() {
    if (!window.quill) {
      console.warn('Quill editor not available')
      return
    }
    const delta = window.quill.getContents()
    try {
      const result = await window.electronAPI.saveContent(delta, currentSaveUuid)
      if (result.success) {
        showSaveFeedback(result.updated ? 'Updated' : 'Saved')
        await loadAndRenderSaves()
        await refreshActiveCard()
      } else {
        console.error('Save failed:', result.error)
      }
    } catch (err) {
      console.error('Save error:', err)
    }
  }

  function showSaveFeedback(label) {
    if (!sendBtn) return
    const originalHTML = sendBtn.innerHTML
    sendBtn.innerHTML = `<span class="save-feedback">${label}</span>`
    sendBtn.classList.add('is-busy')
    setTimeout(() => {
      sendBtn.innerHTML = originalHTML
      sendBtn.classList.remove('is-busy')
      if (typeof lucide !== 'undefined') lucide.createIcons()
    }, 1200)
  }

  saveBtn?.addEventListener('click', handleSave)
  sendBtn?.addEventListener('click', handleSave)

  // Render saved drafts inside the showcase cards-grid
  async function loadAndRenderSaves() {
    const container = document.getElementById('saved-items-grid')
    if (!container || !window.electronAPI?.getSaves) return

    try {
      const result = await window.electronAPI.getSaves()
      const saves = result.saves || []

      container.innerHTML = ''

      if (saves.length === 0) {
        container.innerHTML = '<p class="saved-items-empty">No saved drafts yet. Start typing and click the send button to save.</p>'
        return
      }

      saves.forEach(save => {
        const card = document.createElement('div')
        card.className = 'showcase-card'
        card.setAttribute('data-uuid', save.uuid)
        card.setAttribute('data-hash', save.hash)

        const preview = save.preview || '(empty content)'
        const date = formatDate(save.lastModified)
        const charCount = save.charCount || 0

        card.innerHTML = `
          <div class="card-icon-container">
            <i data-lucide="file-text"></i>
          </div>
          <div class="card-content">
            <h3 class="card-title">${escapeHtml(preview.slice(0, 60)) || 'Untitled Draft'}</h3>
            <p class="card-desc">${escapeHtml(preview)}</p>
            <div class="saved-item-meta">
              <span class="saved-item-date">${date}</span>
              <span class="char-count">${charCount} chars</span>
            </div>
          </div>
          <button class="saved-item-delete" title="Delete" aria-label="Delete saved draft">&times;</button>
        `

        // Click on card (not delete) loads it into the editor
        card.addEventListener('click', async (e) => {
          if (e.target.closest('.saved-item-delete')) return
          await loadSaveIntoEditor(save.uuid)
        })

        const deleteBtn = card.querySelector('.saved-item-delete')
        deleteBtn.addEventListener('click', async (e) => {
          e.stopPropagation()
          const uuid = card.dataset.uuid
          try {
            await window.electronAPI.deleteSave(uuid)
            if (currentSaveUuid === uuid) currentSaveUuid = null
          } catch (err) {
            console.error('Delete failed:', err)
            return
          }
          card.classList.add('is-removing')
          setTimeout(() => {
            card.remove()
            const remaining = container.querySelectorAll('.showcase-card').length
            if (remaining === 0) {
              container.innerHTML = '<p class="saved-items-empty">No saved drafts yet. Start typing and click the send button to save.</p>'
            }
          }, 200)
        })

        container.appendChild(card)
      })
      if (typeof lucide !== 'undefined') lucide.createIcons()
    } catch (err) {
      console.error('Failed to load saves:', err)
    }
  }

  async function loadSaveIntoEditor(uuid) {
    if (!window.electronAPI?.loadSave) return
    try {
      const result = await window.electronAPI.loadSave(uuid)
      if (result.success && window.quill) {
        window.quill.setContents(result.delta)
        currentSaveUuid = uuid
        window.quill.focus()
        await refreshActiveCard()
        // Scroll editor into view
        document.querySelector('.chat-composer')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    } catch (err) {
      console.error('Failed to load save:', err)
    }
  }

  async function refreshActiveCard() {
    if (!window.quill || !window.electronAPI?.getSaves) return
    try {
      const currentHash = await hashDelta(window.quill.getContents())
      document.querySelectorAll('.showcase-card').forEach(card => {
        card.classList.toggle('active', card.getAttribute('data-hash') === currentHash)
      })
    } catch (_) { /* silent */ }
  }

  // Listen for Quill changes to update the active card highlight
  window.quill?.on('text-change', () => {
    refreshActiveCard()
  })

  // Resources Popover Toggle
  const resourcesBtn = document.getElementById('widget-resources-btn')
  const resourcesDropdown = document.getElementById('resources-dropdown')

  if (resourcesBtn && resourcesDropdown) {
    resourcesBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      const willOpen = resourcesDropdown.classList.toggle('hidden')
      resourcesBtn.setAttribute('aria-expanded', String(!willOpen))
    })

    // Close dropdown when clicking outside
    document.addEventListener('click', (event) => {
      if (!resourcesDropdown.contains(event.target) && event.target !== resourcesBtn) {
        resourcesDropdown.classList.add('hidden')
        resourcesBtn.setAttribute('aria-expanded', 'false')
      }
    })
  }

  // Initial load of saved drafts on page ready
  loadAndRenderSaves()
})

// --- Helpers ---

function formatDate(isoString) {
  if (!isoString) return ''
  try {
    const date = new Date(isoString)
    const now = new Date()

    // If today, show time
    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
    // If this week, show day name
    const weekAgo = new Date(now)
    weekAgo.setDate(weekAgo.getDate() - 7)
    if (date >= weekAgo) {
      return date.toLocaleDateString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
    }
    // Otherwise show date
    return date.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
    })
  } catch (_) {
    return isoString
  }
}

async function hashDelta(delta) {
  // SHA-256 via SubtleCrypto (renderer context)
  try {
    const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(delta)))
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('')
  } catch (_) {
    // Fallback: simple string hash
    let hash = 0
    const str = JSON.stringify(delta)
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i)
      hash |= 0
    }
    return Math.abs(hash).toString(16)
  }
}

function escapeHtml(text) {
  const div = document.createElement('div')
  div.textContent = text
  return div.innerHTML
}
