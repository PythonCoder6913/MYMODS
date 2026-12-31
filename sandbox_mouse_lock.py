
import ctypes
import time
import win32gui
from ctypes import wintypes

user32 = ctypes.windll.user32

WM_HOTKEY = 0x0312
MOD_NOREPEAT = 0x4000

VK_F8 = 0x77
VK_F9 = 0x78
VK_ESCAPE = 0x1B

class RECT(ctypes.Structure):
    _fields_ = [
        ("left", wintypes.LONG),
        ("top", wintypes.LONG),
        ("right", wintypes.LONG),
        ("bottom", wintypes.LONG)
    ]

locked = False

def find_sandbox():
    hwnd = win32gui.FindWindow(None, "Windows Sandbox")
    return hwnd or None

def get_bounds():
    hwnd = find_sandbox()

    if not hwnd or win32gui.IsIconic(hwnd):
        return None

    left, top, right, bottom = win32gui.GetWindowRect(hwnd)

    return RECT(left, top, right, bottom)

def lock_mouse():
    global locked
    locked = True
    update_lock()
    print("MOUSE LOCK: ON")

def update_lock():
    if not locked:
        return

    rect = get_bounds()

    if rect:
        user32.ClipCursor(ctypes.byref(rect))
    else:
        user32.ClipCursor(None)

def unlock_mouse():
    global locked
    locked = False
    user32.ClipCursor(None)
    print("MOUSE LOCK: OFF")

hotkeys = [
    (1, VK_F8),
    (2, VK_F9),
    (3, VK_ESCAPE)
]

for hotkey_id, key in hotkeys:
    if not user32.RegisterHotKey(None, hotkey_id, MOD_NOREPEAT, key):
        print(f"Cannot register hotkey ID {hotkey_id}")

print("F8 = ON | F9 = OFF | ESC = EXIT")

try:
    msg = wintypes.MSG()
    last_update = 0

    while True:
        result = user32.PeekMessageW(
            ctypes.byref(msg), None, 0, 0, 1
        )

        if result:
            if msg.message == WM_HOTKEY:
                if msg.wParam == 1:
                    lock_mouse()
                elif msg.wParam == 2:
                    unlock_mouse()
                elif msg.wParam == 3:
                    break
        else:
            now = time.monotonic()

            if locked and now - last_update >= 0.05:
                update_lock()
                last_update = now

            time.sleep(0.005)

finally:
    unlock_mouse()

    for hotkey_id, _ in hotkeys:
        user32.UnregisterHotKey(None, hotkey_id)
