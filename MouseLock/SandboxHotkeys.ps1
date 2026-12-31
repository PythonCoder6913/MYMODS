# Windows Sandbox-side MouseLock bridge.
# Guest Raw Input and cursor recentering run inside this process.
$BridgeDir = 'C:\MYMODS-Bridge'

if (-not (Test-Path -LiteralPath $BridgeDir -PathType Container)) {
    throw "Shared folder not found: $BridgeDir"
}

if (-not ('GuestMouseLock' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

[StructLayout(LayoutKind.Sequential)]
public struct GuestPoint {
    public int X;
    public int Y;
}

[StructLayout(LayoutKind.Sequential)]
public struct GuestMessage {
    public IntPtr HWnd;
    public UInt32 Message;
    public UIntPtr WParam;
    public IntPtr LParam;
    public UInt32 Time;
    public GuestPoint Point;
    public UInt32 LPrivate;
}

[StructLayout(LayoutKind.Sequential)]
public struct GuestRawInputDevice {
    public ushort UsagePage;
    public ushort Usage;
    public uint Flags;
    public IntPtr Target;
}

[StructLayout(LayoutKind.Sequential)]
public struct GuestRawInputHeader {
    public uint Type;
    public uint Size;
    public IntPtr Device;
    public UIntPtr WParam;
}

[StructLayout(LayoutKind.Sequential)]
public struct GuestRawMouse {
    public ushort Flags;
    public ushort ButtonFlags;
    public ushort ButtonData;
    public uint RawButtons;
    public int LastX;
    public int LastY;
    public uint ExtraInformation;
}

[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
public struct GuestWndClass {
    public uint Size;
    public uint Style;
    public IntPtr WndProc;
    public int ClassExtra;
    public int WindowExtra;
    public IntPtr Instance;
    public IntPtr Icon;
    public IntPtr Cursor;
    public IntPtr Background;
    public string MenuName;
    public string ClassName;
    public IntPtr SmallIcon;
}

public delegate IntPtr GuestWndProcDelegate(
    IntPtr hwnd, uint message, UIntPtr wParam, IntPtr lParam);

public static class GuestMouseLock {
    const uint WM_INPUT = 0x00FF;
    const uint WM_QUIT = 0x0012;
    const uint RID_INPUT = 0x10000003;
    const uint RIDEV_INPUTSINK = 0x00000100;
    const uint RIM_TYPEMOUSE = 0;
    const uint WS_EX_NOACTIVATE = 0x08000000;
    static readonly IntPtr HWND_MESSAGE = new IntPtr(-3);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern ushort RegisterClassEx(ref GuestWndClass wc);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool UnregisterClass(string name, IntPtr instance);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateWindowEx(uint exStyle, string className,
        string windowName, uint style, int x, int y, int width, int height,
        IntPtr parent, IntPtr menu, IntPtr instance, IntPtr parameter);
    [DllImport("user32.dll", SetLastError=true)]
    static extern bool DestroyWindow(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError=true)]
    static extern bool RegisterRawInputDevices(
        ref GuestRawInputDevice devices, uint count, uint size);
    [DllImport("user32.dll", SetLastError=true)]
    static extern uint GetRawInputData(IntPtr rawInput, uint command,
        IntPtr data, ref uint size, uint headerSize);
    [DllImport("user32.dll")]
    static extern IntPtr DefWindowProc(IntPtr hwnd, uint message,
        UIntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError=true)]
    static extern int GetMessage(out GuestMessage message,
        IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")]
    static extern bool TranslateMessage(ref GuestMessage message);
    [DllImport("user32.dll")]
    static extern IntPtr DispatchMessage(ref GuestMessage message);
    [DllImport("user32.dll")]
    static extern bool PostThreadMessage(uint threadId, uint message,
        UIntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool GetClientRect(IntPtr hwnd, out GuestRect rect);
    [DllImport("user32.dll")]
    static extern bool ClientToScreen(IntPtr hwnd, ref GuestPoint point);
    [DllImport("user32.dll")]
    static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll", SetLastError=true)]
    static extern bool GetCursorPos(out GuestPoint point);

    [StructLayout(LayoutKind.Sequential)]
    struct GuestRect {
        public int Left, Top, Right, Bottom;
    }

    static Thread thread;
    static GuestWndProcDelegate wndProc;
    static readonly ManualResetEvent ready = new ManualResetEvent(false);
    static volatile bool running;
    static volatile bool active;
    static uint threadId;
    static Exception startupError;
    static int lastX, lastY;
    static volatile bool lockRunning;
    static Thread lockThread;

    public static int LastDeltaX { get { return lastX; } }
    public static int LastDeltaY { get { return lastY; } }

    public static void Start() {
        if (thread != null && thread.IsAlive) return;
        ready.Reset();
        startupError = null;
        running = true;
        thread = new Thread(WindowThread);
        thread.IsBackground = true;
        thread.Name = "MYMODS-Sandbox-RawInput";
        thread.Start();
        if (!ready.WaitOne(5000))
            throw new TimeoutException("Guest Raw Input startup timed out.");
        if (startupError != null)
            throw new InvalidOperationException("Guest Raw Input failed.", startupError);
    }

    static void WindowThread() {
        string className = "MYMODS_GuestRawInput_" + Guid.NewGuid().ToString("N");
        IntPtr instance = GetModuleHandle(null);
        IntPtr hwnd = IntPtr.Zero;
        try {
            threadId = GetCurrentThreadId();
            wndProc = WindowProc;
            GuestWndClass wc = new GuestWndClass();
            wc.Size = (uint)Marshal.SizeOf(typeof(GuestWndClass));
            wc.WndProc = Marshal.GetFunctionPointerForDelegate(wndProc);
            wc.Instance = instance;
            wc.ClassName = className;
            if (RegisterClassEx(ref wc) == 0)
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());

            hwnd = CreateWindowEx(0, className, className, 0,
                0, 0, 0, 0, HWND_MESSAGE, IntPtr.Zero, instance, IntPtr.Zero);
            if (hwnd == IntPtr.Zero)
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());

            GuestRawInputDevice device = new GuestRawInputDevice();
            device.UsagePage = 0x01;
            device.Usage = 0x02;
            device.Flags = RIDEV_INPUTSINK;
            device.Target = hwnd;
            if (!RegisterRawInputDevices(ref device, 1,
                (uint)Marshal.SizeOf(typeof(GuestRawInputDevice))))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());

            ready.Set();
            GuestMessage msg;
            while (running) {
                int result = GetMessage(out msg, IntPtr.Zero, 0, 0);
                if (result <= 0) break;
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
        }
        catch (Exception ex) {
            startupError = ex;
            ready.Set();
        }
        finally {
            active = false;
            running = false;
            if (hwnd != IntPtr.Zero) DestroyWindow(hwnd);
            UnregisterClass(className, instance);
            ready.Set();
        }
    }

    static IntPtr WindowProc(IntPtr hwnd, uint message,
        UIntPtr wParam, IntPtr lParam) {
        if (message == WM_INPUT) {
            uint size = 0;
            uint headerSize = (uint)Marshal.SizeOf(typeof(GuestRawInputHeader));
            uint first = GetRawInputData(lParam, RID_INPUT,
                IntPtr.Zero, ref size, headerSize);

            if (first != 0xFFFFFFFF && size >= headerSize) {
                IntPtr buffer = Marshal.AllocHGlobal((int)size);
                try {
                    uint actual = GetRawInputData(lParam, RID_INPUT,
                        buffer, ref size, headerSize);
                    if (actual != 0xFFFFFFFF && size >= headerSize + 24) {
                        GuestRawInputHeader header =
                            (GuestRawInputHeader)Marshal.PtrToStructure(
                                buffer, typeof(GuestRawInputHeader));
                        if (header.Type == RIM_TYPEMOUSE) {
                            IntPtr mousePtr = IntPtr.Add(buffer, (int)headerSize);
                            GuestRawMouse mouse =
                                (GuestRawMouse)Marshal.PtrToStructure(
                                    mousePtr, typeof(GuestRawMouse));
                            lastX = mouse.LastX;
                            lastY = mouse.LastY;
                            // Keep the relative deltas available, but do not warp
                            // the cursor for every packet. Per-packet SetCursorPos
                            // cancels legacy mouse movement and freezes many cameras.
                            // The game must receive the original mouse movement.
                        }
                    }
                }
                finally {
                    Marshal.FreeHGlobal(buffer);
                }
            }
            return DefWindowProc(hwnd, message, wParam, lParam);
        }
        return DefWindowProc(hwnd, message, wParam, lParam);
    }

    static void RecenterForegroundWindow() {
        // Start at the center of the Sandbox desktop, not the foreground
        // window's client area. The allowed region is desktop-relative.
        int width = GetSystemMetrics(0);
        int height = GetSystemMetrics(1);
        if (width > 0 && height > 0)
            SetCursorPos(width / 2, height / 2);
    }

    static void CursorLockLoop() {
        // Keep the pointer inside a centered region that is 1/4 of the
        // Sandbox desktop width and height. Only clamp when outside the
        // region; never recenter on every mouse movement. Raw Input remains
        // registered independently so the game can keep receiving deltas.
        while (lockRunning && active) {
            int width = GetSystemMetrics(0);
            int height = GetSystemMetrics(1);
            if (width > 0 && height > 0) {
                int centerX = width / 2;
                int centerY = height / 2;
                int halfRegionWidth = Math.Max(1, width / 8);
                int halfRegionHeight = Math.Max(1, height / 8);
                int minX = centerX - halfRegionWidth;
                int maxX = centerX + halfRegionWidth;
                int minY = centerY - halfRegionHeight;
                int maxY = centerY + halfRegionHeight;

                GuestPoint cursor;
                if (GetCursorPos(out cursor)) {
                    int clampedX = Math.Max(minX, Math.Min(maxX, cursor.X));
                    int clampedY = Math.Max(minY, Math.Min(maxY, cursor.Y));
                    if (clampedX != cursor.X || clampedY != cursor.Y)
                        SetCursorPos(clampedX, clampedY);
                }
            }
            Thread.Sleep(1);
        }
    }

    public static void SetActive(bool value) {
        active = value;
        if (value) {
            lockRunning = true;
            RecenterForegroundWindow();
            if (lockThread == null || !lockThread.IsAlive) {
                lockThread = new Thread(CursorLockLoop);
                lockThread.IsBackground = true;
                lockThread.Name = "MYMODS-Sandbox-CursorLock";
                lockThread.Start();
            }
        } else {
            lockRunning = false;
            if (lockThread != null && lockThread.IsAlive &&
                Thread.CurrentThread != lockThread) lockThread.Join(500);
        }
    }

    public static void Stop() {
        active = false;
        lockRunning = false;
        if (lockThread != null && lockThread.IsAlive &&
            Thread.CurrentThread != lockThread) lockThread.Join(500);
        running = false;
        if (threadId != 0)
            PostThreadMessage(threadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero);
        if (thread != null && thread.IsAlive)
            thread.Join(2000);
    }
}
"@
}

