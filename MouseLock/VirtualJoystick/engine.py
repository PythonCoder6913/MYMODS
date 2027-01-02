"""Virtual joystick math prototype.

Physical Raw Input deltas move a virtual stick position. The position determines
direction and position-based speed. When input becomes idle, the stick springs
back toward the origin. No OS cursor movement or game input is generated here.
"""
from __future__ import annotations
from dataclasses import dataclass
import math

@dataclass(frozen=True)
class JoystickState:
    x: float
    y: float
    radius: float
    direction_deg: float
    position_speed: float
    delta_speed: float
    combined_speed: float
    delta_x: float
    delta_y: float

class VirtualJoystick:
    def __init__(self, radius: float, *, delta_to_position: float = 1.0,
                 return_rate: float = 8.0, delta_reference: float = 1600.0,
                 delta_weight: float = 0.35, response_gamma: float = 1.0,
                 deadzone: float = 0.015) -> None:
        if radius <= 0:
            raise ValueError("radius must be positive")
        if return_rate < 0:
            raise ValueError("return_rate cannot be negative")
        if delta_reference <= 0:
            raise ValueError("delta_reference must be positive")
        self.radius_limit = float(radius)
        self.delta_to_position = float(delta_to_position)
        self.return_rate = float(return_rate)
        self.delta_reference = float(delta_reference)
        self.delta_weight = float(delta_weight)
        self.response_gamma = float(response_gamma)
        self.deadzone = float(deadzone)
        self.x = 0.0
        self.y = 0.0

    def reset(self) -> None:
        self.x = self.y = 0.0

    def update(self, dx: float, dy: float, dt: float) -> JoystickState:
        """Integrate raw delta, clamp to the bag, and spring-return when idle."""
        dt = max(0.0, min(float(dt), 0.1))
        dx, dy = float(dx), float(dy)
        if dt > 0:
            self.x += dx * self.delta_to_position
            self.y += dy * self.delta_to_position

        distance = math.hypot(self.x, self.y)
        if distance > self.radius_limit:
            scale = self.radius_limit / distance
            self.x *= scale
            self.y *= scale
            distance = self.radius_limit

        if dx == 0.0 and dy == 0.0 and dt > 0.0:
            decay = math.exp(-self.return_rate * dt)
            self.x *= decay
            self.y *= decay
            distance = math.hypot(self.x, self.y)

        normalized_radius = min(1.0, distance / self.radius_limit)
        if normalized_radius < self.deadzone:
            normalized_radius = 0.0

        position_speed = normalized_radius ** self.response_gamma
        delta_rate = math.hypot(dx, dy) / dt if dt > 0 else 0.0
        delta_speed = min(1.0, delta_rate / self.delta_reference)
        combined_speed = min(
            1.0, position_speed * (1.0 + self.delta_weight * delta_speed)
        )
        direction = math.degrees(math.atan2(self.y, self.x)) % 360.0 if distance > 0 else 0.0

        return JoystickState(
            self.x, self.y, normalized_radius, direction,
            position_speed, delta_speed, combined_speed, dx, dy
        )
