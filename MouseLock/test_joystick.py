import math
import unittest

try:
    from .Joystick.joystick import VirtualJoystick
    from .Joystick.joystick_bag import JoystickBag
    from .transform import transform_state
except ImportError:
    from Joystick.joystick import VirtualJoystick
    from Joystick.joystick_bag import JoystickBag
    from transform import transform_state


class JoystickBagTests(unittest.TestCase):
    def test_radius_uses_one_eighth_of_shorter_screen_dimension(self):
        bag = JoystickBag.from_screen_size(1920, 1080)
        self.assertEqual(bag.radius, 135.0)

    def test_clamp_preserves_direction_and_limits_radius(self):
        bag = JoystickBag(10)
        x, y = bag.clamp(30, 40)
        self.assertAlmostEqual(math.hypot(x, y), 10)
        self.assertAlmostEqual(x / y, 3 / 4)


class VirtualJoystickTests(unittest.TestCase):
    def setUp(self):
        self.stick = VirtualJoystick(JoystickBag(100))

    def test_raw_delta_updates_position(self):
        state = self.stick.update(30, -40)
        self.assertEqual((state.x, state.y), (30, -40))
        self.assertAlmostEqual(state.speed, 0.5)

    def test_position_is_clamped_to_bag(self):
        state = self.stick.update(300, 400)
        self.assertAlmostEqual(math.hypot(state.x, state.y), 100)
        self.assertEqual(state.speed, 1.0)

    def test_zero_delta_resets_immediately(self):
        self.stick.update(60, 0)
        state = self.stick.update(0, 0)
        self.assertEqual((state.x, state.y, state.speed), (0, 0, 0))
        self.assertFalse(state.active)

    def test_direction_comes_from_joystick_position(self):
        state = self.stick.update(0, 25)
        self.assertAlmostEqual(state.direction_deg, 90)

    def test_transform_uses_position_output_without_second_delta_path(self):
        state = self.stick.update(50, 0)
        output = transform_state(state)
        self.assertEqual((output.dx, output.dy), (0.5, 0.0))
        self.assertEqual(output.speed, state.speed)

    def test_transform_sensitivity_is_bounded(self):
        state = self.stick.update(100, 0)
        output = transform_state(state, sensitivity=4)
        self.assertEqual((output.dx, output.dy, output.speed), (1.0, 0.0, 1.0))


if __name__ == "__main__":
    unittest.main()
