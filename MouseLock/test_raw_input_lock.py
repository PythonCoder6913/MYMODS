import ctypes
import time
import logging
import win32gui

from ctypes import wintypes
import raw_input


user32 = ctypes.WinDLL("user32", use_last_error=True)

user32.ClientToScreen.argtypes = [
    wintypes.HWND,
    ctypes.POINTER(wintypes.POINT)
]
user32.ClientToScreen.restype = wintypes.BOOL

user32.SetCursorPos.argtypes = [ctypes.c_int, ctypes.c_int]
user32.SetCursorPos.restype = wintypes.BOOL


def get_foreground_center():
    hwnd = user32.GetForegroundWindow()

    if not hwnd or not win32gui.IsWindow(hwnd):
        return None

    if not win32gui.IsWindowVisible(hwnd) or win32gui.IsIconic(hwnd):
        return None

    try:
        left, top, right, bottom = win32gui.GetClientRect(hwnd)
    except win32gui.error:
        return None

    if right <= left or bottom <= top:
        return None

    point = wintypes.POINT(
        (left + right) // 2,
        (top + bottom) // 2
    )

    if not user32.ClientToScreen(hwnd, ctypes.byref(point)):
        return None

    return point.x, point.y


def recenter():
    center = get_foreground_center()

    if center:
        user32.SetCursorPos(*center)


def main():
    logging.basicConfig(
        level=logging.ERROR,
        format="%(asctime)s %(levelname)s %(message)s"
    )

    print("MYMODS Raw Input + Recenter TEST")
    print("--------------------------------")
    print("1. Click the game/Sandbox window.")
    print("2. Move the mouse in several directions.")
    print("3. Check whether dx/dy keep appearing while the cursor recenters.")
    print("Press Ctrl+C here to stop.\n")

    raw_input.start()
    print("[READY] Raw Input registered. Switch to the target window now.\n")

    try:
        while True:
            dx, dy = raw_input.get_delta()

            if dx or dy:
                print(f"Raw delta: dx={dx:>5}, dy={dy:>5}", flush=True)
                recenter()

            time.sleep(0.005)

    except KeyboardInterrupt:
        print("\n[STOP] Stopping test...")

    finally:
        raw_input.stop()
        if not raw_input.join(timeout=3):
            print("[WARNING] Raw Input thread did not stop within 3 seconds.")

        print("[DONE] Test stopped.")


if __name__ == "__main__":
    main()
