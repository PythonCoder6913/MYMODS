import sys
import pygame
from pathlib import Path

class AudioPlayer:
    def __init__(self):
        pygame.mixer.init()
        self.volume = 1.0
        self.channel = pygame.mixer.Channel(0)
        self.sounds = {
            "mouse_down": None,
            "mouse_up": None
        }

    def get_default_path(self, filename):
        if getattr(sys, "frozen", False):
            base_path = Path(sys._MEIPASS)
        else:
            base_path = Path(__file__).resolve().parent

        return base_path / "assets" / filename

    def load_sound(self, sound_type, mode, custom_path=""):
        if sound_type not in self.sounds:
            raise ValueError("Invalid sound type")

        if mode == "None":
            self.sounds[sound_type] = None
            return

        if mode == "Default":
            filenames = {
                "mouse_down": "MouseDown.wav",
                "mouse_up": "MouseUp.wav"
            }

            file_path = self.get_default_path(
                filenames[sound_type]
            )

        elif mode == "Custom":
            if not custom_path:
                raise ValueError("No custom audio file selected")

            file_path = Path(custom_path)

        else:
            raise ValueError("Invalid audio mode")

        if not file_path.is_file():
            raise FileNotFoundError(
                f"Audio file not found: {file_path}"
            )

        sound = pygame.mixer.Sound(str(file_path))
        sound.set_volume(self.volume)

        self.sounds[sound_type] = sound

    def play_mouse_down(self):
        self.channel.stop()

        sound = self.sounds["mouse_down"]

        if sound:
            self.channel.play(sound)


    def play_mouse_up(self):
        self.channel.stop()

        sound = self.sounds["mouse_up"]

        if sound:
            self.channel.play(sound)

    def set_volume(self, volume):
        self.volume = max(0.0, min(1.0, volume))

        for sound in self.sounds.values():
            if sound:
                sound.set_volume(self.volume)