
import wave

FILE = r"C:\Users\bachn\MYMODS\ClickSound\MouseClick_Fixed.wav"
OUTPUT_DIR = r"C:\Users\bachn\MYMODS\ClickSound"

# Mốc cắt (giây)
DOWN_START = 0.00
DOWN_END = 0.06

UP_START = 0.06
UP_END = None  # Nếu muốn cắt đến hết file, để None

# Đọc file gốc
with wave.open(FILE, "rb") as wav:
    channels = wav.getnchannels()
    sample_width = wav.getsampwidth()
    sample_rate = wav.getframerate()
    frames = wav.readframes(wav.getnframes())

# Chuyển thời gian thành vị trí byte
bytes_per_frame = channels * sample_width

def get_position(seconds):
    return int(seconds * sample_rate) * bytes_per_frame

# Xác định phạm vi hai âm thanh
down_start = get_position(DOWN_START)
down_end = get_position(DOWN_END)

up_start = get_position(UP_START)
up_end = len(frames) if UP_END is None else get_position(UP_END)

# Tách âm thanh
mouse_down = frames[down_start:down_end]
mouse_up = frames[up_start:up_end]

# Lưu WAV
def save_audio(filename, data):
    with wave.open(filename, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(sample_width)
        wav.setframerate(sample_rate)
        wav.writeframes(data)

save_audio(OUTPUT_DIR + r"\MouseDown.wav", mouse_down)
save_audio(OUTPUT_DIR + r"\MouseUp.wav", mouse_up)

print("Tách âm thanh hoàn tất!")
