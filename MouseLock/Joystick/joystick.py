"""Virtual joystick state driven only by Raw Input deltas.

Raw Input deltas update the logical position. The position determines the
output direction and speed. A polling tick with no physical movement resets
the stick immediately to center, as required by the MouseLock design.

No Windows input is injected here.
"""
from __future__ import annotations

from dataclasses import dataclass
import math

from .joystick_bag import JoystickBag


@dataclass(frozen=True)
class JoystickState:
    x: float
    y: float
    normalized_x: float
    normalized_y: float
    speed: float
    direction_deg: float
    active: bool


class VirtualJoystick:
    """Convert physical Raw Input deltas into a bounded virtual-stick state."""

    def __init__(self, bag: JoystickBag, *, delta_to_position: float = 1.0) -> None:
        if not math.isfinite(delta_to_position) or delta_to_position <= 0:
            raise ValueError("delta_to_position must be a finite positive number")
        self.bag = bag
        self.delta_to_position = float(delta_to_position)
        self.x = 0.0
        self.y = 0.0

    def reset(self) -> JoystickState:
        self.x = 0.0
        self.y = 0.0
        return self.state()

    def state(self) -> JoystickState:
        normalized_x, normalized_y = self.bag.normalize(self.x, self.y)
        speed = min(1.0, math.hypot(normalized_x, normalized_y))
        active = speed > 0.0
        direction = math.degrees(math.atan2(self.y, self.x)) % 360.0 if active else 0.0
        return JoystickState(
            x=self.x,
            y=self.y,
            normalized_x=normalized_x,
            normalized_y=normalized_y,
            speed=speed,
            direction_deg=direction,
            active=active,
        )

    def update(self, dx: float, dy: float) -> JoystickState:
        """Apply one Raw Input sample; zero delta means immediate center reset."""
        dx = float(dx)
        dy = float(dy)
        if not math.isfinite(dx) or not math.isfinite(dy):
            raise ValueError("Raw Input deltas must be finite numbers")

        if dx == 0.0 and dy == 0.0:
            return self.reset()

        self.x += dx * self.delta_to_position
        self.y += dy * self.delta_to_position
        self.x, self.y = self.bag.clamp(self.x, self.y)
        return self.state()
