# MYMODS Host MouseLock Controller
# Host-side pointer confinement. No cursor recentering or SetCursorPos is used.
# F8 = arm confinement, F9 = release, F10 = exit.

Set-Location -LiteralPath $PSScriptRoot

if (-not ('HostMouseLock' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct HML_POINT { public int X; public int Y; }

[StructLayout(LayoutKind.Sequential)]
public struct HML_RECT { public int Left; public int Top; public int Right; public int Bottom; }

public delegate bool HML_EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

public static class HostMouseLock {
    [DllImport("user32.dll")] static extern bool EnumWindows(HML_EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError=true)] static extern bool GetClientRect(IntPtr hwnd, out HML_RECT rect);
    [DllImport("user32.dll", SetLastError=true)] static extern bool ClientToScreen(IntPtr hwnd, ref HML_POINT point);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", SetLastError=true)] static extern bool ClipCursor(ref HML_RECT rect);
    [DllImport("user32.dll", SetLastError=true)] static extern bool ClipCursor(IntPtr rect);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    public static string LogFile = "host_mouse_lock.log";
    static IntPtr target = IntPtr.Zero;
    static Thread worker;
    static volatile bool active;
    static readonly object gate = new object();
    static readonly object logGate = new object();
    static HML_RECT lastRect;
    static bool hasLastRect;
    static int lastFailure = -1;

    static void Log(string message) {
        try {
            lock (logGate)
                File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + message + Environment.NewLine, Encoding.UTF8);
        } catch { }
    }

    public static IntPtr FindSandboxWindow() {
        IntPtr found = IntPtr.Zero;
        HML_EnumWindowsProc callback = delegate(IntPtr hwnd, IntPtr unused) {
            if (!IsWindowVisible(hwnd)) return true;
            StringBuilder title = new StringBuilder(512);
            GetWindowText(hwnd, title, title.Capacity);
            if (title.ToString().IndexOf("Windows Sandbox", StringComparison.OrdinalIgnoreCase) >= 0) {
                found = hwnd;
                return false;
            }
            return true;
        };
        EnumWindows(callback, IntPtr.Zero);
        GC.KeepAlive(callback);
        return found;
    }

    static bool TryGetQuarterRect(IntPtr hwnd, out HML_RECT result, out string reason) {
        result = new HML_RECT();
        reason = "";
        if (hwnd == IntPtr.Zero) { reason = "invalid HWND"; return false; }
        if (IsIconic(hwnd)) { reason = "Sandbox window is minimized"; return false; }

        HML_RECT client;
        if (!GetClientRect(hwnd, out client)) {
            reason = "GetClientRect failed: " + Marshal.GetLastWin32Error();
            return false;
        }
        int width = client.Right - client.Left;
        int height = client.Bottom - client.Top;
        if (width < 16 || height < 16) { reason = "client area has zero/invalid size"; return false; }

        HML_POINT origin = new HML_POINT();
        if (!ClientToScreen(hwnd, ref origin)) {
            reason = "ClientToScreen failed: " + Marshal.GetLastWin32Error();
            return false;
        }

        // Confinement rectangle is 1/4 of client width and 1/4 of client height.
        // The pointer remains free to move inside this rectangle.
        int halfW = Math.Max(1, width / 8);
        int halfH = Math.Max(1, height / 8);
        int centerX = origin.X + width / 2;
        int centerY = origin.Y + height / 2;
        result.Left = centerX - halfW;
        result.Top = centerY - halfH;
        result.Right = centerX + halfW;
        result.Bottom = centerY + halfH;
        return true;
    }

    static bool SameRect(HML_RECT a, HML_RECT b) {
        return a.Left == b.Left && a.Top == b.Top && a.Right == b.Right && a.Bottom == b.Bottom;
    }

    static void ReleaseIfNeeded() {
        if (hasLastRect) ClipCursor(IntPtr.Zero);
        hasLastRect = false;
    }

    static void WorkerLoop() {
        while (active) {
            try {
                if (GetForegroundWindow() != target) {
                    ReleaseIfNeeded();
                    lastFailure = -1;
                } else {
                    HML_RECT rect;
                    string reason;
                    if (!TryGetQuarterRect(target, out rect, out reason)) {
                        ReleaseIfNeeded();
                        if (reason != "Sandbox window is minimized" && lastFailure != 1001) {
                            Log("Waiting for usable Sandbox client area: " + reason);
                            lastFailure = 1001;
                        }
                    } else if (!hasLastRect || !SameRect(rect, lastRect)) {
                        if (ClipCursor(ref rect)) {
                            lastRect = rect;
                            hasLastRect = true;
                            lastFailure = -1;
                            Log("Pointer confined to centered quarter-size client region.");
                        } else {
                            int error = Marshal.GetLastWin32Error();
                            ReleaseIfNeeded();
                            if (lastFailure != error) Log("ClipCursor failed. Win32 error: " + error);
                            lastFailure = error;
                        }
                    }
                }
            } catch (Exception ex) {
                Log("Worker exception: " + ex.Message);
                ReleaseIfNeeded();
            }
            Thread.Sleep(100);
        }
        ReleaseIfNeeded();
    }

    public static string StartLock() {
        lock (gate) {
            if (active) return "MouseLock is already armed.";
            target = FindSandboxWindow();
            if (target == IntPtr.Zero) return "Windows Sandbox window not found. See host_mouse_lock.log.";
            active = true;
            hasLastRect = false;
            lastFailure = -1;
            if (worker == null || !worker.IsAlive) {
                worker = new Thread(WorkerLoop);
                worker.IsBackground = true;
                worker.Name = "MYMODS-Host-MouseLock";
                worker.Start();
            }
            Log("MouseLock armed. It confines the pointer only while Windows Sandbox is foreground.");
            return "MouseLock ARMED. Focus Windows Sandbox to confine the pointer; movement inside the region remains natural.";
        }
    }

    public static void StopLock() {
        Thread oldWorker;
        lock (gate) {
            active = false;
            oldWorker = worker;
            worker = null;
        }
        if (oldWorker != null && oldWorker.IsAlive && Thread.CurrentThread != oldWorker)
            oldWorker.Join(1000);
        lock (gate) {
            ClipCursor(IntPtr.Zero);
            hasLastRect = false;
            target = IntPtr.Zero;
        }
        Log("MouseLock released.");
    }

    public static void Release() { ClipCursor(IntPtr.Zero); }
    public static void InitializeDpi() { SetProcessDPIAware(); }
}
"@
}

