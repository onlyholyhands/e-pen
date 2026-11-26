import { escapeHtml } from './utils.js'

const HIGHLIGHT_NAME = 'cpen-typed'

function clearTypedHighlight() {
  if (typeof CSS !== 'undefined' && CSS.highlights) {
    CSS.highlights.delete(HIGHLIGHT_NAME)
  }
}

function highlightTypedProgress(startIndex, charIndex) {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return
  const quill = window.quill
  if (!quill || charIndex <= 0) {
    CSS.highlights.delete(HIGHLIGHT_NAME)
    return
  }

  try {
    const maxLen = Math.max(0, quill.getLength() - 1)
    const clampedStart = Math.max(0, Math.min(startIndex || 0, maxLen))
    const clampedEnd = Math.min(clampedStart + charIndex, maxLen)
    if (clampedEnd <= clampedStart) {
      CSS.highlights.delete(HIGHLIGHT_NAME)
      return
    }

    const [startLeaf, startOffset] = quill.getLeaf(clampedStart)
    const [endLeaf, endOffset] = quill.getLeaf(clampedEnd)
    if (!startLeaf?.domNode || !endLeaf?.domNode) return

    const range = document.createRange()
    if (startLeaf.domNode.nodeType === Node.TEXT_NODE) {
      range.setStart(startLeaf.domNode, Math.min(startOffset, startLeaf.domNode.length))
    } else {
      range.setStartBefore(startLeaf.domNode)
    }

    if (endLeaf.domNode.nodeType === Node.TEXT_NODE) {
      range.setEnd(endLeaf.domNode, Math.min(endOffset, endLeaf.domNode.length))
    } else {
      range.setEndAfter(endLeaf.domNode)
    }

    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range))
  } catch (_) {
    // Never interrupt typing on a highlight edge case
  }
}

/**
 * Focus Guard typing trigger, pause/resume controls, editor highlight, and live status HUD.
 */
