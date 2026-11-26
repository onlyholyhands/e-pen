/**
 * Theme persistence and toggle control.
 */

export function applySavedTheme() {
  if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-theme')
  }
}

export function initThemeToggle(buttonEl) {
  if (!buttonEl) return

  const syncIcon = () => {
    const icon = buttonEl.querySelector('i')
    if (!icon) return
    const isDark = document.body.classList.contains('dark-theme')
    icon.setAttribute('data-lucide', isDark ? 'sun' : 'moon')
    buttonEl.setAttribute('title', isDark ? 'Switch to light theme' : 'Switch to dark theme')
    if (typeof lucide !== 'undefined') lucide.createIcons()
  }

  syncIcon()

  buttonEl.addEventListener('click', () => {
    document.body.classList.toggle('dark-theme')
    const isDark = document.body.classList.contains('dark-theme')
    localStorage.setItem('theme', isDark ? 'dark' : 'light')
    syncIcon()
  })
}
