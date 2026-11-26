import { escapeHtml, formatDate, hashDelta } from './utils.js'

/**
 * Left drafts sidebar: lists saved drafts, filters via search, loads & deletes items.
 */
export function createDraftsSidebar({ onSelectSave, onDeleteCurrent }) {
  const listEl = document.getElementById('drafts-list')
  const countEl = document.getElementById('drafts-count')
  const searchInput = document.getElementById('drafts-search')

  let allSaves = []
  let activeHash = ''

  function render() {
    if (!listEl) return
    const query = (searchInput?.value || '').trim().toLowerCase()
    const filtered = query
      ? allSaves.filter(s => (s.preview || '').toLowerCase().includes(query))
      : allSaves

    if (countEl) {
      countEl.textContent = String(allSaves.length)
    }

    listEl.innerHTML = ''

    if (allSaves.length === 0) {
      listEl.innerHTML = `
        <div class="drafts-empty">
          <p class="drafts-empty-title">No saved drafts</p>
          <p class="drafts-empty-desc">Write in the editor and press Save Draft to store reusable snippets.</p>
        </div>
      `
      return
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="drafts-empty">
          <p class="drafts-empty-title">No matching drafts</p>
          <p class="drafts-empty-desc">Try a different search term.</p>
        </div>
      `
      return
    }

    filtered.forEach(save => {
      const row = document.createElement('div')
      row.className = 'draft-row'
      if (activeHash && save.hash === activeHash) {
        row.classList.add('active')
      }
      row.dataset.uuid = save.uuid
      row.dataset.hash = save.hash

      const preview = (save.preview || '').trim() || 'Untitled draft'
      const firstLine = preview.split('\n')[0].slice(0, 48)
      const date = formatDate(save.lastModified)
      const charCount = save.charCount || 0

      row.innerHTML = `
        <div class="draft-row-main">
          <div class="draft-row-title">${escapeHtml(firstLine)}</div>
          <div class="draft-row-preview">${escapeHtml(preview.slice(0, 90))}</div>
          <div class="draft-row-meta">
            <span>${escapeHtml(date)}</span>
            <span>${charCount} chars</span>
          </div>
        </div>
        <button type="button" class="draft-row-delete" title="Delete draft" aria-label="Delete draft">
          <i data-lucide="trash-2"></i>
        </button>
      `

      row.addEventListener('click', async (e) => {
        if (e.target.closest('.draft-row-delete')) return
        await onSelectSave(save.uuid)
      })

      const deleteBtn = row.querySelector('.draft-row-delete')
      deleteBtn.addEventListener('click', async (e) => {
        e.stopPropagation()
        try {
          await window.electronAPI.deleteSave(save.uuid)
          onDeleteCurrent?.(save.uuid)
          row.classList.add('is-removing')
          setTimeout(() => {
            allSaves = allSaves.filter(item => item.uuid !== save.uuid)
            render()
          }, 160)
        } catch (err) {
          console.error('Delete failed:', err)
        }
      })

      listEl.appendChild(row)
    })

    if (typeof lucide !== 'undefined') lucide.createIcons()
  }

  async function load() {
    if (!window.electronAPI?.getSaves) return
    try {
      const result = await window.electronAPI.getSaves()
      allSaves = Array.isArray(result?.saves) ? result.saves : []
      render()
    } catch (err) {
      console.error('Failed to load saves:', err)
    }
  }

  async function syncActiveByDelta(delta) {
    try {
      activeHash = await hashDelta(delta)
      listEl?.querySelectorAll('.draft-row').forEach(row => {
        row.classList.toggle('active', row.dataset.hash === activeHash)
      })
    } catch (_) { /* noop */ }
  }

  searchInput?.addEventListener('input', render)

  return { load, syncActiveByDelta }
}
