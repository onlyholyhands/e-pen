import { escapeHtml } from './utils.js'

/**
 * Target application dropdown picker (Native Windows + Isolated Web Target).
 * Keeps window.__selectedTargetApp in sync for main.js globalShortcut.
 */
export function initTargetPicker() {
  const targetAppBtn = document.getElementById('target-app-btn')
  const targetAppDropdown = document.getElementById('target-app-dropdown')
  const targetAppList = document.getElementById('target-app-list')
  const targetAppLabel = document.getElementById('target-app-label')
  const refreshAppsBtn = document.getElementById('refresh-apps-btn')
  const webTargetUrlInput = document.getElementById('web-target-url')
  const webTargetOpenBtn = document.getElementById('web-target-open-btn')

  window.__selectedTargetApp = null

  function selectTargetApp(app) {
    window.__selectedTargetApp = app
    if (targetAppLabel) {
      if (!app) {
        targetAppLabel.textContent = 'Active Window'
      } else if (app.type === 'web-target') {
        const label = app.title || 'Web Target'
        targetAppLabel.textContent = label.length > 22 ? `Web: ${label.slice(0, 20)}...` : `Web: ${label}`
      } else {
        const shortTitle = app.title.length > 24 ? `${app.title.slice(0, 22)}...` : app.title
        targetAppLabel.textContent = shortTitle
      }
    }
    targetAppDropdown?.classList.add('hidden')
    targetAppBtn?.setAttribute('aria-expanded', 'false')
  }

  async function loadRunningApps() {
    if (!targetAppList || !window.electronAPI?.getRunningApps) return
    targetAppList.innerHTML = '<div class="target-app-state">Scanning running applications...</div>'

    try {
      const [apps, webStatus] = await Promise.all([
        window.electronAPI.getRunningApps(),
        window.electronAPI.getWebTargetStatus ? window.electronAPI.getWebTargetStatus() : Promise.resolve({ open: false })
      ])
      targetAppList.innerHTML = ''

      if (webStatus?.open) {
        const webTarget = {
          type: 'web-target',
          title: webStatus.title || 'Isolated Web Target',
          url: webStatus.url || ''
        }
        const isWebSelected = window.__selectedTargetApp?.type === 'web-target'
        const webItem = document.createElement('button')
        webItem.type = 'button'
        webItem.className = `target-app-item ${isWebSelected ? 'selected' : ''}`
        webItem.innerHTML = `
          <i data-lucide="globe" class="app-item-icon"></i>
          <span class="app-item-text">
            <span class="app-item-title">${escapeHtml(webTarget.title)} (Isolated)</span>
            <span class="app-item-desc">${escapeHtml(webTarget.url)} · Background typing</span>
          </span>
          ${isWebSelected ? '<i data-lucide="check" class="app-item-check"></i>' : ''}
        `
        webItem.addEventListener('click', () => selectTargetApp(webTarget))
        targetAppList.appendChild(webItem)
      }

      const defaultItem = document.createElement('button')
      defaultItem.type = 'button'
      defaultItem.className = `target-app-item ${window.__selectedTargetApp === null ? 'selected' : ''}`
      defaultItem.innerHTML = `
        <i data-lucide="monitor" class="app-item-icon"></i>
        <span class="app-item-text">
          <span class="app-item-title">Active Window (Default)</span>
          <span class="app-item-desc">Types into whichever window has focus</span>
        </span>
        ${window.__selectedTargetApp === null ? '<i data-lucide="check" class="app-item-check"></i>' : ''}
      `
      defaultItem.addEventListener('click', () => selectTargetApp(null))
      targetAppList.appendChild(defaultItem)

      if (!Array.isArray(apps) || apps.length === 0) {
        const emptyNotice = document.createElement('div')
        emptyNotice.className = 'target-app-state'
        emptyNotice.textContent = 'No other desktop windows detected'
        targetAppList.appendChild(emptyNotice)
      } else {
        apps.forEach(app => {
          const item = document.createElement('button')
          item.type = 'button'
          const isSelected = window.__selectedTargetApp?.hwnd === app.hwnd
          item.className = `target-app-item ${isSelected ? 'selected' : ''}`
          item.innerHTML = `
            <i data-lucide="app-window" class="app-item-icon"></i>
            <span class="app-item-text">
              <span class="app-item-title">${escapeHtml(app.title)}</span>
              <span class="app-item-desc">${escapeHtml(app.processName || '')} · PID ${app.pid}</span>
            </span>
            ${isSelected ? '<i data-lucide="check" class="app-item-check"></i>' : ''}
          `
          item.addEventListener('click', () => selectTargetApp(app))
          targetAppList.appendChild(item)
        })
      }

      if (typeof lucide !== 'undefined') lucide.createIcons()
    } catch (err) {
      console.error('Failed to load running apps:', err)
      targetAppList.innerHTML = '<div class="target-app-state is-error">Failed to detect applications</div>'
    }
  }

  async function handleOpenWebTarget() {
    const url = webTargetUrlInput?.value?.trim()
    if (!url || !window.electronAPI?.openWebTarget) return
    try {
      const res = await window.electronAPI.openWebTarget(url)
      if (res?.success && res.open) {
        selectTargetApp({
          type: 'web-target',
          title: res.title || 'Isolated Web Target',
          url: res.url || url
        })
      }
    } catch (err) {
      console.error('Failed to open web target:', err)
    }
  }

  webTargetOpenBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    handleOpenWebTarget()
  })

  webTargetUrlInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleOpenWebTarget()
    }
  })

  window.electronAPI?.onWebTargetUpdated?.((info) => {
    if (!info?.open && window.__selectedTargetApp?.type === 'web-target') {
      selectTargetApp(null)
    } else if (info?.open && window.__selectedTargetApp?.type === 'web-target') {
      selectTargetApp({
        type: 'web-target',
        title: info.title || 'Isolated Web Target',
        url: info.url || ''
      })
    }
  })

  targetAppBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    const isHidden = targetAppDropdown.classList.toggle('hidden')
    targetAppBtn.setAttribute('aria-expanded', String(!isHidden))
    if (!isHidden) loadRunningApps()
  })

  refreshAppsBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    loadRunningApps()
  })

  document.addEventListener('click', (e) => {
    if (targetAppDropdown && !targetAppDropdown.contains(e.target) && !targetAppBtn?.contains(e.target)) {
      targetAppDropdown.classList.add('hidden')
      targetAppBtn?.setAttribute('aria-expanded', 'false')
    }
  })

  loadRunningApps()
}
