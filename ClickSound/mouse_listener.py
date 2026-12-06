from pynput import mouse


class MouseListener:
    def __init__(self, audio_player):
        self.audio_player = audio_player
        self.listener = None

    def _on_click(self, x, y, button, pressed):
        if button != mouse.Button.left:
            return

        if pressed:
            self.audio_player.play_mouse_down()
        else:
            self.audio_player.play_mouse_up()

    def start(self):
        if not self.listener or not self.listener.is_alive():
            self.listener = mouse.Listener(
                on_click=self._on_click
            )
            self.listener.start()

    def stop(self):
        if self.listener:
            self.listener.stop()
            self.listener = None
