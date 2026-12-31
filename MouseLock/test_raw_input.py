import time
import raw_input

raw_input.start()
print("[TEST] Raw Input started")

try:
    for _ in range(6):
        time.sleep(0.5)
        print("Delta:", raw_input.get_delta())
finally:
    raw_input.stop()
    print("Stopped:", raw_input.join(timeout=3))