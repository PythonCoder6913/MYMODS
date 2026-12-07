import os
import hashlib
import sys
from convert_audio import (
    convert_to_wav,
    get_audio_duration
)

from PySide6.QtCore import Qt, QTimer, QLockFile
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtGui import QIcon
from PySide6.QtWidgets import (
    QApplication, QMainWindow, QWidget,
    QVBoxLayout, QHBoxLayout, QLabel,
    QCheckBox, QPushButton, QSlider,
    QFileDialog, QSystemTrayIcon, QMenu,
    QMessageBox, QComboBox
)

from pathlib import Path
from audio import AudioPlayer
from mouse_listener import MouseListener
from settings import Settings

def resource_path(relative_path):
    base_path = getattr(
        sys,
        "_MEIPASS",
        Path(__file__).resolve().parent
    )

    return str(Path(base_path) / relative_path)

class ClickSoundApp(QMainWindow):

    def __init__(self):
        super().__init__()

        self.setWindowTitle("ClickSound")
        self.setWindowIcon(
            QIcon(resource_path("icons/ClickSound.ico"))
        )
        self.setMinimumSize(400, 310)

        # Initialize modules
        self.settings = Settings()
        self.audio = AudioPlayer()
        self.mouse_listener = MouseListener(self.audio)

        self.exiting = False

        # Build interface
        self.build_ui()

        # Initialize tray
        self.build_tray()

        # Load saved configuration
        self.load_settings()

    def change_auto_start(self, checked):
        self.settings.set("auto_start", checked)

    def update_browse_visibility(self):
        self.down_browse_button.setVisible(
            self.down_combo.currentText() == "Custom"
        )

        self.up_browse_button.setVisible(
            self.up_combo.currentText() == "Custom"
        )

    def get_converted_path(self, sound_type, source_path):
        source = Path(source_path).resolve()
        stat = source.stat()

        identity = (
            f"{source}|{stat.st_size}|{stat.st_mtime_ns}"
        )

        file_hash = hashlib.sha256(
            identity.encode("utf-8")
        ).hexdigest()[:16]

        data_dir = Path(
            os.environ.get(
                "LOCALAPPDATA",
                str(Path.home() / "AppData" / "Local")
            )
        ) / "ClickSound" / "converted"

        data_dir.mkdir(parents=True, exist_ok=True)

        return data_dir / f"{sound_type}_{file_hash}.wav"


    def get_playable_custom_path(self, sound_type, source_path):
        source = Path(source_path).resolve()

        if not source.is_file():
            raise FileNotFoundError(
                f"Audio file not found: {source}"
            )

        extension = source.suffix.lower()

        if extension == ".wav":
            return source

        if extension not in [".mp3", ".mp4"]:
            raise ValueError(
                "Unsupported audio format. "
                "Please select WAV, MP3 or MP4."
            )

        output_path = self.get_converted_path(
            sound_type,
            source
        )

        if not output_path.is_file() or output_path.stat().st_size == 0:
            output_path.unlink(missing_ok=True)

            try:
                convert_to_wav(
                    source,
                    output_path
                )
            except Exception:
                output_path.unlink(missing_ok=True)
                raise

        if not output_path.is_file() or output_path.stat().st_size == 0:
            output_path.unlink(missing_ok=True)
            raise RuntimeError("Audio conversion failed.")

        return output_path


    def load_custom_sound(self, sound_type, source_path):
        playable_path = self.get_playable_custom_path(
            sound_type,
            source_path
        )

        self.audio.load_sound(
            sound_type,
            "Custom",
            str(playable_path)
        )

    def save_background_setting(self, state):
        self.settings.set(
            "run_in_background",
            bool(state)
        )

    def build_ui(self):
        central = QWidget()
        self.setCentralWidget(central)

        layout = QVBoxLayout(central)
        layout.setSpacing(14)

        title = QLabel("ClickSound")
        title.setStyleSheet("font-size: 24px; font-weight: bold;")
        layout.addWidget(title)

        # Mouse Down
        down_layout = QHBoxLayout()

        down_layout.addWidget(QLabel("Mouse down:"))

        self.down_combo = QComboBox()
        self.down_combo.addItems(["Default", "Custom"])

        self.down_browse_button = QPushButton("Browse")
        self.down_browse_button.clicked.connect(
            lambda: self.browse_custom_sound("mouse_down")
        )

        down_layout.addWidget(self.down_combo, 1)
        down_layout.addWidget(self.down_browse_button)

        layout.addLayout(down_layout)

        # Mouse Up
        up_layout = QHBoxLayout()

        up_layout.addWidget(QLabel("Mouse up (Optional):"))

        self.up_combo = QComboBox()
        self.up_combo.addItems(["None", "Default", "Custom"])

        self.up_browse_button = QPushButton("Browse")
        self.up_browse_button.clicked.connect(
            lambda: self.browse_custom_sound("mouse_up")
        )

        up_layout.addWidget(self.up_combo, 1)
        up_layout.addWidget(self.up_browse_button)

        layout.addLayout(up_layout)

        # Connect dropdowns
        self.down_combo.currentTextChanged.connect(
            lambda mode: self.change_sound("mouse_down", mode)
        )

        self.up_combo.currentTextChanged.connect(
            lambda mode: self.change_sound("mouse_up", mode)
        )

        self.update_browse_visibility()

        # Volume
        volume_layout = QHBoxLayout()

        volume_layout.addWidget(QLabel("Volume"))

        self.volume_slider = QSlider(Qt.Orientation.Horizontal)
        self.volume_slider.setRange(0, 100)
        self.volume_slider.valueChanged.connect(self.change_volume)

        self.volume_label = QLabel("100%")

        volume_layout.addWidget(self.volume_slider, 1)
        volume_layout.addWidget(self.volume_label)

        layout.addLayout(volume_layout)

        # Status
        self.status_label = QLabel("Status: STOPPED")
        layout.addWidget(self.status_label)

        # Auto-start
        self.auto_start_checkbox = QCheckBox(
            "Automatically turn on start mode when runned"
        )

        self.auto_start_checkbox.toggled.connect(
            self.change_auto_start
        )

        layout.addWidget(self.auto_start_checkbox)

        self.run_in_background_checkbox = QCheckBox("Keep running when the window is closed")

        layout.addWidget(self.run_in_background_checkbox)

        self.run_in_background_checkbox.stateChanged.connect(self.save_background_setting)

        # Test button
        test_button = QPushButton("Test Sound")
        test_button.clicked.connect(self.test_sound)
        layout.addWidget(test_button)

        # Start / Stop
        button_layout = QHBoxLayout()

        start_button = QPushButton("Start")
        start_button.clicked.connect(self.start_listener)

        stop_button = QPushButton("Stop")
        stop_button.clicked.connect(self.stop_listener)

        button_layout.addWidget(start_button)
        button_layout.addWidget(stop_button)

        layout.addLayout(button_layout)

    def browse_custom_sound(self, sound_type):
        file_path, _ = QFileDialog.getOpenFileName(
            self,
            "Select Audio File",
            "",
            "Audio Files (*.wav *.mp3 *.mp4)"
        )

        if not file_path:
            return

        try:
            duration = get_audio_duration(file_path)

            if duration > 3:
                answer = QMessageBox.warning(
                    self,
                    "Long Audio Warning",
                    (
                        f"This audio is {duration:.2f} seconds long.\n\n"
                        "Audio longer than 3 seconds may affect "
                        "the user experience.\n\n"
                        "Do you want to continue?"
                    ),
                    QMessageBox.StandardButton.Yes
                    | QMessageBox.StandardButton.Cancel,
                    QMessageBox.StandardButton.Cancel
                )

                if answer != QMessageBox.StandardButton.Yes:
                    return

            self.load_custom_sound(
                sound_type,
                file_path
            )

            target_combo = (
                self.down_combo if sound_type == "mouse_down"
                else self.up_combo
            )

            target_combo.blockSignals(True)
            target_combo.setCurrentText("Custom")
            target_combo.blockSignals(False)

            self.update_browse_visibility()

            self.settings.set(
                f"{sound_type}_mode", "Custom"
            )


            # Save original file path, not converted WAV
            self.settings.set(
                f"{sound_type}_custom", file_path
            )

            self.status_label.setText("Status: STOPPED")

        except Exception as error:
            QMessageBox.critical(
                self,
                "Audio Error",
                str(error)
            )

    def change_sound(self, sound_type, mode):
        self.update_browse_visibility()

        if mode == "Custom":
            previous_mode = self.settings.get(
                f"{sound_type}_mode",
                "Default" if sound_type == "mouse_down"
                else "None"
            )

            if previous_mode != "Custom":
                self.audio.sounds[sound_type] = None

            self.settings.set(
                f"{sound_type}_mode", "Custom"
            )
            return

        try:
            self.audio.load_sound(
                sound_type,
                mode
            )

            self.settings.set(
                f"{sound_type}_mode", mode
            )

            self.status_label.setText("Status: STOPPED")

        except Exception as error:
            QMessageBox.critical(
                self,
                "Audio Error",
                str(error)
            )

            previous_mode = self.settings.get(
                f"{sound_type}_mode",
                "Default" if sound_type == "mouse_down"
                else "None"
            )

            target_combo = (
                self.down_combo if sound_type == "mouse_down"
                else self.up_combo
            )

            target_combo.blockSignals(True)
            target_combo.setCurrentText(previous_mode)
            target_combo.blockSignals(False)

            self.update_browse_visibility()

    def build_tray(self):
        icon = self.windowIcon()

        self.tray = QSystemTrayIcon(icon, self)
        self.tray.setToolTip("ClickSound")

        menu = QMenu()

        show_action = menu.addAction("Open ClickSound")
        show_action.triggered.connect(self.show_window)

        menu.addSeparator()

        exit_action = menu.addAction("Exit")
        exit_action.triggered.connect(self.exit_app)

        self.tray.setContextMenu(menu)
        self.tray.activated.connect(self.on_tray_activated)

        self.tray.show()

    def load_settings(self):
        volume = self.settings.get("volume", 1.0)
        auto_start = self.settings.get("auto_start", False)

        if not isinstance(volume, (int, float)):
            volume = 1.0

        volume = max(0.0, min(1.0, volume))

        if not isinstance(auto_start, bool):
            auto_start = False

        # Restore volume
        self.volume_slider.blockSignals(True)
        self.volume_slider.setValue(int(volume * 100))
        self.volume_slider.blockSignals(False)
        run_in_background = self.settings.get(
            "run_in_background",
            False
        )

        if not isinstance(run_in_background, bool):
            run_in_background = False

        self.run_in_background_checkbox.setChecked(
            run_in_background
        )

        self.audio.set_volume(volume)
        self.volume_label.setText(f"{int(volume * 100)}%")

        # Restore auto-start
        self.auto_start_checkbox.blockSignals(True)
        self.auto_start_checkbox.setChecked(auto_start)
        self.auto_start_checkbox.blockSignals(False)

        # Restore sound modes
        down_mode = self.settings.get("mouse_down_mode", "Default")
        up_mode = self.settings.get("mouse_up_mode", "None")

        if down_mode not in ["Default", "Custom"]:
            down_mode = "Default"

        if up_mode not in ["None", "Default", "Custom"]:
            up_mode = "None"

        self.down_combo.blockSignals(True)
        self.up_combo.blockSignals(True)

        self.down_combo.setCurrentText(down_mode)
        self.up_combo.setCurrentText(up_mode)

        self.down_combo.blockSignals(False)
        self.up_combo.blockSignals(False)

        # Restore Browse buttons
        self.update_browse_visibility()

        # Load sounds
        self.load_saved_sound("mouse_down", down_mode)
        self.load_saved_sound("mouse_up", up_mode)

        if auto_start and self.audio.sounds["mouse_down"] is not None:
            self.start_listener()

    def load_saved_sound(self, sound_type, mode):
        custom_path = self.settings.get(
            f"{sound_type}_custom", ""
        )

        if mode == "Custom" and not custom_path:
            self.audio.sounds[sound_type] = None
            return

        try:
            if mode == "Custom":
                self.load_custom_sound(
                    sound_type,
                    custom_path
                )
            else:
                self.audio.load_sound(
                    sound_type,
                    mode
                )

        except Exception as error:
            if mode == "Custom":
                QMessageBox.warning(
                    self,
                    "Audio Error",
                    f"Could not load custom audio:\n{error}"
                )

                fallback = (
                    "Default" if sound_type == "mouse_down"
                    else "None"
                )

                target_combo = (
                    self.down_combo if sound_type == "mouse_down"
                    else self.up_combo
                )

                target_combo.blockSignals(True)
                target_combo.setCurrentText(fallback)
                target_combo.blockSignals(False)

                self.settings.set(
                    f"{sound_type}_mode", fallback
                )

                self.audio.load_sound(
                    sound_type,
                    fallback
                )

                self.update_browse_visibility()

            else:
                raise

    def change_volume(self, value):
        volume = value / 100

        self.audio.set_volume(volume)
        self.volume_label.setText(f"{value}%")

        self.settings.set("volume", volume)

    def test_sound(self):
        if self.audio.sounds["mouse_down"] is None:
            QMessageBox.warning(
                self,
                "No Audio",
                "Mouse Down audio is unavailable."
            )
            return

        try:
            self.audio.play_mouse_down()

            if self.audio.sounds["mouse_up"] is not None:
                QTimer.singleShot(
                    150,
                    self.audio.play_mouse_up
                )

        except Exception as error:
            QMessageBox.critical(
                self,
                "Playback Error",
                str(error)
            )

    def start_listener(self):
        if self.audio.sounds["mouse_down"] is None:
            QMessageBox.warning(
                self,
                "No Audio",
                "Mouse Down audio is unavailable."
            )
            return

        try:
            self.mouse_listener.start()
            self.status_label.setText("Status: RUNNING")

        except Exception as error:
            QMessageBox.critical(
                self,
                "Listener Error",
                str(error)
            )

    def stop_listener(self):
        self.mouse_listener.stop()
        self.status_label.setText("Status: STOPPED")

    def show_window(self):
        self.show()
        self.raise_()
        self.activateWindow()

    def on_tray_activated(self, reason):
        if reason == QSystemTrayIcon.ActivationReason.DoubleClick:
            self.show_window()

    def closeEvent(self, event):
        if self.run_in_background_checkbox.isChecked():
            self.hide()
            event.ignore()
            return

        self.exit_app()
        event.accept()

    def exit_app(self):
        if self.exiting:
            return

        self.exiting = True

        self.mouse_listener.stop()
        self.tray.hide()

        self.audio.sounds = {
            "mouse_down": None,
            "mouse_up": None
        }

        import pygame
        pygame.quit()

        QApplication.quit()

