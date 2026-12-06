
import json
from pathlib import Path


class Settings:
    DEFAULT_SETTINGS = {
        "mouse_down_mode": "Default",
        "mouse_down_custom": "",

        "mouse_up_mode": "None",
        "mouse_up_custom": "",

        "volume": 1.0,
        "auto_start": False,
        "run_in_background": False
    }

    def __init__(self, file_path=None):
        if file_path is None:
            config_dir = (
                Path.home()
                / "AppData"
                / "Roaming"
                / "ClickSound"
            )

            config_dir.mkdir(parents=True, exist_ok=True)
            self.file_path = config_dir / "settings.json"
        else:
            self.file_path = Path(file_path)

        self.data = self.DEFAULT_SETTINGS.copy()

        self.load()

    def load(self):
        if not self.file_path.exists():
            self.save()
            return

        try:
            with self.file_path.open("r", encoding="utf-8") as file:
                loaded = json.load(file)

            if isinstance(loaded, dict):
                migrated = "mouse_down_mode" not in loaded

                if migrated:
                    old_audio = loaded.get("audio_file", "")
                    if old_audio:
                        self.data["mouse_down_mode"] = "Custom"
                        self.data["mouse_down_custom"] = old_audio

                    loaded.pop("audio_file", None)

                self.data.update(loaded)

                if migrated:
                    self.save()

        except (json.JSONDecodeError, OSError):
            self.data = self.DEFAULT_SETTINGS.copy()

    def save(self):
        with self.file_path.open("w", encoding="utf-8") as file:
            json.dump(
                self.data,
                file,
                indent=4,
                ensure_ascii=False
            )

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, key, value):
        self.data[key] = value
        self.save()
