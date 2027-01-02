# MYMODS Virtual Joystick prototype

This is an isolated experiment. It does not modify the existing MouseLock,
Sandbox bridge, host listener, or game input path.

## First experiment

1. Physical Raw Input deltas move a virtual joystick position.
2. The joystick position determines direction and position-based speed.
3. When physical input becomes idle, the stick springs smoothly toward center.
4. The position is clamped to a circular bag.

The preview displays three telemetry values separately:

- position_speed: speed derived only from normalized joystick position.
- delta_speed: normalized recent physical mouse movement rate.
- combined_speed: experimental candidate:
  position_speed * (1 + delta_weight * delta_speed), capped at 1.

This lets us compare position-only and hybrid behavior before choosing a camera
input response curve. The combined formula and constants are provisional.

## Run

From the MYMODS repository root, run:

    .venv\Scripts\python.exe MouseLock\VirtualJoystick\preview.py

The preview uses the existing MouseLock/raw_input.py, so the repository Python
environment must already have its current pywin32 dependency installed.

## Test math

From the prototype directory, run:

    ..\..\.venv\Scripts\python.exe -m unittest test_engine.py

## Important limitations

- The circle is visible only in this diagnostic preview. It represents the
  planned invisible bag.
- The green dot is a virtual pointer, not the real Windows cursor.
- No cursor warping, clipping, hiding, or synthetic game input is performed.
- delta_to_position, return rate, delta reference, and hybrid weight are
  initial experimental values, not calibrated settings.
- This prototype is intentionally separate from the existing MouseLock path.
