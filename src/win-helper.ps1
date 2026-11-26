param (
    [string]$Action = "list",
    [long]$Hwnd = 0
)

# Windows Window Management Helper for C-PEN
if (-not ([System.Management.Automation.PSTypeName]'WinHelper').Type) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class WinHelper {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    public class WindowInfo {
        public long hwnd { get; set; }
        public uint pid { get; set; }
        public string title { get; set; }
        public string processName { get; set; }
    }

    public static List<WindowInfo> GetOpenWindows() {
        var list = new List<WindowInfo>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            int length = GetWindowTextLength(hWnd);
            if (length == 0) return true;
            
            var sb = new StringBuilder(length + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;
            if (title == "Program Manager" || title == "Windows Input Experience" || title == "Settings") return true;

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            string procName = "";
            try {
                procName = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName;
            } catch {}

            list.Add(new WindowInfo {
                hwnd = hWnd.ToInt64(),
                pid = pid,
                title = title,
                processName = procName
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static bool FocusWindow(long hwnd) {
        IntPtr ptr = new IntPtr(hwnd);
        if (IsIconic(ptr)) {
            ShowWindow(ptr, 9); // SW_RESTORE
        } else {
            ShowWindow(ptr, 5); // SW_SHOW
        }
        BringWindowToTop(ptr);
        return SetForegroundWindow(ptr);
    }

    public static long GetActiveHwnd() {
        return GetForegroundWindow().ToInt64();
    }
}
"@
}

switch ($Action) {
    "list" {
        $wins = [WinHelper]::GetOpenWindows()
        $json = $wins | ConvertTo-Json -Compress
        if (-not $json) { "[]" } else { $json }
    }
    "focus" {
        $res = [WinHelper]::FocusWindow($Hwnd)
        @{ success = $res } | ConvertTo-Json -Compress
    }
    "active" {
        $hwnd = [WinHelper]::GetActiveHwnd()
        @{ hwnd = $hwnd } | ConvertTo-Json -Compress
    }
    default {
        @{ error = "Unknown action" } | ConvertTo-Json -Compress
    }
}
