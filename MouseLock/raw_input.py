
import ctypes
import threading
import logging
import win32api
import win32con
import win32gui

from ctypes import wintypes

WM_INPUT = 0x00FF
RID_INPUT = 0x10000003
RIDEV_INPUTSINK = 0x00000100
RIM_TYPEMOUSE = 0

_running = threading.Event()
_delta_lock = threading.Lock()

_delta_x = 0
_delta_y = 0

_thread = None
_hwnd = None
_ready = threading.Event()
_start_error = None


class RAWINPUTDEVICE(ctypes.Structure):
    _fields_ = [
        ("usUsagePage", wintypes.USHORT),
        ("usUsage", wintypes.USHORT),
        ("dwFlags", wintypes.DWORD),
        ("hwndTarget", wintypes.HWND)
    ]


class RAWINPUTHEADER(ctypes.Structure):
    _fields_ = [
        ("dwType", wintypes.DWORD),
        ("dwSize", wintypes.DWORD),
        ("hDevice", wintypes.HANDLE),
        ("wParam", wintypes.WPARAM)
    ]


class RAWMOUSE(ctypes.Structure):
    _fields_ = [
        ("usFlags", wintypes.USHORT),
        ("ulButtons", wintypes.ULONG),
        ("ulRawButtons", wintypes.ULONG),
        ("lLastX", wintypes.LONG),
        ("lLastY", wintypes.LONG),
        ("ulExtraInformation", wintypes.ULONG)
    ]


user32 = ctypes.WinDLL("user32", use_last_error=True)

user32.GetRawInputData.argtypes = [
    wintypes.HANDLE,
    wintypes.UINT,
    wintypes.LPVOID,
    ctypes.POINTER(wintypes.UINT),
    wintypes.UINT
]
user32.GetRawInputData.restype = wintypes.UINT

user32.RegisterRawInputDevices.argtypes = [
    ctypes.POINTER(RAWINPUTDEVICE),
    wintypes.UINT,
    wintypes.UINT
]
user32.RegisterRawInputDevices.restype = wintypes.BOOL


def get_delta():
    global _delta_x, _delta_y

    with _delta_lock:
        result = (_delta_x, _delta_y)
        _delta_x = 0
        _delta_y = 0

    return result


def _window_proc(hwnd, msg, wparam, lparam):
    global _delta_x, _delta_y

    if msg == WM_INPUT:
        size = wintypes.UINT(0)
        header_size = ctypes.sizeof(RAWINPUTHEADER)

        result = user32.GetRawInputData(
            lparam, RID_INPUT, None,
            ctypes.byref(size), header_size
        )

        if result == 0xFFFFFFFF or size.value == 0:
            return 0

        buffer = ctypes.create_string_buffer(size.value)

        result = user32.GetRawInputData(
            lparam, RID_INPUT, buffer,
            ctypes.byref(size), header_size
        )

        if result != 0xFFFFFFFF:
            header = RAWINPUTHEADER.from_buffer(buffer)

            if header.dwType == RIM_TYPEMOUSE:
                mouse = RAWMOUSE.from_buffer(
                    buffer, header_size
                )

                with _delta_lock:
                    _delta_x += mouse.lLastX
                    _delta_y += mouse.lLastY

        return 0

    return win32gui.DefWindowProc(
        hwnd, msg, wparam, lparam
    )


def run():
    global _hwnd, _start_error

    _ready.clear()
    _start_error = None

    class_name = "MYMODS_RawInputWindow"

    try:
        wc = win32gui.WNDCLASS()
        wc.hInstance = win32api.GetModuleHandle(None)
        wc.lpszClassName = class_name
        wc.lpfnWndProc = _window_proc

        try:
            win32gui.RegisterClass(wc)
        except win32gui.error:
            pass

        hwnd = win32gui.CreateWindowEx(
            0, class_name, class_name, 0,
            0, 0, 0, 0,
            win32con.HWND_MESSAGE,
            0, wc.hInstance, None
        )

        _hwnd = hwnd

        device = RAWINPUTDEVICE(
            0x01, 0x02, RIDEV_INPUTSINK, hwnd
        )

        if not user32.RegisterRawInputDevices(
            ctypes.byref(device),
            1,
            ctypes.sizeof(RAWINPUTDEVICE)
        ):
            raise ctypes.WinError(ctypes.get_last_error())

        _running.set()
        _ready.set()

        logging.info("[RawInput] Registered")

        while _running.is_set():
            win32gui.PumpWaitingMessages()
            win32api.Sleep(5)

    except Exception as exc:
        _start_error = exc
        logging.exception("[RawInput] Failed")

    finally:
        _running.clear()

        if _hwnd:
            try:
                win32gui.DestroyWindow(_hwnd)
            except Exception:
                logging.exception("[RawInput] DestroyWindow failed")
            finally:
                _hwnd = None

        _ready.set()
        logging.info("[RawInput] Stopped")


def start():
    global _thread

    if _thread and _thread.is_alive():
        return

    _running.clear()
    _ready.clear()
    _start_error = None

    _thread = threading.Thread(
        target=run,
        name="MYMODS-RawInput",
        daemon=False
    )
    _thread.start()

    if not _ready.wait(timeout=5):
        raise TimeoutError("RawInput initialization timed out")

    if _start_error:
        raise RuntimeError("RawInput initialization failed") from _start_error


def stop():
    _running.clear()


def join(timeout=None):
    if _thread and _thread.is_alive():
        _thread.join(timeout)

    return not (_thread and _thread.is_alive())