if (-not ('NativeHotkeys' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct NativePoint {
    public int X;
    public int Y;
}
[StructLayout(LayoutKind.Sequential)]
public struct NativeMessage {
    public IntPtr HWnd;
    public UInt32 Message;
    public UIntPtr WParam;
    public IntPtr LParam;
    public UInt32 Time;
    public NativePoint Point;
    public UInt32 LPrivate;
}
public static class NativeHotkeys {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id,
        uint modifiers, uint virtualKey);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern int GetMessage(out NativeMessage message,
        IntPtr hWnd, uint min, uint max);
}
"@
}

$hotkeys = @(
    @{ Id = 1; Key = 0x77; Name = 'F8' },
    @{ Id = 2; Key = 0x78; Name = 'F9' },
    @{ Id = 3; Key = 0x79; Name = 'F10' }
)
$registered = @()
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Send-HostExit {
    $file = Join-Path $BridgeDir (([guid]::NewGuid().ToString('N')) + '.cmd')
    [System.IO.File]::WriteAllText($file, 'EXIT', $utf8)
}

try {
    [GuestMouseLock]::Start()
    foreach ($hotkey in $hotkeys) {
        $ok = [NativeHotkeys]::RegisterHotKey(
            [IntPtr]::Zero, $hotkey.Id, 0x4000, $hotkey.Key
        )
        if (-not $ok) {
            $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            throw "Cannot register $($hotkey.Name). Windows error: $code"
        }
        $registered += $hotkey.Id
    }

    Write-Host 'Sandbox MouseLock ready. F8 = guest lock, F9 = guest unlock, F10 = exit.'
    $message = New-Object NativeMessage
    while ($true) {
        $result = [NativeHotkeys]::GetMessage(
            [ref]$message, [IntPtr]::Zero, 0, 0
        )
        if ($result -le 0) { break }

        switch ([int]$message.WParam.ToUInt32()) {
            1 {
                [GuestMouseLock]::SetActive($true)
                Write-Host 'Guest MouseLock ACTIVATED'
            }
            2 {
                [GuestMouseLock]::SetActive($false)
                Write-Host 'Guest MouseLock DEACTIVATED'
            }
            3 {
                [GuestMouseLock]::SetActive($false)
                Send-HostExit
                break
            }
        }
        if ([int]$message.WParam.ToUInt32() -eq 3) { break }
    }
}
finally {
    [GuestMouseLock]::Stop()
    foreach ($id in $registered) {
        [void][NativeHotkeys]::UnregisterHotKey([IntPtr]::Zero, $id)
    }
    Write-Host 'Sandbox MouseLock stopped.'
}