if __name__ == "__main__":
    app = QApplication(sys.argv)
    app.setQuitOnLastWindowClosed(False)

    # Application data directory
    data_dir = Path(
        os.environ.get(
            "LOCALAPPDATA",
            str(Path.home() / "AppData" / "Local")
        )
    ) / "ClickSound"

    data_dir.mkdir(
        parents=True,
        exist_ok=True
    )

    server_name = "ClickSound_SingleInstance"

    # Acquire process lock
    lock_path = data_dir / "ClickSound.lock"
    instance_lock = QLockFile(str(lock_path))

    if not instance_lock.tryLock(0):
        # Another instance is starting or already running
        socket = QLocalSocket()
        connected = False

        # Retry because the first instance may still be initializing
        for _ in range(25):
            socket.connectToServer(server_name)

            if socket.waitForConnected(200):
                connected = True
                break

            socket.abort()

            import time
            time.sleep(0.1)

        if connected:
            socket.write(b"show")
            socket.waitForBytesWritten(1000)
            socket.disconnectFromServer()
            sys.exit(0)

        QMessageBox.warning(
            None,
            "ClickSound",
            (
                "Another ClickSound instance is starting "
                "or already running, but could not be contacted."
            )
        )

        sys.exit(1)

    # This process now owns the lock
    server = QLocalServer()

    # Safe to remove stale server information while holding the lock
    QLocalServer.removeServer(server_name)

    if not server.listen(server_name):
        QMessageBox.critical(
            None,
            "Startup Error",
            f"Could not start ClickSound server:\n{server.errorString()}"
        )

        instance_lock.unlock()
        sys.exit(1)

    try:
        window = ClickSoundApp()

        def handle_new_connection():
            while server.hasPendingConnections():
                client = server.nextPendingConnection()

                def receive_message(client=client):
                    message = bytes(client.readAll())

                    if message == b"show":
                        window.show_window()

                    client.disconnectFromServer()
                    client.deleteLater()

                client.readyRead.connect(receive_message)

        server.newConnection.connect(handle_new_connection)

        window.show()

        exit_code = app.exec()

    finally:
        server.close()
        instance_lock.unlock()

    sys.exit(exit_code)