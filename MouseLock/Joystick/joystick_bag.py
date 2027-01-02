"""Geometry for the invisible circular joystick bag.

The bag is a logical region only. This module does not draw or move a cursor.
"""
from __future__ import annotations

from dataclasses import dataclass
import math


@dataclass(frozen=True)
class JoystickBag:
    """A circular movement boundary centered at the logical origin."""

    radius: float

    def __post_init__(self) -> None:
        if not math.isfinite(self.radius) or self.radius <= 0:
            raise ValueError("radius must be a finite positive number")

    @classmethod
    def from_screen_size(cls, width: int | float, height: int | float) -> "JoystickBag":
        """Build a bag with radius one quarter of center-to-nearest-edge distance."""
        width = float(width)
        height = float(height)
        if not math.isfinite(width) or not math.isfinite(height) or width <= 0 or height <= 0:
            raise ValueError("screen width and height must be finite positive numbers")
        return cls(min(width, height) / 8.0)

    def clamp(self, x: float, y: float) -> tuple[float, float]:
        """Keep a position inside the circle without changing its direction."""
        x = float(x)
        y = float(y)
        if not math.isfinite(x) or not math.isfinite(y):
            raise ValueError("position coordinates must be finite numbers")
        distance = math.hypot(x, y)
        if distance <= self.radius:
            return x, y
        scale = self.radius / distance
        return x * scale, y * scale

    def normalize(self, x: float, y: float) -> tuple[float, float]:
        """Return clamped coordinates in the range [-1, 1]."""
        x, y = self.clamp(x, y)
        return x / self.radius, y / self.radius
