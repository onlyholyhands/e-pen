/**
 * Customizable global hotkeys popover (Start/Pause/Resume & Stop).
 */

const DEFAULT_HOTKEYS = {
  toggle: 'Control+Shift+T',
  stop: 'Control+Shift+X'
}

function eventToAccelerator(e) {
  const parts = []
  if (e.metaKey) parts.push('Command')
  if (e.ctrlKey) parts.push('Control')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')

  const key = e.key
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(key)) return null

  const normalizedKey = key.length === 1 ? key.toUpperCase() : key
  if (parts.length === 0) return null
  parts.push(normalizedKey)
  return parts.join('+')
}

export function initHotkeysUI({ onNotice }) {
  const btn = document.getElementById('shortcuts-btn')
  const dropdown = document.getElementById('shortcuts-dropdown')
  const toggleInput = document.getElementById('hotkey-toggle-input')
  const stopInput = document.getElementById('hotkey-stop-input')
  const resetBtn = document.getElementById('shortcuts-reset-btn')

  let shortcuts = { ...DEFAULT_HOTKEYS }
  try {
    const saved = JSON.parse(localStorage.getItem('cpenHotkeys') || 'null')
    if (saved && typeof saved === 'object') {
      if (saved.toggle) shortcuts.toggle = saved.toggle
      if (saved.stop) shortcuts.stop = saved.stop
    }
  } catch (_) { /* noop */ }

  function syncInputs() {
    if (toggleInput) toggleInput.value = shortcuts.toggle
    if (stopInput) stopInput.value = shortcuts.stop
  }

  async function applyShortcuts() {
    localStorage.setItem('cpenHotkeys', JSON.stringify(shortcuts))
    syncInputs()
    const res = await window.electronAPI?.updateHotkeys?.(shortcuts)
    if (res?.registered && (!res.registered.toggle || !res.registered.stop)) {
      onNotice?.('One or more shortcuts could not be registered.', 'error')
    }
  }

  function bindCaptureInput(inputEl, field) {
    if (!inputEl) return
    inputEl.addEventListener('keydown', async (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        dropdown?.classList.add('hidden')
        return
      }
      const accel = eventToAccelerator(e)
      if (!accel) return
      shortcuts[field] = accel
      await applyShortcuts()
      onNotice?.(`Updated shortcut to ${accel}`, 'success')
    })
  }

  bindCaptureInput(toggleInput, 'toggle')
  bindCaptureInput(stopInput, 'stop')

  resetBtn?.addEventListener('click', async () => {
    shortcuts = { ...DEFAULT_HOTKEYS }
    await applyShortcuts()
    onNotice?.('Shortcuts reset to defaults', 'info')
  })

  btn?.addEventListener('click', (e) => {
    e.stopPropagation()
    const isHidden = dropdown.classList.toggle('hidden')
    btn.setAttribute('aria-expanded', String(!isHidden))
  })

  document.addEventListener('click', (e) => {
    if (dropdown && !dropdown.contains(e.target) && !btn?.contains(e.target)) {
      dropdown.classList.add('hidden')
      btn?.setAttribute('aria-expanded', 'false')
    }
  })

  syncInputs()
  window.electronAPI?.updateHotkeys?.(shortcuts)
}
