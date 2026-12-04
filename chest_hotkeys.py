import os
import threading
import keyboard
import requests
import winsound

FROGBOT_URL = os.environ.get("FROGBOT_URL", "https://frogbot0.work.gd/api/chests/action")
CHEST_API_KEY = os.environ.get("CHEST_API_KEY", "")

pending_delta = 0
lock = threading.Lock()
timer = None

def flush_delta():
    global pending_delta
    with lock:
        delta = pending_delta
        pending_delta = 0

    if delta == 0:
        return

    action = "add" if delta > 0 else "remove"
    amount = abs(delta)

    try:
        headers = {"x-api-key": CHEST_API_KEY} if CHEST_API_KEY else {}
        res = requests.post(FROGBOT_URL, json={"action": action, "value": amount}, headers=headers, timeout=4)
        data = res.json()
        print(f"✅ Logged to Discord & OBS [{action.upper()} {amount}] -> Total: {data.get('count')} (Today: {data.get('dailyChests')})")
    except Exception as e:
        with lock:
            pending_delta += delta
        print(f"⚠️ Could not reach FrogBot0: {e}")

def on_key(amount, freq):
    global pending_delta, timer
    threading.Thread(target=winsound.Beep, args=(freq, 75), daemon=True).start()
    with lock:
        pending_delta += amount
        if timer:
            timer.cancel()
        timer = threading.Timer(0.6, flush_delta)
        timer.start()

pressed_scancodes = set()

def on_keyboard_event(e):
    if e.event_type == keyboard.KEY_DOWN:
        if e.scan_code in (78, 13) and e.scan_code not in pressed_scancodes:
            pressed_scancodes.add(e.scan_code)
            on_key(1, 1250)
        elif e.scan_code in (74, 12) and e.scan_code not in pressed_scancodes:
            pressed_scancodes.add(e.scan_code)
            on_key(-1, 450)
    elif e.event_type == keyboard.KEY_UP:
        pressed_scancodes.discard(e.scan_code)

keyboard.hook(on_keyboard_event)

print("🐸 FrogBot0 Silent Hotkeys Active! (Logs to Discord #twitch-logs & OBS only)")
keyboard.wait()