""""Live visual preview for the MYMODS virtual joystick prototype.

Run from the repository root:
    .venv\\Scripts\\python.exe MouseLock\\VirtualJoystick\\preview.py

This preview reads physical Raw Input and draws a virtual stick. It does not
move the Windows cursor, inject input into a game, or change MouseLock.
"""
from __future__ import annotations
import sys
import time
from pathlib import Path
import tkinter as tk
from tkinter import ttk

MOUSELOCK_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(MOUSELOCK_DIR))
import raw_input  # noqa: E402
from VirtualJoystick.engine import VirtualJoystick  # noqa: E402


class JoystickPreview:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("MYMODS - Virtual Joystick Prototype")
        self.root.geometry("760x620")
        self.root.minsize(640, 540)
        self.canvas_size = 440
        self.center = self.canvas_size / 2
        self.bag_radius = 165.0
        self.stick_radius = 10.0

        # The real bag radius is one quarter of the center-to-nearest-edge
        # distance: one eighth of the smaller desktop dimension.
        screen_w = root.winfo_screenwidth()
        screen_h = root.winfo_screenheight()
        self.screen_bag_radius = min(screen_w, screen_h) / 8.0
        self.display_scale = self.bag_radius / self.screen_bag_radius
        self.joystick = VirtualJoystick(
            self.screen_bag_radius, delta_to_position=1.0, return_rate=8.0,
            delta_reference=1600.0, delta_weight=0.35, response_gamma=1.0
        )
        self.last_tick = time.perf_counter()
        self.running = True
        self.raw_started = False

        outer = ttk.Frame(root, padding=12)
        outer.pack(fill="both", expand=True)
        ttk.Label(outer, text="Virtual Joystick / Delta + Position",
                  font=("Segoe UI", 16, "bold")).pack(anchor="w")
        ttk.Label(
            outer,
            text=("Move the physical mouse. The green dot is the virtual stick; "
                  "release the mouse to watch it spring back."),
            wraplength=700
        ).pack(anchor="w", pady=(4, 10))

        body = ttk.Frame(outer)
        body.pack(fill="both", expand=True)
        self.canvas = tk.Canvas(
            body, width=self.canvas_size, height=self.canvas_size,
            background="#171a20", highlightthickness=0
        )
        self.canvas.pack(side="left", padx=(0, 14))
        panel = ttk.Frame(body, width=250)
        panel.pack(side="left", fill="both", expand=True)

        self.values: dict[str, tk.StringVar] = {}
        for key, label in (
            ("position", "Position"), ("direction", "Direction"),
            ("position_speed", "Position speed"), ("delta_speed", "Delta speed"),
            ("combined_speed", "Combined speed"), ("delta", "Raw delta / tick"),
            ("state", "State")
        ):
            ttk.Label(panel, text=label, font=("Segoe UI", 9, "bold")).pack(
                anchor="w", pady=(7, 0)
            )
            value = tk.StringVar(value="-")
            self.values[key] = value
            ttk.Label(panel, textvariable=value, font=("Consolas", 10),
                      wraplength=245).pack(anchor="w")

        ttk.Separator(panel).pack(fill="x", pady=12)
        ttk.Label(
            panel,
            text=("Combined speed is experimental: position speed × "
                  "(1 + 0.35 × delta speed). Both component values remain visible."),
            wraplength=245
        ).pack(anchor="w")

        ttk.Button(outer, text="Reset joystick", command=self.reset).pack(
            anchor="w", pady=(8, 0)
        )
        ttk.Label(
            outer, text="ESC closes preview. This is telemetry only, not game input.",
            foreground="#666666"
        ).pack(anchor="w", pady=(6, 0))

        self.root.bind("<Escape>", lambda _event: self.close())
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.draw_bag()
        try:
            raw_input.start()
            self.raw_started = True
            self.values["state"].set("Raw Input active")
        except Exception as exc:
            self.values["state"].set(f"Raw Input failed: {exc}")
        self.root.after(8, self.tick)

    def draw_bag(self) -> None:
        c = self.canvas
        cx = cy = self.center
        r = self.bag_radius
        c.create_oval(cx-r, cy-r, cx+r, cy+r, outline="#6f7785",
                      width=2, dash=(5, 4))
        c.create_line(cx-r-18, cy, cx+r+18, cy, fill="#343b46")
        c.create_line(cx, cy-r-18, cx, cy+r+18, fill="#343b46")
        c.create_oval(cx-4, cy-4, cx+4, cy+4, fill="#d6dbe3", outline="")
        self.vector = c.create_line(cx, cy, cx, cy, fill="#54d68b", width=3)
        self.dot = c.create_oval(cx-10, cy-10, cx+10, cy+10,
                                 fill="#54d68b", outline="#e8fff1", width=2)
        c.create_text(cx, cy+r+25, text="BAG AREA (shown for testing)",
                      fill="#aeb6c3", font=("Segoe UI", 9))

    def reset(self) -> None:
        self.joystick.reset()
        self.update_display(0.0, 0.0, 0.0)

    def update_display(self, dx: float, dy: float, dt: float) -> None:
        state = self.joystick.update(dx, dy, dt)
        px = self.center + state.x * self.display_scale
        py = self.center + state.y * self.display_scale
        self.canvas.coords(self.vector, self.center, self.center, px, py)
        self.canvas.coords(self.dot, px-10, py-10, px+10, py+10)
        self.values["position"].set(f"x={state.x:7.1f}, y={state.y:7.1f} units")
        self.values["direction"].set(f"{state.direction_deg:6.1f}°")
        self.values["position_speed"].set(f"{state.position_speed:.3f}")
        self.values["delta_speed"].set(f"{state.delta_speed:.3f}")
        self.values["combined_speed"].set(f"{state.combined_speed:.3f}")
        self.values["delta"].set(f"dx={state.delta_x:.0f}, dy={state.delta_y:.0f}")

    def tick(self) -> None:
        if not self.running:
            return
        now = time.perf_counter()
        dt = now - self.last_tick
        self.last_tick = now
        dx = dy = 0
        if self.raw_started:
            dx, dy = raw_input.get_delta()
        self.update_display(dx, dy, dt)
        self.root.after(8, self.tick)

    def close(self) -> None:
        self.running = False
        if self.raw_started:
            raw_input.stop()
            raw_input.join(timeout=2)
        self.root.destroy()


def main() -> None:
    root = tk.Tk()
    JoystickPreview(root)
    root.mainloop()


if __name__ == "__main__":
    main()
