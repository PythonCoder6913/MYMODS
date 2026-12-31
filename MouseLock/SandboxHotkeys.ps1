# Run inside Windows Sandbox. Commands are sent through the mapped folder.
$BridgeDir = 'C:\MYMODS-Bridge'

if (-not (Test-Path -LiteralPath $BridgeDir -PathType Container)) {
    throw "Shared folder not found: $BridgeDir"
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
    public static extern bool RegisterHotKey(
        IntPtr hWnd, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    [DllImport("user32.dll", SetLastError=true)]
    public static extern int GetMessage(
        out NativeMessage message, IntPtr hWnd, uint min, uint max);
}
"@
}

$hotkeys = @(
    @{ Id = 1; Key = 0x77; Name = 'F8' },
    @{ Id = 2; Key = 0x78; Name = 'F9' },
    @{ Id = 3; Key = 0x1B; Name = 'ESC' }
)

$registered = @()
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Send-HostCommand([string]$Command) {
    $file = Join-Path $BridgeDir (([guid]::NewGuid().ToString('N')) + '.cmd')
    [System.IO.File]::WriteAllText($file, $Command, $utf8)
    Write-Host "Sent to host: $Command"
}

try {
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

    Write-Host 'Sandbox bridge is running. F8 = LOCK, F9 = UNLOCK, ESC = EXIT.'
    $message = New-Object NativeMessage

    while ($true) {
        $result = [NativeHotkeys]::GetMessage(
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
        [void][NativeHotkeys]::UnregisterHotKey([IntPtr]::Zero, $id)
    }
    Write-Host 'Sandbox bridge stopped.'
}
