# Windows Sandbox hotkey bridge.
# This script is auto-started by MYMODS-Sandbox-AutoStart.wsb through
# C:\MYMODS-Sandbox-Startup\StartMouseLock.cmd.
# F8 = LOCK, F9 = UNLOCK, F10 = EXIT on the host listener.

$BridgeDir = 'C:\MYMODS-Bridge'
if (-not (Test-Path -LiteralPath $BridgeDir -PathType Container)) {
    throw "Shared bridge folder not found: $BridgeDir"
}

if (-not ('SandboxMouseHotkeys' -as [type])) {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct SMB_MSG {
    public IntPtr HWnd;
    public UInt32 Message;
    public UIntPtr WParam;
    public IntPtr LParam;
    public UInt32 Time;
    public int X;
    public int Y;
    public UInt32 LPrivate;
}
public static class SandboxMouseHotkeys {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern int GetMessage(out SMB_MSG msg, IntPtr hwnd, uint min, uint max);
}
"@
}

$hotkeys = @(
    @{ Id = 1; Key = 0x77; Name = 'F8' },  # LOCK
    @{ Id = 2; Key = 0x78; Name = 'F9' },  # UNLOCK
    @{ Id = 3; Key = 0x79; Name = 'F10' }  # EXIT
)
$registered = @()
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Send-HostCommand([string]$command) {
    $path = Join-Path $BridgeDir (([guid]::NewGuid().ToString('N')) + '.cmd')
    [System.IO.File]::WriteAllText($path, $command, $utf8)
}

try {
    foreach ($hotkey in $hotkeys) {
        if (-not [SandboxMouseHotkeys]::RegisterHotKey(
            [IntPtr]::Zero, $hotkey.Id, 0x4000, $hotkey.Key
        )) {
            $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            throw "Cannot register $($hotkey.Name). Windows error: $code"
        }
        $registered += $hotkey.Id
    }

    $message = New-Object SMB_MSG
    while ($true) {
        $result = [SandboxMouseHotkeys]::GetMessage(
            [ref]$message, [IntPtr]::Zero, 0, 0
        )
        if ($result -le 0) { break }

        switch ([int]$message.WParam.ToUInt32()) {
            1 { Send-HostCommand 'LOCK' }
            2 { Send-HostCommand 'UNLOCK' }
            3 {
                Send-HostCommand 'EXIT'
                break
            }
        }
        if ([int]$message.WParam.ToUInt32() -eq 3) { break }
    }
}
finally {
    foreach ($id in $registered) {
        [void][SandboxMouseHotkeys]::UnregisterHotKey([IntPtr]::Zero, $id)
    }
}
