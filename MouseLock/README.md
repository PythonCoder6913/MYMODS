# MouseLock input pipeline

## Current module layout

```text
MouseLock/
├── raw_input.py
├── transform.py
└── Joystick/
    ├── __init__.py
    ├── joystick.py
    └── joystick_bag.py
```

The intended data flow is:

`Physical Mouse -> raw_input.py -> Joystick Engine -> transform.py -> Windows Input Layer -> Game`

### Module responsibilities

- `raw_input.py` receives Windows Raw Input mouse deltas.
- `Joystick/joystick_bag.py` defines the invisible circular movement boundary. Its default geometry is one eighth of the shorter desktop dimension as the radius.
- `Joystick/joystick.py` consumes Raw Input deltas, updates and clamps Position, then derives Speed and Direction from Position. A zero-delta polling sample resets Position to the center immediately.
- `transform.py` converts the joystick state into normalized relative output values. It does not calculate a second, independent Raw Input speed path.
- The Windows Input Layer is not implemented by this prototype.

## Important Windows input limitation

The existing `raw_input.py` registers with `RIDEV_INPUTSINK` and receives Raw Input in the background. That does **not** globally block physical mouse input from reaching a focused game. Raw Input registration and `RIDEV_NOLEGACY` do not provide system-wide exclusive ownership of the mouse.

Therefore this branch does not claim that physical input is isolated from the game yet. That behavior requires a separate, carefully tested Windows input-capture decision before wiring the output into a game.

## Integration boundary

The existing `listener.py` and `center_lock.py` are intentionally unchanged. At present, `raw_input.get_delta()` drains a shared accumulator, and the existing Center Lock worker also consumes it. The new joystick must not be started beside that consumer and assumed to receive the same deltas. Integration will require replacing or coordinating the old consumer deliberately.

The older `VirtualJoystick/` experiment is retained unchanged as a reference until the new engine is reviewed.

## Tests

From the repository root:

```powershell
.venv\Scripts\python.exe -m unittest discover -s MouseLock -p test_joystick.py
```

These tests cover bag geometry, circular clamping, position-derived speed and direction, immediate idle reset, and normalized transformation. They do not test Windows input capture or game behavior.
