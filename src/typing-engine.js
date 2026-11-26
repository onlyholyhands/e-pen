const { keyboard } = require('@nut-tree-fork/nut-js')
const WindowManager = require('./window-manager')

keyboard.config.autoDelayMs = 20

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

class TypingEngine {
  constructor() {
    this.currentSession = null
    this.autoDelayMs = 20
  }

  setTypingSpeed(delayMs) {
    const parsed = Number(delayMs)
    const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(300, Math.round(parsed))) : 20
    this.autoDelayMs = clamped
    keyboard.config.autoDelayMs = clamped
    return clamped
  }

  getTypingSpeed() {
    return this.autoDelayMs
  }

  isBusy() {
    return Boolean(this.currentSession && (this.currentSession.state === 'TYPING' || this.currentSession.state === 'PAUSED'))
  }

  isPaused() {
    return Boolean(this.currentSession && this.currentSession.state === 'PAUSED')
  }

  getCurrentState() {
    return this.currentSession ? this.currentSession.state : 'IDLE'
  }

  pause() {
    if (!this.currentSession || this.currentSession.isAborted) return false
    if (this.currentSession.state === 'TYPING' || this.currentSession.state === 'RESUMED') {
      this.currentSession.isManuallyPaused = true
      this.currentSession.isPaused = true
      this.currentSession.state = 'PAUSED'
      if (this.currentSession.onStatus) {
        this.currentSession.onStatus({
          state: 'PAUSED',
          reason: 'manual',
          targetTitle: this.currentSession.targetTitle || 'Active Window',
          charIndex: this.currentSession.charIndex,
          totalChars: this.currentSession.totalChars,
          percent: Math.round((this.currentSession.charIndex / this.currentSession.totalChars) * 100)
        })
      }
      return true
    }
    return false
  }

  async resume() {
    if (!this.currentSession || this.currentSession.isAborted) return false
    if (this.currentSession.state !== 'PAUSED') return false

    const session = this.currentSession
    if (!session.isWebTarget) {
      const focusId = session.targetHwnd || session.targetPid
      if (focusId) {
        await WindowManager.focusWindow(focusId)
        await sleep(300)
      }
    }

    if (this.currentSession !== session || session.isAborted) return false

    session.isManuallyPaused = false
    session.isPaused = false
    session.state = 'TYPING'
    await WindowManager.releaseModifiers()

    if (session.onStatus) {
      session.onStatus({
        state: 'RESUMED',
        targetTitle: session.targetTitle || 'Active Window',
        charIndex: session.charIndex,
        totalChars: session.totalChars,
        percent: Math.round((session.charIndex / session.totalChars) * 100)
      })
    }
    return true
  }

  abort() {
    if (this.currentSession) {
      this.currentSession.isAborted = true
      this.currentSession.state = 'ABORTED'
      if (this.currentSession.onStatus) {
        this.currentSession.onStatus({
          state: 'ABORTED',
          charIndex: this.currentSession.charIndex,
          totalChars: this.currentSession.totalChars
        })
      }
    }
  }

  /**
   * Start typing text into a target application with Focus Guard protection.
   * @param {Object} options
   * @param {string} options.text - The text to type
   * @param {Object|null} options.target - Target window info { hwnd, pid, title, processName } or null for active window
   * @param {Function} options.onProgress - (data: { charIndex, totalChars, percent }) => void
   * @param {Function} options.onStatus - (data: { state: 'TYPING'|'PAUSED'|'RESUMED'|'ABORTED'|'COMPLETED', targetTitle, charIndex, totalChars }) => void
   */
  async startTyping({ text, target = null, webContents = null, delayMs, selectionOffset = 0, onProgress, onStatus }) {
    if (!text || typeof text !== 'string') return
    if (delayMs !== undefined) {
      this.setTypingSpeed(delayMs)
    } else {
      keyboard.config.autoDelayMs = this.autoDelayMs
    }
    if (this.isBusy()) {
      console.warn('[typing-engine] Already busy typing. Aborting previous session.')
      this.abort()
      await sleep(100)
    }

    const isWebTarget = Boolean(webContents && !webContents.isDestroyed())

    // Step 0: Clear any stuck modifier keys (native OS mode only)
    if (!isWebTarget) {
      await WindowManager.releaseModifiers()
    }

    const sessionId = Date.now()
    const totalChars = text.length

    this.currentSession = {
      id: sessionId,
      text,
      target,
      isWebTarget,
      selectionOffset,
      charIndex: 0,
      totalChars,
      state: 'TYPING',
      isPaused: false,
      isAborted: false,
      onProgress,
      onStatus
    }

    if (isWebTarget) {
      const webTitle = target?.title || webContents.getTitle() || 'Isolated Web Target'
      this.currentSession.targetTitle = webTitle
      if (onStatus) {
        onStatus({
          state: 'TYPING',
          targetTitle: `${webTitle} (Isolated)`,
          charIndex: 0,
          totalChars,
          percent: 0
        })
      }

      try {
        while (this.currentSession && this.currentSession.charIndex < totalChars) {
          if (this.currentSession.isAborted || this.currentSession.id !== sessionId) return
          if (webContents.isDestroyed()) {
            throw new Error('Isolated web target window was closed.')
          }
          if (this.currentSession.isManuallyPaused) {
            await sleep(150)
            continue
          }

          const char = text[this.currentSession.charIndex]
          if (char === '\n') {
            webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
            webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
            webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
          } else if (char === '\t') {
            webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
            webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
          } else if (char !== '\r') {
            webContents.sendInputEvent({ type: 'keyDown', keyCode: char })
            webContents.sendInputEvent({ type: 'char', keyCode: char })
            webContents.sendInputEvent({ type: 'keyUp', keyCode: char })
          }

          this.currentSession.charIndex++

          if (onProgress) {
            onProgress({
              charIndex: this.currentSession.charIndex,
              totalChars,
              selectionOffset: this.currentSession.selectionOffset || 0,
              percent: Math.round((this.currentSession.charIndex / totalChars) * 100)
            })
          }

          if (this.autoDelayMs > 0) {
            await sleep(this.autoDelayMs)
          } else if (this.currentSession.charIndex % 20 === 0) {
            await sleep(1)
          }
        }

        if (this.currentSession && this.currentSession.id === sessionId && !this.currentSession.isAborted) {
          this.currentSession.state = 'COMPLETED'
          if (onStatus) {
            onStatus({
              state: 'COMPLETED',
              targetTitle: `${webTitle} (Isolated)`,
              charIndex: totalChars,
              totalChars,
              percent: 100
            })
          }
        }
      } catch (err) {
        if (onStatus) {
          onStatus({
            state: 'ERROR',
            error: err.message,
            charIndex: this.currentSession?.charIndex || 0,
            totalChars
          })
        }
      } finally {
        if (this.currentSession?.id === sessionId) {
          setTimeout(() => {
            if (this.currentSession?.id === sessionId && (this.currentSession.state === 'COMPLETED' || this.currentSession.state === 'ABORTED')) {
              this.currentSession = null
            }
          }, 1500)
        }
      }
      return
    }

    // Step 1: Resolve target application
    let targetHwnd = target?.hwnd ? Number(target.hwnd) : null
    let targetPid = target?.pid ? Number(target.pid) : null
    let targetTitle = target?.title || 'Active Window'

    if (targetHwnd) {
      console.log(`[typing-engine] Focusing target window: ${targetTitle} (HWND: ${targetHwnd}, PID: ${targetPid})`)
      await WindowManager.focusWindow(targetHwnd)
      await sleep(400) // Allow OS animation and keyboard focus to settle
    } else {
      // Capture the current foreground window at time of trigger
      const active = await WindowManager.getActiveWindow()
      if (active) {
        targetHwnd = active.hwnd ? Number(active.hwnd) : null
        targetPid = active.pid ? Number(active.pid) : null
        targetTitle = active.title || 'Current Window'
      }
      await sleep(300)
    }

    if (!this.currentSession || this.currentSession.id !== sessionId) return
    this.currentSession.targetHwnd = targetHwnd
    this.currentSession.targetPid = targetPid
    this.currentSession.targetTitle = targetTitle
    this.currentSession.isManuallyPaused = false

    if (onStatus) {
      onStatus({
        state: 'TYPING',
        targetTitle,
        charIndex: 0,
        totalChars,
        percent: 0
      })
    }

    // Step 2: Main Typing Loop with Throttled Focus Guard & Adaptive Chunking
    const FOCUS_CHECK_INTERVAL_MS = 200
    let lastFocusCheck = 0

    try {
      while (this.currentSession && this.currentSession.charIndex < totalChars) {
        if (this.currentSession.isAborted || this.currentSession.id !== sessionId) {
          console.log('[typing-engine] Typing aborted')
          return
        }

        // --- Manual Pause Check ---
        if (this.currentSession.isManuallyPaused) {
          await sleep(150)
          continue
        }

        // --- Focus Guard Check (Throttled to every 200ms while typing, or 150ms while paused) ---
        const now = Date.now()
        if ((targetPid || targetHwnd) && (this.currentSession.isPaused || now - lastFocusCheck >= FOCUS_CHECK_INTERVAL_MS)) {
          lastFocusCheck = now
          const activeWin = await WindowManager.getActiveWindow()
          const currentActiveHwnd = activeWin?.hwnd ? Number(activeWin.hwnd) : null
          const currentActivePid = activeWin?.pid ? Number(activeWin.pid) : null

          // Matching logic: if either PID or HWND matches, window is considered focused
          const isMatching = (targetPid && currentActivePid === targetPid) ||
                             (targetHwnd && currentActiveHwnd === targetHwnd)

          if (!isMatching) {
            if (!this.currentSession.isPaused) {
              this.currentSession.isPaused = true
              this.currentSession.state = 'PAUSED'
              console.log(`[typing-engine] Focus lost on ${targetTitle}! Pausing typing at char ${this.currentSession.charIndex}/${totalChars}...`)
              if (onStatus) {
                onStatus({
                  state: 'PAUSED',
                  reason: 'focus',
                  targetTitle,
                  charIndex: this.currentSession.charIndex,
                  totalChars,
                  percent: Math.round((this.currentSession.charIndex / totalChars) * 100)
                })
              }
            }

            // Wait and poll until target app regains focus or user aborts
            await sleep(150)
            continue
          }

          // Target window has regained focus!
          if (this.currentSession.isPaused) {
            this.currentSession.isPaused = false
            this.currentSession.state = 'TYPING'
            console.log(`[typing-engine] Focus restored to ${targetTitle}. Resuming from char ${this.currentSession.charIndex}...`)
            if (onStatus) {
              onStatus({
                state: 'RESUMED',
                targetTitle,
                charIndex: this.currentSession.charIndex,
                totalChars,
                percent: Math.round((this.currentSession.charIndex / totalChars) * 100)
              })
            }
            await WindowManager.releaseModifiers()
            await sleep(250) // Buffer when regaining focus so the first char isn't dropped
            lastFocusCheck = Date.now()
          }
        }

        if (this.currentSession.isAborted || this.currentSession.id !== sessionId) return
        if (this.currentSession.isManuallyPaused) continue

        // Type next character or chunk based on configured speed
        const chunkSize = this.autoDelayMs === 0 ? 12 : (this.autoDelayMs <= 10 ? 4 : 1)
        const chunk = text.slice(this.currentSession.charIndex, this.currentSession.charIndex + chunkSize)
        try {
          await keyboard.type(chunk)
        } catch (typeErr) {
          console.error(`[typing-engine] Error typing chunk "${chunk}":`, typeErr.message)
        }

        this.currentSession.charIndex += chunk.length

        if (onProgress) {
          onProgress({
            charIndex: this.currentSession.charIndex,
            totalChars,
            selectionOffset: this.currentSession.selectionOffset || 0,
            percent: Math.round((this.currentSession.charIndex / totalChars) * 100)
          })
        }
      }

      // Completed successfully
      if (this.currentSession && this.currentSession.id === sessionId && !this.currentSession.isAborted) {
        this.currentSession.state = 'COMPLETED'
        console.log('[typing-engine] Typing completed successfully')
        if (onStatus) {
          onStatus({
            state: 'COMPLETED',
            targetTitle,
            charIndex: totalChars,
            totalChars,
            percent: 100
          })
        }
      }
    } catch (err) {
      console.error('[typing-engine] Unexpected error in typing loop:', err)
      if (onStatus) {
        onStatus({
          state: 'ERROR',
          error: err.message,
          charIndex: this.currentSession?.charIndex || 0,
          totalChars
        })
      }
    } finally {
      if (this.currentSession?.id === sessionId) {
        setTimeout(() => {
          if (this.currentSession?.id === sessionId && (this.currentSession.state === 'COMPLETED' || this.currentSession.state === 'ABORTED')) {
            this.currentSession = null
          }
        }, 1500)
      }
    }
  }
}

module.exports = new TypingEngine()
