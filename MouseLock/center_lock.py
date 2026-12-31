
import ctypes
import threading
import time
import logging
import win32gui

from ctypes import wintypes
from config import (
    SANDBOX_WINDOW_TITLE,
    CENTER_UPDATE_INTERVAL
)

user32 = ctypes.WinDLL("user32", use_last_error=True)

_active = threading.Event()
_running = threading.Event()
_ready = threading.Event()

_thread = None
_start_error = None


def find_sandbox():
    return win32gui.FindWindow(
        None,
        SANDBOX_WINDOW_TITLE
    ) or None


def get_center():
    hwnd = find_sandbox()

    if not hwnd or win32gui.IsIconic(hwnd):
        return None

    left, top, right, bottom = win32gui.GetClientRect(hwnd)

    point = wintypes.POINT(
        (left + right) // 2,
        (top + bottom) // 2
    )

    if not user32.ClientToScreen(
        hwnd,
        ctypes.byref(point)
    ):
        return None

    return point.x, point.y


def _worker():
    global _start_error

    try:
        _running.set()
        _ready.set()

        while _running.is_set():
            if _active.is_set():
                center = get_center()

                if center:
                    user32.SetCursorPos(*center)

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
    if _running.is_set():
        _active.set()


def deactivate():
    _active.clear()


def stop():
    _active.clear()
    _running.clear()


def join(timeout=None):
    if _thread and _thread.is_alive():
        _thread.join(timeout)

    return not (_thread and _thread.is_alive())
