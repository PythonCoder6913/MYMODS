import ctypes
import threading
import time
import logging

import win32gui

import raw_input
from ctypes import wintypes
from config import CENTER_UPDATE_INTERVAL

user32 = ctypes.WinDLL("user32", use_last_error=True)

user32.GetForegroundWindow.argtypes = []
user32.GetForegroundWindow.restype = wintypes.HWND

user32.ClientToScreen.argtypes = [
    wintypes.HWND,
    ctypes.POINTER(wintypes.POINT)
]
user32.ClientToScreen.restype = wintypes.BOOL

user32.SetCursorPos.argtypes = [ctypes.c_int, ctypes.c_int]
user32.SetCursorPos.restype = wintypes.BOOL

_active = threading.Event()
_running = threading.Event()
_ready = threading.Event()

_thread = None
_start_error = None


def find_target_window():
    """Return the current foreground window, regardless of its title."""
    hwnd = user32.GetForegroundWindow()

    if not hwnd or not win32gui.IsWindow(hwnd):
        return None

    if not win32gui.IsWindowVisible(hwnd) or win32gui.IsIconic(hwnd):
        return None

    return hwnd


def get_center(hwnd=None):
    """Get the center of the foreground window's client area in screen coordinates."""
    hwnd = hwnd or find_target_window()

    if not hwnd:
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
    hwnd = find_target_window()
    center = get_center(hwnd)

    if not center:
        return False

    if not user32.SetCursorPos(*center):
        logging.warning(
            "SetCursorPos failed: %s",
            ctypes.get_last_error()
        )
        return False

    return True


def _worker():
    global _start_error

    try:
        _running.set()
        _ready.set()

        while _running.is_set():
            if _active.is_set():
                # Raw Input reports physical relative movement. Recenter only
                # after actual movement, so our own cursor warp does not loop.
                dx, dy = raw_input.get_delta()

                if dx or dy:
                    recenter()

            time.sleep(CENTER_UPDATE_INTERVAL)

    except Exception as exc:
        logging.exception("CenterLock worker failed")
        _start_error = exc

    finally:
        _active.clear()
        _running.clear()
        _ready.set()
        logging.info("CenterLock stopped")


def start():
    global _thread, _start_error

    if _thread and _thread.is_alive():
        return

    _ready.clear()
    _running.clear()
    _active.clear()
    _start_error = None

    _thread = threading.Thread(
        target=_worker,
        name="MYMODS-CenterLock",
        daemon=False
    )
    _thread.start()

    if not _ready.wait(timeout=3):
        stop()
        join(timeout=3)
        raise TimeoutError("CenterLock startup timed out")

    if _start_error:
        raise RuntimeError("CenterLock failed") from _start_error


def activate():
    if not _running.is_set():
        return

    # Start at the center of whichever application currently has focus.
    raw_input.get_delta()
    recenter()
    _active.set()


def deactivate():
    _active.clear()
    raw_input.get_delta()


def stop():
    _active.clear()
    _running.clear()


def join(timeout=None):
    if _thread and _thread.is_alive():
        _thread.join(timeout)

    return not (_thread and _thread.is_alive())
