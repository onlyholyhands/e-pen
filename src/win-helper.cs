using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace CPenWinHelper
{
    class Program
    {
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

        [DllImport("user32.dll")]
        public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);

        const uint KEYEVENTF_KEYUP = 0x0002;
        const byte VK_SHIFT = 0x10;
        const byte VK_CONTROL = 0x11;
        const byte VK_MENU = 0x12; // Alt
        const byte VK_LWIN = 0x5B;
        const byte VK_RWIN = 0x5C;

        const int SW_RESTORE = 9;
        const int SW_SHOW = 5;

        public static void ReleaseModifiers()
        {
            keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(VK_RWIN, 0, KEYEVENTF_KEYUP, 0);
        }

        static string EscapeJson(string str)
        {
            if (string.IsNullOrEmpty(str)) return "";
            var sb = new StringBuilder();
            foreach (char c in str)
            {
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '\"': sb.Append("\\\""); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32)
                            sb.AppendFormat("\\u{0:x4}", (int)c);
                        else
                            sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        static string HandleList()
        {
            var windows = new List<string>();
            var seenPids = new HashSet<uint>();

            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                int length = GetWindowTextLength(hWnd);
                if (length == 0) return true;

                var sb = new StringBuilder(length + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString().Trim();
                if (string.IsNullOrEmpty(title)) return true;

                if (title == "Program Manager" || title == "Windows Input Experience" || 
                    title == "Windows Shell Experience Host" || title == "Settings" ||
                    title == "Task Switching" || title == "Default IME" || title == "MSCTFIME UI")
                    return true;

                uint pid = 0;
                GetWindowThreadProcessId(hWnd, out pid);

                string procName = "";
                try
                {
                    using (var p = Process.GetProcessById((int)pid))
                    {
                        procName = p.ProcessName;
                    }
                }
                catch { }

                long h = hWnd.ToInt64();
                windows.Add(string.Format("{{\"hwnd\":{0},\"pid\":{1},\"title\":\"{2}\",\"processName\":\"{3}\"}}",
                    h, pid, EscapeJson(title), EscapeJson(procName)));

                return true;
            }, IntPtr.Zero);

            return "[" + string.Join(",", windows.ToArray()) + "]";
        }

        static string HandleFocus(long hwndVal)
        {
            try
            {
                ReleaseModifiers();
                IntPtr ptr = new IntPtr(hwndVal);

                if (IsIconic(ptr))
                {
                    ShowWindow(ptr, SW_RESTORE);
                }
                else
                {
                    ShowWindow(ptr, SW_SHOW);
                }

                IntPtr currentForeground = GetForegroundWindow();
                uint foregroundThreadId = 0;
                GetWindowThreadProcessId(currentForeground, out foregroundThreadId);
                uint currentThreadId = GetCurrentThreadId();

                if (foregroundThreadId != currentThreadId)
                {
                    AttachThreadInput(currentThreadId, foregroundThreadId, true);
                }

                BringWindowToTop(ptr);
                SetForegroundWindow(ptr);
                SwitchToThisWindow(ptr, true);

                if (foregroundThreadId != currentThreadId)
                {
                    AttachThreadInput(currentThreadId, foregroundThreadId, false);
                }

                ReleaseModifiers();
                return "{\"success\":true}";
            }
            catch (Exception ex)
            {
                return string.Format("{{\"success\":false,\"error\":\"{0}\"}}", EscapeJson(ex.Message));
            }
        }

        static string HandleActive()
        {
            IntPtr activeHwnd = GetForegroundWindow();
            uint pid = 0;
            GetWindowThreadProcessId(activeHwnd, out pid);
            var sb = new StringBuilder(256);
            GetWindowText(activeHwnd, sb, 256);
            string title = sb.ToString().Trim();

            string procName = "";
            try
            {
                using (var p = Process.GetProcessById((int)pid))
                {
                    procName = p.ProcessName;
                }
            }
            catch { }

            return string.Format("{{\"hwnd\":{0},\"pid\":{1},\"title\":\"{2}\",\"processName\":\"{3}\"}}",
                activeHwnd.ToInt64(), pid, EscapeJson(title), EscapeJson(procName));
        }

        static string ProcessCommand(string line)
        {
            if (string.IsNullOrEmpty(line)) return "{\"error\":\"Empty command\"}";
            string[] parts = line.Trim().Split(new char[] { ' ' }, 2, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) return "{\"error\":\"Empty command\"}";

            string action = parts[0].ToLowerInvariant();

            if (action == "list")
            {
                return HandleList();
            }
            else if (action == "focus" && parts.Length > 1)
            {
                long hwndVal;
                if (long.TryParse(parts[1], out hwndVal))
                {
                    return HandleFocus(hwndVal);
                }
                return "{\"success\":false,\"error\":\"Invalid hwnd\"}";
            }
            else if (action == "active")
            {
                return HandleActive();
            }
            else if (action == "release_modifiers")
            {
                ReleaseModifiers();
                return "{\"success\":true}";
            }
            else if (action == "ping")
            {
                return "{\"ok\":true}";
            }
            return "{\"error\":\"Unknown command\"}";
        }

        static void Main(string[] args)
        {
            // If args provided, run in one-shot mode
            if (args.Length > 0)
            {
                string cmd = string.Join(" ", args);
                Console.WriteLine(ProcessCommand(cmd));
                return;
            }

            // Otherwise, run in persistent server mode listening on stdin/stdout
            Console.OutputEncoding = Encoding.UTF8;
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                string result = ProcessCommand(line);
                Console.WriteLine(result);
            }
        }
    }
}
