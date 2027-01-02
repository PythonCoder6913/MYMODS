"""Transform joystick state into normalized relative mouse output.

This is the boundary between joystick math and the future Windows Input
Layer. It deliberately does not call SendInput or any other OS input API.
"""
from __future__ import annotations

from dataclasses import dataclass
import math

try:  # Support both "MouseLock.transform" and MouseLock-on-sys.path imports.
    from .Joystick.joystick import JoystickState
except ImportError:
    from Joystick.joystick import JoystickState


@dataclass(frozen=True)
class MouseOutput:
    """Normalized relative output; each axis is in [-1, 1]."""

    dx: float
    dy: float
    speed: float
    direction_deg: float


def transform_state(state: JoystickState, *, sensitivity: float = 1.0) -> MouseOutput:
    """Map joystick position to a normalized output vector.

    The joystick engine already derives speed and direction from position.
    This function does not add Raw Input speed a second time.
    """
    sensitivity = float(sensitivity)
    if not math.isfinite(sensitivity) or sensitivity < 0:
        raise ValueError("sensitivity must be a finite non-negative number")

    dx = max(-1.0, min(1.0, state.normalized_x * sensitivity))
    dy = max(-1.0, min(1.0, state.normalized_y * sensitivity))
    return MouseOutput(
        dx=dx,
        dy=dy,
        speed=min(1.0, state.speed * sensitivity),
        direction_deg=state.direction_deg,
    )
