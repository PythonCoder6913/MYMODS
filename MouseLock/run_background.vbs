Set WshShell = CreateObject("WScript.Shell")

scriptPath = "C:\Users\bachn\MYMODS\MouseLock\HostMouseLock.ps1"
command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptPath & """"

WshShell.Run command, 0, False

Set WshShell = Nothing
