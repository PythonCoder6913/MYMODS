# MYMODS Host MouseLock Controller
# Run on the Windows HOST, not inside Windows Sandbox.
# F8 = confine pointer to centered quarter of Sandbox client area
# F9 = release pointer
# F10 = exit controller (also releases pointer)

if (-not ('HostMouseLock' -as [type])) {
Add-Type -TypeDefinition @"
using System;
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
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out HML_RECT rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref HML_POINT point);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool ClipCursor(ref HML_RECT rect);
    [DllImport("user32.dll")] static extern bool ClipCursor(IntPtr rect);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static IntPtr target = IntPtr.Zero;
    static Thread worker;
    static volatile bool active;
    static readonly object gate = new object();
    static HML_RECT lastRect;
    static bool hasLastRect;

    public static IntPtr FindSandboxWindow() {
        IntPtr found = IntPtr.Zero;
        HML_EnumWindowsProc callback = delegate(IntPtr hwnd, IntPtr unused) {
            if (!IsWindowVisible(hwnd)) return true;
            StringBuilder title = new StringBuilder(512);
            GetWindowText(hwnd, title, title.Capacity);
            string value = title.ToString();
            if (value.IndexOf("Windows Sandbox", StringComparison.OrdinalIgnoreCase) >= 0) {
                found = hwnd;
                return false;
            }
            return true;
        };
        EnumWindows(callback, IntPtr.Zero);
        GC.KeepAlive(callback);
        return found;
    }

    static bool TryGetQuarterRect(IntPtr hwnd, out HML_RECT result) {
        result = new HML_RECT();
        HML_RECT client;
        if (hwnd == IntPtr.Zero || !GetClientRect(hwnd, out client)) return false;
        int width = client.Right - client.Left;
        int height = client.Bottom - client.Top;
        if (width < 16 || height < 16) return false;

        HML_POINT origin = new HML_POINT();
        if (!ClientToScreen(hwnd, ref origin)) return false;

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
        return a.Left == b.Left && a.Top == b.Top &&
               a.Right == b.Right && a.Bottom == b.Bottom;
    }

    static bool ApplyCurrentRect() {
        HML_RECT rect;
        if (!TryGetQuarterRect(target, out rect)) return false;
        if (!hasLastRect || !SameRect(rect, lastRect)) {
            if (!ClipCursor(ref rect)) return false;
            lastRect = rect;
            hasLastRect = true;
        }
        return true;
    }

    public static string StartLock() {
        lock (gate) {
            target = FindSandboxWindow();
            if (target == IntPtr.Zero)
                return "Không tìm thấy cửa sổ có tiêu đề 'Windows Sandbox'.";
            active = true;
            hasLastRect = false;
            if (!ApplyCurrentRect()) {
                active = false;
                target = IntPtr.Zero;
                Release();
                return "Không lấy được vùng client của Windows Sandbox hoặc ClipCursor thất bại.";
            }
            if (worker == null || !worker.IsAlive) {
                worker = new Thread(WorkerLoop);
                worker.IsBackground = true;
                worker.Name = "MYMODS-Host-MouseLock";
                worker.Start();
            }
            return "MouseLock ON. Đã giới hạn con trỏ trong vùng giữa bằng 1/4 kích thước cửa sổ Sandbox.";
        }
    }

    static void WorkerLoop() {
        while (active) {
            try {
                if (GetForegroundWindow() != target) {
                    // Do not trap the pointer when the user switches to another host app.
                    Release();
                    hasLastRect = false;
                } else {
                    ApplyCurrentRect();
                }
            } catch { }
            Thread.Sleep(150);
        }
    }

    public static void StopLock() {
        Thread oldWorker;
        lock (gate) {
            active = false;
            oldWorker = worker;
            worker = null;
        }
        if (oldWorker != null && oldWorker.IsAlive &&
            Thread.CurrentThread != oldWorker) oldWorker.Join(700);
        lock (gate) {
            Release();
            hasLastRect = false;
            target = IntPtr.Zero;
        }
    }

    public static void Release() {
        ClipCursor(IntPtr.Zero);
    }

    public static void InitializeDpi() {
        SetProcessDPIAware();
    }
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

    Write-Host 'MYMODS Host MouseLock ready. F8 = lock, F9 = unlock, F10 = exit.'
    Write-Host 'Keep this controller running on the HOST. No administrator rights should be needed.'
    $message = New-Object HML_MSG
    while ($true) {
        $result = [HostHotkeys]::GetMessage([ref]$message, [IntPtr]::Zero, 0, 0)
        if ($result -le 0) { break }

        switch ([int]$message.WParam.ToUInt32()) {
            1 { Write-Host ([HostMouseLock]::StartLock()) }
            2 { [HostMouseLock]::StopLock(); Write-Host 'MouseLock OFF. Pointer released.' }
            3 { [HostMouseLock]::StopLock(); Write-Host 'Controller exiting.'; break }
        }
        if ([int]$message.WParam.ToUInt32() -eq 3) { break }
    }
}
finally {
    [HostMouseLock]::StopLock()
    foreach ($id in $registered) {
        [void][HostHotkeys]::UnregisterHotKey([IntPtr]::Zero, $id)
    }
    [HostMouseLock]::Release()
}