export function initTypingHud({ getEditorText, onNotice }) {
  const typeBtn = document.getElementById('type-btn')
  const typingHud = document.getElementById('typing-hud')
  const typingHudState = document.getElementById('typing-hud-state')
  const typingHudTargetTitle = document.getElementById('typing-hud-target-title')
  const typingHudCount = document.getElementById('typing-hud-count')
  const typingHudProgressBar = document.getElementById('typing-hud-progress-bar')
  const typingHudMessage = document.getElementById('typing-hud-message')
  const typingHudPauseResumeBtn = document.getElementById('typing-hud-pause-resume')
  const typingHudStopBtn = document.getElementById('typing-hud-stop')
  const speedSlider = document.getElementById('typing-speed-slider')
  const speedValueEl = document.getElementById('typing-speed-value')

  const MAX_DELAY_MS = 120
  const savedDelay = Number(localStorage.getItem('typingDelayMs'))
  let currentDelayMs = Number.isFinite(savedDelay) ? Math.max(0, Math.min(MAX_DELAY_MS, savedDelay)) : 20

  function syncSpeedUI(delayMs) {
    if (speedSlider) {
      speedSlider.value = String(MAX_DELAY_MS - delayMs)
    }
    if (speedValueEl) {
      speedValueEl.textContent = delayMs === 0 ? 'Max' : `${delayMs}ms`
    }
  }

  syncSpeedUI(currentDelayMs)
  window.electronAPI?.setTypingSpeed?.(currentDelayMs)

  speedSlider?.addEventListener('input', () => {
    currentDelayMs = MAX_DELAY_MS - Number(speedSlider.value)
    localStorage.setItem('typingDelayMs', String(currentDelayMs))
    syncSpeedUI(currentDelayMs)
    window.electronAPI?.setTypingSpeed?.(currentDelayMs)
  })

  let hudHideTimeout = null
  let currentState = 'IDLE' // IDLE | TYPING | PAUSED
  let currentSelectionOffset = 0

  function syncActionButtons() {
    if (typeBtn) {
      const label = typeBtn.querySelector('span')
      const icon = typeBtn.querySelector('i')
      if (currentState === 'PAUSED') {
        if (label) label.textContent = 'Resume Typing'
        if (icon) icon.setAttribute('data-lucide', 'play')
        typeBtn.setAttribute('title', 'Resume typing from paused position')
      } else if (currentState === 'TYPING') {
        if (label) label.textContent = 'Pause Typing'
        if (icon) icon.setAttribute('data-lucide', 'pause')
        typeBtn.setAttribute('title', 'Pause typing')
      } else {
        if (label) label.textContent = 'Type into App'
        if (icon) icon.setAttribute('data-lucide', 'play')
        typeBtn.setAttribute('title', 'Type into target application (Ctrl+Shift+T)')
      }
    }

    if (typingHudPauseResumeBtn) {
      const label = typingHudPauseResumeBtn.querySelector('span')
      const icon = typingHudPauseResumeBtn.querySelector('i')
      if (currentState === 'PAUSED') {
        typingHudPauseResumeBtn.classList.add('is-resume')
        typingHudPauseResumeBtn.classList.remove('hidden')
        if (label) label.textContent = 'Resume'
        if (icon) icon.setAttribute('data-lucide', 'play')
      } else if (currentState === 'TYPING') {
        typingHudPauseResumeBtn.classList.remove('is-resume')
        typingHudPauseResumeBtn.classList.remove('hidden')
        if (label) label.textContent = 'Pause'
        if (icon) icon.setAttribute('data-lucide', 'pause')
      } else {
        typingHudPauseResumeBtn.classList.add('hidden')
      }
    }

    if (typeof lucide !== 'undefined') lucide.createIcons()
  }

  async function handlePrimaryTypeClick() {
    if (currentState === 'PAUSED') {
      await window.electronAPI?.resumeTyping?.()
      return
    }
    if (currentState === 'TYPING') {
      await window.electronAPI?.pauseTyping?.()
      return
    }

    let text = getEditorText()
    let selectionOffset = 0
    const sel = window.quill?.getSelection?.()
    if (sel && sel.length > 0) {
      text = window.quill.getText(sel.index, sel.length)
      selectionOffset = sel.index
    }

    if (!text || !text.trim()) {
      onNotice?.('Write or load a draft before typing.', 'error')
      return
    }

    try {
      currentSelectionOffset = selectionOffset
      clearTypedHighlight()
      await window.electronAPI.startTargetedTyping(text, window.__selectedTargetApp, currentDelayMs, selectionOffset)
    } catch (err) {
      console.error('Failed to start typing:', err)
      onNotice?.('Could not start typing into target app.', 'error')
    }
  }

  typeBtn?.addEventListener('click', handlePrimaryTypeClick)

  typingHudPauseResumeBtn?.addEventListener('click', async () => {
    if (currentState === 'PAUSED') {
      await window.electronAPI?.resumeTyping?.()
    } else if (currentState === 'TYPING') {
      await window.electronAPI?.pauseTyping?.()
    }
  })

  typingHudStopBtn?.addEventListener('click', async () => {
    try {
      await window.electronAPI.cancelTyping()
    } catch (err) {
      console.error('Cancel typing error:', err)
    }
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && typingHud && !typingHud.classList.contains('hidden')) {
      window.electronAPI?.cancelTyping()
    }
  })

  window.electronAPI?.onTypingProgress?.((data) => {
    if (typingHudProgressBar) {
      typingHudProgressBar.style.width = `${data.percent}%`
    }
    if (typingHudCount) {
      typingHudCount.textContent = `${data.charIndex} / ${data.totalChars}`
    }
    if (data.selectionOffset !== undefined) {
      currentSelectionOffset = data.selectionOffset
    }
    highlightTypedProgress(currentSelectionOffset, data.charIndex)
  })

  window.electronAPI?.onTypingStatus?.((data) => {
    if (!typingHud) return
    if (hudHideTimeout) clearTimeout(hudHideTimeout)
    typingHud.classList.remove('hidden')

    if (typingHudTargetTitle) {
      typingHudTargetTitle.textContent = data.targetTitle || 'Active Window'
    }

    if (data.charIndex !== undefined && data.totalChars !== undefined) {
      if (typingHudCount) {
        typingHudCount.textContent = `${data.charIndex} / ${data.totalChars}`
      }
      if (typingHudProgressBar && data.totalChars > 0) {
        typingHudProgressBar.style.width = `${Math.round((data.charIndex / data.totalChars) * 100)}%`
      }
    }

    const stateKey = String(data.state || '').toLowerCase()
    if (typingHudState) {
      typingHudState.className = `typing-hud-state state-${stateKey}`
    }

    switch (data.state) {
      case 'TYPING':
        currentState = 'TYPING'
        if (typingHudState) typingHudState.textContent = 'Typing'
        if (typingHudMessage) typingHudMessage.textContent = `Sending keystrokes to ${data.targetTitle || 'target window'}.`
        if (data.charIndex !== undefined) highlightTypedProgress(currentSelectionOffset, data.charIndex)
        break
      case 'PAUSED':
        currentState = 'PAUSED'
        if (typingHudState) typingHudState.textContent = 'Paused'
        if (typingHudMessage) {
          typingHudMessage.innerHTML = data.reason === 'manual'
            ? `Paused at character ${data.charIndex || 0}. Click Resume to continue in <strong>${escapeHtml(data.targetTitle || 'target window')}</strong>.`
            : `Focus lost on <strong>${escapeHtml(data.targetTitle || 'target window')}</strong> at character ${data.charIndex || 0}. Switch back or click Resume.`
        }
        if (data.charIndex !== undefined) highlightTypedProgress(currentSelectionOffset, data.charIndex)
        break
      case 'RESUMED':
        currentState = 'TYPING'
        if (typingHudState) typingHudState.textContent = 'Resumed'
        if (typingHudMessage) typingHudMessage.textContent = `Resumed from character ${data.charIndex || 0} in ${data.targetTitle || 'target window'}.`
        if (data.charIndex !== undefined) highlightTypedProgress(currentSelectionOffset, data.charIndex)
        break
      case 'COMPLETED':
        currentState = 'IDLE'
        if (typingHudState) typingHudState.textContent = 'Completed'
        if (typingHudProgressBar) typingHudProgressBar.style.width = '100%'
        if (typingHudMessage) typingHudMessage.textContent = 'Finished typing.'
        clearTypedHighlight()
        hudHideTimeout = setTimeout(() => typingHud.classList.add('hidden'), 2500)
        break
      case 'ABORTED':
        currentState = 'IDLE'
        if (typingHudState) typingHudState.textContent = 'Stopped'
        if (typingHudMessage) typingHudMessage.textContent = 'Typing cancelled.'
        clearTypedHighlight()
        hudHideTimeout = setTimeout(() => typingHud.classList.add('hidden'), 2000)
        break
      case 'ERROR':
        currentState = 'IDLE'
        if (typingHudState) typingHudState.textContent = 'Error'
        if (typingHudMessage) typingHudMessage.textContent = data.error || 'Typing failed.'
        clearTypedHighlight()
        hudHideTimeout = setTimeout(() => typingHud.classList.add('hidden'), 4000)
        break
    }

    syncActionButtons()
  })

  syncActionButtons()
}
