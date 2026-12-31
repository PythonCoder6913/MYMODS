import ctypes
import logging
from pathlib import Path
from ctypes import wintypes

import raw_input
import center_lock


# Windows message constants
WM_HOTKEY = 0x0312
ERROR_ALREADY_EXISTS = 183

VK_F8 = 0x77
VK_F9 = 0x78
VK_ESCAPE = 0x1B

HOTKEY_LOCK = 1
HOTKEY_UNLOCK = 2
HOTKEY_EXIT = 3

MOD_NOREPEAT = 0x4000

# One listener per Windows logon session.
MUTEX_NAME = "Local\\MYMODS_MouseLock_Listener"


class POINT(ctypes.Structure):
    _fields_ = [
        ("x", wintypes.LONG),
        ("y", wintypes.LONG)
    ]


class MSG(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("message", wintypes.UINT),
        ("wParam", ctypes.c_size_t),
        ("lParam", ctypes.c_ssize_t),
        ("time", wintypes.DWORD),
        ("pt", POINT),
        ("lPrivate", wintypes.DWORD)
    ]


kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.CreateMutexW.argtypes = [
    wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR
]
kernel32.CreateMutexW.restype = wintypes.HANDLE
kernel32.ReleaseMutex.argtypes = [wintypes.HANDLE]
kernel32.ReleaseMutex.restype = wintypes.BOOL
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL

user32 = ctypes.WinDLL("user32", use_last_error=True)

user32.RegisterHotKey.argtypes = [
    wintypes.HWND, ctypes.c_int,
    wintypes.UINT, wintypes.UINT
]
user32.RegisterHotKey.restype = wintypes.BOOL

user32.UnregisterHotKey.argtypes = [
    wintypes.HWND, ctypes.c_int
]
user32.UnregisterHotKey.restype = wintypes.BOOL

user32.GetMessageW.argtypes = [
    ctypes.POINTER(MSG), wintypes.HWND,
    wintypes.UINT, wintypes.UINT
]
user32.GetMessageW.restype = ctypes.c_int


# Logging
log_path = Path(__file__).with_name("mouse_lock.log")

logging.basicConfig(
    filename=str(log_path),
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    encoding="utf-8",
    force=True
)

locked = False


def acquire_single_instance():
    """Acquire the named mutex; return None if another listener owns it."""
    handle = kernel32.CreateMutexW(None, True, MUTEX_NAME)

    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())

    if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        logging.warning("Another MouseLock listener is already running")
        return None

    logging.info("Single-instance mutex acquired")
    return handle


def release_single_instance(handle):
    if not handle:
        return

    if not kernel32.ReleaseMutex(handle):
        logging.warning(
            "ReleaseMutex failed: %s",
            ctypes.get_last_error()
        )

    if not kernel32.CloseHandle(handle):
        logging.warning(
            "CloseHandle failed: %s",
            ctypes.get_last_error()
        )


def lock_system():
    global locked

    if locked:
        return

    try:
        logging.info("Starting Raw Input...")
        raw_input.start()

        logging.info("Starting Center Lock...")

        if not center_lock._thread or not center_lock._thread.is_alive():
            center_lock.start()

        center_lock.activate()

        locked = True
        logging.info("MouseLock ACTIVATED")

    except Exception:
        logging.exception("Failed to activate MouseLock")
        unlock_system()


def unlock_system():
    global locked

    center_lock.deactivate()

    try:
        raw_input.stop()

        if not raw_input.join(timeout=3):
            logging.warning("Raw Input did not stop in time")

    except Exception:
        logging.exception("Raw Input shutdown failed")

    locked = False
    logging.info("MouseLock DEACTIVATED")


def shutdown_all():
    logging.info("Shutting down all modules...")

    try:
        center_lock.deactivate()
        center_lock.stop()

        if not center_lock.join(timeout=3):
            logging.warning("Center Lock did not stop in time")

    except Exception:
        logging.exception("Center Lock shutdown failed")

    try:
        raw_input.stop()

        if not raw_input.join(timeout=3):
            logging.warning("Raw Input did not stop in time")

    except Exception:
        logging.exception("Raw Input shutdown failed")

    logging.info("All module shutdown requests completed")


def main():
    mutex_handle = acquire_single_instance()

    if not mutex_handle:
        return

    hotkeys = [
        (HOTKEY_LOCK, VK_F8, "F8"),
        (HOTKEY_UNLOCK, VK_F9, "F9"),
        (HOTKEY_EXIT, VK_ESCAPE, "ESC")
    ]

    registered = []

    try:
        for hotkey_id, key, name in hotkeys:
            success = user32.RegisterHotKey(
                None, hotkey_id, MOD_NOREPEAT, key
            )

            if not success:
                error = ctypes.get_last_error()
                raise OSError(error, f"Cannot register {name}")

            registered.append(hotkey_id)
            logging.info("%s registered", name)

        logging.info("Listener started successfully")

        msg = MSG()

        while True:
            result = user32.GetMessageW(
                ctypes.byref(msg), None, 0, 0
            )

            if result == -1:
                raise ctypes.WinError(ctypes.get_last_error())

            if result == 0:
                break

            if msg.message != WM_HOTKEY:
                continue

            key_id = msg.wParam

            if key_id == HOTKEY_LOCK:
                logging.info("F8 pressed")
                lock_system()

            elif key_id == HOTKEY_UNLOCK:
                logging.info("F9 pressed")
                unlock_system()

            elif key_id == HOTKEY_EXIT:
                logging.info("ESC pressed: EXIT")
                break

    except Exception:
        logging.exception("Listener crashed")

    finally:
        shutdown_all()

        for hotkey_id in registered:
            user32.UnregisterHotKey(None, hotkey_id)

        release_single_instance(mutex_handle)
        logging.info("Listener stopped")


if __name__ == "__main__":
    main()
