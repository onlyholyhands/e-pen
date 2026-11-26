import { applySavedTheme, initThemeToggle } from './ui/theme.js'
import { initTargetPicker } from './ui/target-picker.js'
import { initTypingHud } from './ui/typing-hud.js'
import { createDraftsSidebar } from './ui/drafts-sidebar.js'
import { initHotkeysUI } from './ui/hotkeys.js'

applySavedTheme()

window.quill = new Quill('#chat-input', {
  theme: 'snow',
  placeholder: 'Write or paste text to save and type into any application...'
})

document.addEventListener('DOMContentLoaded', () => {
  if (typeof lucide !== 'undefined') lucide.createIcons()

  initThemeToggle(document.getElementById('theme-toggle'))
  initTargetPicker()

  const saveBtn = document.getElementById('save-btn')
  const clearBtn = document.getElementById('clear-btn')
  const newDraftBtn = document.getElementById('new-draft-btn')
  const sidebarToggleBtn = document.getElementById('sidebar-toggle-btn')
  const appShell = document.getElementById('app-shell')
  const editorStatsEl = document.getElementById('editor-stats')
  const editorNoticeEl = document.getElementById('editor-notice')
  const searchInput = document.getElementById('drafts-search')

  let currentSaveUuid = null
  let noticeTimer = null

  function showNotice(message, type = 'info') {
    if (!editorNoticeEl) return
    if (noticeTimer) clearTimeout(noticeTimer)
    editorNoticeEl.textContent = message
    editorNoticeEl.className = `editor-notice is-visible is-${type}`
    noticeTimer = setTimeout(() => {
      editorNoticeEl.className = 'editor-notice'
      editorNoticeEl.textContent = ''
    }, 2400)
  }

  function updateStats() {
    if (!editorStatsEl || !window.quill) return
    const raw = window.quill.getText()
    const trimmed = raw.replace(/\n$/, '')
    const chars = trimmed.length
    const words = trimmed.trim() ? trimmed.trim().split(/\s+/).length : 0
    const sel = window.quill.getSelection?.()
    if (sel && sel.length > 0) {
      editorStatsEl.textContent = `${sel.length} selected · ${chars} chars · ${words} words`
    } else {
      editorStatsEl.textContent = `${chars} chars · ${words} words`
    }
  }

  const sidebar = createDraftsSidebar({
    onSelectSave: async (uuid) => {
      if (!window.electronAPI?.loadSave) return
      try {
        const result = await window.electronAPI.loadSave(uuid)
        if (result.success && window.quill) {
          window.quill.setContents(result.delta)
          currentSaveUuid = uuid
          window.quill.focus()
          updateStats()
          await sidebar.syncActiveByDelta(window.quill.getContents())
        }
      } catch (err) {
        console.error('Failed to load save:', err)
        showNotice('Failed to load draft.', 'error')
      }
    },
    onDeleteCurrent: (deletedUuid) => {
      if (currentSaveUuid === deletedUuid) {
        currentSaveUuid = null
      }
    }
  })

  async function handleSave() {
    if (!window.quill) return
    const text = window.quill.getText().trim()
    if (!text) {
      showNotice('Cannot save an empty draft.', 'error')
      return
    }
    const delta = window.quill.getContents()
    try {
      const result = await window.electronAPI.saveContent(delta, currentSaveUuid)
      if (result.success) {
        if (result.uuid) currentSaveUuid = result.uuid
        showNotice(result.updated ? 'Draft updated' : 'Draft saved', 'success')
        await sidebar.load()
        await sidebar.syncActiveByDelta(delta)
      } else {
        showNotice(result.error || 'Save failed.', 'error')
      }
    } catch (err) {
      console.error('Save error:', err)
      showNotice('Could not save draft.', 'error')
    }
  }

  function resetEditor() {
    if (!window.quill) return
    window.quill.setText('')
    currentSaveUuid = null
    updateStats()
    sidebar.syncActiveByDelta(window.quill.getContents())
    window.quill.focus()
  }

  saveBtn?.addEventListener('click', handleSave)
  clearBtn?.addEventListener('click', resetEditor)
  newDraftBtn?.addEventListener('click', resetEditor)

  sidebarToggleBtn?.addEventListener('click', () => {
    appShell?.classList.toggle('sidebar-collapsed')
  })

  // Keyboard shortcuts: Cmd/Ctrl+S to save, Cmd/Ctrl+/ to focus search
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      handleSave()
    } else if (mod && e.key === '/') {
      e.preventDefault()
      appShell?.classList.remove('sidebar-collapsed')
      searchInput?.focus()
    }
  })

  initTypingHud({
    getEditorText: () => (window.quill ? window.quill.getText() : ''),
    onNotice: showNotice
  })

  initHotkeysUI({ onNotice: showNotice })

  const accessBanner = document.getElementById('accessibility-banner')
  const accessGrantBtn = document.getElementById('accessibility-grant-btn')
  const accessRecheckBtn = document.getElementById('accessibility-recheck-btn')

  async function refreshAccessibilityStatus() {
    if (!accessBanner || !window.electronAPI?.checkAccessibility) return
    try {
      const res = await window.electronAPI.checkAccessibility()
      accessBanner.classList.toggle('hidden', Boolean(res?.trusted))
    } catch (_) { /* noop */ }
  }

  accessGrantBtn?.addEventListener('click', async () => {
    try {
      const res = await window.electronAPI?.requestAccessibility?.()
      accessBanner?.classList.toggle('hidden', Boolean(res?.trusted))
    } catch (_) { /* noop */ }
  })

  accessRecheckBtn?.addEventListener('click', refreshAccessibilityStatus)

  window.quill?.on('text-change', () => {
    updateStats()
    sidebar.syncActiveByDelta(window.quill.getContents())
  })

  window.quill?.on('selection-change', () => {
    updateStats()
  })

  window.electronAPI?._setRefreshListener?.(() => {
    sidebar.load()
  })

  updateStats()
  sidebar.load()
  refreshAccessibilityStatus()
})
