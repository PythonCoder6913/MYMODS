import ctypes
import logging
import threading
import time
from pathlib import Path
from ctypes import wintypes

import raw_input
import center_lock


# Windows message constants
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
ERROR_ALREADY_EXISTS = 183

VK_F8 = 0x77
VK_F9 = 0x78
VK_ESCAPE = 0x1B

HOTKEY_LOCK = 1
HOTKEY_UNLOCK = 2
HOTKEY_EXIT = 3

MOD_NOREPEAT = 0x4000

# Shared-folder bridge. This folder must be mapped into Windows Sandbox.
BRIDGE_DIR = Path(r"C:\MYMODS-Bridge")
BRIDGE_POLL_INTERVAL = 0.05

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
kernel32.GetCurrentThreadId.argtypes = []
kernel32.GetCurrentThreadId.restype = wintypes.DWORD

user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.RegisterHotKey.argtypes = [
    wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT
]
user32.RegisterHotKey.restype = wintypes.BOOL
user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
user32.UnregisterHotKey.restype = wintypes.BOOL
user32.GetMessageW.argtypes = [
    ctypes.POINTER(MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT
]
user32.GetMessageW.restype = ctypes.c_int
user32.PostThreadMessageW.argtypes = [
    wintypes.DWORD, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM
]
user32.PostThreadMessageW.restype = wintypes.BOOL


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
_state_lock = threading.RLock()
_bridge_stop = threading.Event()
_bridge_thread = None
_main_thread_id = None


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
        logging.warning("ReleaseMutex failed: %s", ctypes.get_last_error())

    if not kernel32.CloseHandle(handle):
        logging.warning("CloseHandle failed: %s", ctypes.get_last_error())


def lock_system():
    global locked

    with _state_lock:
        if locked:
            logging.info("LOCK ignored: already active")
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

    with _state_lock:
        center_lock.deactivate()

        try:
            raw_input.stop()
            if not raw_input.join(timeout=3):
                logging.warning("Raw Input did not stop in time")
        except Exception:
            logging.exception("Raw Input shutdown failed")

        locked = False
        logging.info("MouseLock DEACTIVATED")


def handle_bridge_command(command):
    """Accept only the three fixed commands from the mapped folder."""
    global _main_thread_id

    command = command.strip().upper()

    if command == "LOCK":
        logging.info("Bridge command received: LOCK")
        lock_system()

    elif command == "UNLOCK":
        logging.info("Bridge command received: UNLOCK")
        unlock_system()

    elif command == "EXIT":
        logging.info("Bridge command received: EXIT")
        if _main_thread_id and not user32.PostThreadMessageW(
            _main_thread_id, WM_QUIT, 0, 0
        ):
            logging.warning(
                "Could not post WM_QUIT: %s", ctypes.get_last_error()
            )


def bridge_worker():
    """Consume one-command files written by the Sandbox-side bridge."""
    logging.info("Shared-folder bridge polling: %s", BRIDGE_DIR)

    while not _bridge_stop.is_set():
        try:
            if BRIDGE_DIR.is_dir():
                for command_file in BRIDGE_DIR.glob("*.cmd"):
                    try:
                        command = command_file.read_text(
                            encoding="utf-8"
                        ).strip()

                        # Remove only after a complete successful read.
                        command_file.unlink()
                        if command in {"LOCK", "UNLOCK", "EXIT"}:
                            handle_bridge_command(command)
                        else:
                            logging.warning(
                                "Ignored invalid bridge command in %s",
                                command_file.name
                            )

                    except (OSError, UnicodeError):
                        # The guest may still be finishing its write.
                        continue

        except Exception:
            logging.exception("Shared-folder bridge polling failed")

        _bridge_stop.wait(BRIDGE_POLL_INTERVAL)


def start_bridge():
    global _bridge_thread

    BRIDGE_DIR.mkdir(parents=True, exist_ok=True)
    _bridge_stop.clear()
    _bridge_thread = threading.Thread(
        target=bridge_worker,
        name="MYMODS-Sandbox-Bridge",
        daemon=True
    )
    _bridge_thread.start()


def stop_bridge():
    _bridge_stop.set()
    if _bridge_thread and _bridge_thread.is_alive():
        _bridge_thread.join(timeout=2)


def shutdown_all():
    logging.info("Shutting down all modules...")
    stop_bridge()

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
    global _main_thread_id

    mutex_handle = acquire_single_instance()
    if not mutex_handle:
        return

    _main_thread_id = kernel32.GetCurrentThreadId()

    hotkeys = [
        (HOTKEY_LOCK, VK_F8, "F8"),
        (HOTKEY_UNLOCK, VK_F9, "F9"),
        (HOTKEY_EXIT, VK_ESCAPE, "ESC")
    ]
    registered = []

    try:
        for hotkey_id, key, name in hotkeys:
            if not user32.RegisterHotKey(
                None, hotkey_id, MOD_NOREPEAT, key
            ):
                error = ctypes.get_last_error()
                raise OSError(error, f"Cannot register {name}")

            registered.append(hotkey_id)
            logging.info("%s registered", name)

        start_bridge()
        logging.info("Listener and Sandbox bridge started")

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
                logging.info("F8 pressed on host")
                lock_system()
            elif key_id == HOTKEY_UNLOCK:
                logging.info("F9 pressed on host")
                unlock_system()
            elif key_id == HOTKEY_EXIT:
                logging.info("ESC pressed on host: EXIT")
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
