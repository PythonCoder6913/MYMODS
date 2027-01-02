import math
import unittest
from engine import VirtualJoystick

class VirtualJoystickTests(unittest.TestCase):
    def test_delta_moves_virtual_stick(self):
        stick = VirtualJoystick(100)
        state = stick.update(20, -10, 0.01)
        self.assertAlmostEqual(state.x, 20)
        self.assertAlmostEqual(state.y, -10)
        self.assertGreater(state.position_speed, 0)

    def test_position_is_clamped_to_circle(self):
        stick = VirtualJoystick(100)
        state = stick.update(300, 400, 0.01)
        self.assertAlmostEqual(math.hypot(state.x, state.y), 100)
        self.assertLessEqual(state.radius, 1.0)

    def test_idle_returns_toward_center(self):
        stick = VirtualJoystick(100, return_rate=8)
        stick.update(60, 0, 0.01)
        before = abs(stick.x)
        state = stick.update(0, 0, 0.05)
        self.assertLess(abs(state.x), before)

    def test_combined_speed_includes_delta_boost(self):
        stick = VirtualJoystick(100, delta_weight=0.35)
        state = stick.update(40, 0, 0.01)
        self.assertGreaterEqual(state.combined_speed, state.position_speed)

    def test_center_has_zero_position_speed(self):
        stick = VirtualJoystick(100)
        state = stick.update(0, 0, 0.016)
        self.assertEqual(state.position_speed, 0.0)
        self.assertEqual(state.combined_speed, 0.0)

if __name__ == "__main__":
    unittest.main()
