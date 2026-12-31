
import time
import center_lock

print("[TEST] Starting...")
center_lock.start()

print("[TEST] Running:", center_lock._running.is_set())
print("[TEST] Active:", center_lock._active.is_set())

time.sleep(2)

center_lock.stop()
print("[TEST] Stopping...")

print("[TEST] Stopped:", center_lock.join(timeout=3))
print("[TEST] Running:", center_lock._running.is_set())
