const path = require('path')
const { spawn, execFile } = require('child_process')
const readline = require('readline')

const HELPER_EXE = path.join(__dirname, 'win-helper.exe')
const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'

function runJxa(script) {
  return new Promise((resolve) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 3000 }, (err, stdout) => {
      if (err) {
        return resolve(null)
      }
      try {
        resolve(JSON.parse(stdout.trim()))
      } catch (_) {
        resolve(null)
      }
    })
  })
}

class WindowManager {
  constructor() {
    this.process = null
    this.rl = null
    this.pendingRequests = []
    if (IS_WIN) {
      this.initProcess()
    }
  }

  initProcess() {
    if (!IS_WIN) return
    try {
      this.process = spawn(HELPER_EXE, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      })

      this.process.on('error', (err) => {
        console.error('[window-manager] win-helper error:', err.message)
        this.process = null
        this.rl = null
        while (this.pendingRequests.length > 0) {
          const { resolve } = this.pendingRequests.shift()
          resolve(null)
        }
      })

      this.rl = readline.createInterface({
        input: this.process.stdout,
        crlfDelay: Infinity
      })

      this.rl.on('line', (line) => {
        if (this.pendingRequests.length > 0) {
          const { resolve } = this.pendingRequests.shift()
          try {
            resolve(JSON.parse(line.trim()))
          } catch (_) {
            resolve(null)
          }
        }
      })

      this.process.stderr.on('data', (d) => {
        console.error('[win-helper-err]', d.toString())
      })

      this.process.on('exit', (code) => {
        console.log(`[window-manager] win-helper exited with code ${code}`)
        this.process = null
        this.rl = null
        // Reject any leftover pending requests
        while (this.pendingRequests.length > 0) {
          const { resolve } = this.pendingRequests.shift()
          resolve(null)
        }
      })
    } catch (err) {
      console.error('[window-manager] Failed to start win-helper:', err)
    }
  }

  sendCommand(cmd) {
    if (!IS_WIN) return Promise.resolve(null)
    return new Promise((resolve) => {
      if (!this.process || this.process.killed) {
        this.initProcess()
      }

      if (!this.process || !this.process.stdin || !this.process.stdin.writable) {
        return resolve(null)
      }

      this.pendingRequests.push({ resolve })
      this.process.stdin.write(cmd.trim() + '\n')
    })
  }

  /**
   * List all visible top-level windows, excluding C-PEN's own process.
   * @param {number} excludePid - C-PEN's process ID to exclude
   * @returns {Promise<Array<{hwnd: number, pid: number, title: string, processName: string}>>}
   */
  async listOpenWindows(excludePid = process.pid) {
    try {
      let list
      if (IS_MAC) {
        list = await runJxa(`
          const se = Application('System Events');
          const procs = se.applicationProcesses.whose({ backgroundOnly: false })();
          const out = [];
          for (let i = 0; i < procs.length; i++) {
            const p = procs[i];
            const pid = p.unixId();
            const processName = p.name();
            let title = processName;
            try {
              const wins = p.windows();
              if (wins.length > 0) {
                const wTitle = wins[0].name();
                if (wTitle) title = wTitle;
              }
            } catch (e) {}
            out.push({ hwnd: pid, pid: pid, title: title, processName: processName });
          }
          JSON.stringify(out);
        `)
      } else {
        list = await this.sendCommand('list')
      }

      if (!Array.isArray(list)) return []
      return list.filter(w => {
        if (!w.title || !w.title.trim()) return false
        if (excludePid && w.pid === excludePid) return false
        const t = w.title.toLowerCase()
        if (t === 'c-pen' || t.includes('electron')) return false
        return true
      })
    } catch (err) {
      console.error('[window-manager] listOpenWindows error:', err)
      return []
    }
  }

  /**
   * Focus a specific window by HWND (or PID on macOS).
   * @param {number|string} hwnd
   * @returns {Promise<boolean>}
   */
  async focusWindow(hwnd) {
    if (!hwnd) return false
    try {
      if (IS_MAC) {
        const pid = Number(hwnd)
        if (!Number.isFinite(pid)) return false
        const res = await runJxa(`
          const se = Application('System Events');
          const procs = se.applicationProcesses.whose({ unixId: ${pid} })();
          if (procs.length > 0) {
            procs[0].frontmost = true;
            JSON.stringify({ success: true });
          } else {
            JSON.stringify({ success: false });
          }
        `)
        return Boolean(res?.success)
      }
      const res = await this.sendCommand(`focus ${hwnd}`)
      return Boolean(res?.success)
    } catch (err) {
      console.error('[window-manager] focusWindow error:', err)
      return false
    }
  }

  /**
   * Get the current active foreground window.
   * @returns {Promise<{hwnd: number, pid: number, title: string, processName: string}|null>}
   */
  async getActiveWindow() {
    try {
      if (IS_MAC) {
        return await runJxa(`
          const se = Application('System Events');
          const fronts = se.applicationProcesses.whose({ frontmost: true })();
          if (fronts.length === 0) {
            JSON.stringify(null);
          } else {
            const p = fronts[0];
            const pid = p.unixId();
            const processName = p.name();
            let title = processName;
            try {
              const wins = p.windows();
              if (wins.length > 0) {
                const wTitle = wins[0].name();
                if (wTitle) title = wTitle;
              }
            } catch (e) {}
            JSON.stringify({ hwnd: pid, pid: pid, title: title, processName: processName });
          }
        `)
      }
      return await this.sendCommand('active')
    } catch (err) {
      console.error('[window-manager] getActiveWindow error:', err)
      return null
    }
  }

  /**
   * Release any held modifier keys.
   */
  async releaseModifiers() {
    try {
      if (IS_WIN) {
        await this.sendCommand('release_modifiers')
      }
    } catch (_) {}
  }
}

module.exports = new WindowManager()
