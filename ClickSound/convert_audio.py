import subprocess
import imageio_ffmpeg
import re
from pathlib import Path

def get_audio_duration(input_file):
    input_file = Path(input_file)

    if not input_file.is_file():
        raise FileNotFoundError(
            f"Audio file not found: {input_file}"
        )

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    result = subprocess.run(
        [
            ffmpeg,
            "-hide_banner",
            "-progress", "pipe:1",
            "-nostats",
            "-i", str(input_file),
            "-map", "0:a:0",
            "-f", "null",
            "-"
        ],
        capture_output=True,
        text=True
    )

    if result.returncode != 0:
        raise RuntimeError(
            "Cannot read audio duration. "
            + result.stderr[-1000:]
        )

    match = re.findall(
        r"out_time_us=(\d+)",
        result.stdout
    )

    if not match:
        raise RuntimeError(
            "Cannot determine audio duration."
        )

    return int(match[-1]) / 1_000_000


def convert_to_wav(
    input_file,
    output_file,
    start_time=0.0,
    volume=1.0
):
    input_file = Path(input_file)
    output_file = Path(output_file)

    if not input_file.is_file():
        raise FileNotFoundError(
            f"Input file not found: {input_file}"
        )

    output_file.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-ss", str(start_time),
            "-i", str(input_file),
            "-vn",
            "-af", f"volume={volume}",
            "-acodec", "pcm_s16le",
            "-ar", "44100",
            "-ac", "2",
            str(output_file)
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE
    )

    return output_file