if (-not ('HostHotkeys' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)]
public struct HML_MSG {
    public IntPtr HWnd;
    public UInt32 Message;
    public UIntPtr WParam;
    public IntPtr LParam;
    public UInt32 Time;
    public int X;
    public int Y;
    public UInt32 LPrivate;
}
public static class HostHotkeys {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern int GetMessage(out HML_MSG msg, IntPtr hwnd, uint min, uint max);
}
"@
}

[HostMouseLock]::LogFile = Join-Path $PSScriptRoot "host_mouse_lock.log"
[HostMouseLock]::InitializeDpi()

$hotkeys = @(
    @{ Id = 1; Key = 0x77; Name = 'F8' },
    @{ Id = 2; Key = 0x78; Name = 'F9' },
    @{ Id = 3; Key = 0x79; Name = 'F10' }
)
$registered = @()

try {
    foreach ($hotkey in $hotkeys) {
        if (-not [HostHotkeys]::RegisterHotKey([IntPtr]::Zero, $hotkey.Id, 0x4000, $hotkey.Key)) {
            $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            throw "Cannot register $($hotkey.Name). Windows error: $code"
        }
        $registered += $hotkey.Id
    }

    [System.IO.File]::AppendAllText((Join-Path $PSScriptRoot "host_mouse_lock.log"), "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') Controller ready. F8=arm, F9=release, F10=exit.$([Environment]::NewLine)")
    $message = New-Object HML_MSG
    while ($true) {
        $result = [HostHotkeys]::GetMessage([ref]$message, [IntPtr]::Zero, 0, 0)
        if ($result -le 0) { break }
        switch ([int]$message.WParam.ToUInt32()) {
            1 { [HostMouseLock]::StartLock() | Out-Null }
            2 { [HostMouseLock]::StopLock() }
            3 { [HostMouseLock]::StopLock(); break }
        }
        if ([int]$message.WParam.ToUInt32() -eq 3) { break }
    }
}
catch {
    [System.IO.File]::AppendAllText((Join-Path $PSScriptRoot "host_mouse_lock.log"), "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') ERROR: $($_.Exception.Message)$([Environment]::NewLine)")
}
finally {
    [HostMouseLock]::StopLock()
    foreach ($id in $registered) { [void][HostHotkeys]::UnregisterHotKey([IntPtr]::Zero, $id) }
    [HostMouseLock]::Release()
}
