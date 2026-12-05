#!/usr/bin/env python3
"""Battery monitor for the Geekworm X1200 UPS (handheld case).

The only process that reads the X1200. Every READ_INTERVAL seconds it reads
the battery gauge over I2C and the external-power signal, writes the result to
STATUS_FILE for backend/server.py (GET /api/battery) to serve to the UI, and
shuts the Pi down cleanly when the battery is nearly empty.

Run by deploy/x1200-monitor.service as root (it calls shutdown). Uses only the
standard library plus smbus2 (Debian package python3-smbus2), so it runs on the
system Python, not the project venv.

The status file looks like:
  {"available": true, "percent": 76.4, "voltage": 3.921, "on_ac": false,
   "charging": false, "minutes_left": 105, "shutting_down": false,
   "updated": 1764770000}
and is just {"available": false, "updated": ...} when no gauge answers (no
X1200, or a development machine), so the UI hides its battery indicator.

Settings (environment variables, all optional; see deploy/handheld.env):
  X1200_I2C_BUS         I2C bus number (default 1)
  X1200_I2C_ADDR        gauge address (default 0x36)
  X1200_PLD_GPIO        GPIO that signals external power (default 6)
  X1200_PLD_ACTIVE_HIGH 1 if that GPIO is high when power is connected
                        (default 1). CHECK ON THE REAL BOARD: unplug the
                        charger and watch "on_ac" flip.
  X1200_SHUTDOWN_V      shut down at or below this cell voltage (default 3.20)
  X1200_SHUTDOWN_PCT    ...or at or below this percentage (default 3)
  X1200_STATUS_FILE     default /run/x1200/status.json
  X1200_READ_INTERVAL   seconds between readings (default 30)

Testing:
  sudo python3 tools/x1200_monitor.py --once          one reading, printed
  sudo X1200_SHUTDOWN_V=3.9 python3 tools/x1200_monitor.py --dry-run
      runs normally but logs instead of shutting down, to test the
      low-battery path on a charged battery
"""

import argparse
import collections
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time


def env_float(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


I2C_BUS = int(env_float("X1200_I2C_BUS", 1))
I2C_ADDR = int(os.environ.get("X1200_I2C_ADDR", "0x36"), 0)
PLD_GPIO = int(env_float("X1200_PLD_GPIO", 6))
PLD_ACTIVE_HIGH = os.environ.get("X1200_PLD_ACTIVE_HIGH", "1") != "0"
SHUTDOWN_V = env_float("X1200_SHUTDOWN_V", 3.20)
SHUTDOWN_PCT = env_float("X1200_SHUTDOWN_PCT", 3)
STATUS_FILE = os.environ.get("X1200_STATUS_FILE", "/run/x1200/status.json")
POWEROFF_FILE = os.environ.get(
    "X1200_POWEROFF_FILE",
    os.path.join(os.path.dirname(STATUS_FILE) or "/run/x1200", "poweroff_request"),
)
RADIOS_OVERRIDE_FILE = os.environ.get(
    "X1200_RADIOS_OVERRIDE_FILE",
    os.path.join(os.path.dirname(STATUS_FILE) or "/run/x1200", "radios_keep_on"),
)
RADIOS_OFF_ON_BATTERY = os.environ.get("RADIOS_OFF_ON_BATTERY", "0") == "1"
READ_INTERVAL = env_float("X1200_READ_INTERVAL", 30)

# Shut down at this voltage even if external power seems connected.
HARD_FLOOR_V = min(SHUTDOWN_V, 3.05)
# Readings in a row at or below the threshold before shutting down, so one
# bad reading under a load spike (Gemma starting up) can't turn the Pi off.
LOW_READINGS_TO_SHUTDOWN = 2
# Seconds between announcing the shutdown in the status file and doing it,
# so the UI (which polls every 10 s when the battery is low) can show it.
SHUTDOWN_NOTICE_S = 15
# Window for the time-left estimate.
RATE_WINDOW_S = 10 * 60
RATE_MIN_SPAN_S = 4 * 60

# MAX17040-family fuel gauge registers (what Geekworm's bat.py reads).
REG_VCELL = 0x02   # 12-bit cell voltage, 1.25 mV per step, left-aligned
REG_SOC = 0x04     # state of charge: high byte %, low byte 1/256 %


def log(msg):
    print(f"[x1200] {msg}", flush=True)


def _swap16(word):
    # SMBus read_word_data returns the low byte first; the gauge sends MSB first.
    return struct.unpack("<H", struct.pack(">H", word))[0]


def voltage_from_raw(word):
    return (_swap16(word) >> 4) * 1.25 / 1000.0


def percent_from_raw(word):
    return min(100.0, _swap16(word) / 256.0)


class Gauge:
    def __init__(self, bus=I2C_BUS, addr=I2C_ADDR):
        self.addr = addr
        try:
            from smbus2 import SMBus
        except ImportError:
            log("smbus2 not installed (apt install python3-smbus2); battery unavailable")
            self.bus = None
            return
        try:
            self.bus = SMBus(bus)
        except OSError as e:
            log(f"I2C bus {bus} unavailable ({e}); is I2C enabled?")
            self.bus = None

    def read(self):
        """(voltage, percent), or None if the gauge doesn't answer."""
        if self.bus is None:
            return None
        try:
            v = voltage_from_raw(self.bus.read_word_data(self.addr, REG_VCELL))
            p = percent_from_raw(self.bus.read_word_data(self.addr, REG_SOC))
        except OSError:
            return None
        if v <= 0.5:          # gauge present but not reporting a cell
            return None
        return v, p


def read_on_ac(gpio=PLD_GPIO, active_high=PLD_ACTIVE_HIGH):
    """True/False for external power, or None if the pin can't be read.

    Uses the pinctrl tool that ships with Raspberry Pi OS, so there's no GPIO
    library to install and it works the same on every kernel.
    """
    try:
        out = subprocess.run(["pinctrl", "get", str(gpio)], capture_output=True,
                             text=True, timeout=3).stdout
        if "| --" in out:
            # On Pi 5 a fresh boot leaves unconfigured GPIOs as "no" (| --);
            # configure as input with no pull so the X1200 PLD signal is read.
            subprocess.run(["pinctrl", "set", str(gpio), "ip", "pn"],
                           check=False, timeout=3,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            out = subprocess.run(["pinctrl", "get", str(gpio)], capture_output=True,
                                 text=True, timeout=3).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    # e.g. " 6: ip    pu | hi // GPIO6 = input"
    level = None
    if "| hi" in out:
        level = True
    elif "| lo" in out:
        level = False
    if level is None:
        return None
    return level if active_high else not level


class RateEstimator:
    """Minutes left from how fast the percentage has dropped recently."""

    def __init__(self):
        self.samples = collections.deque()

    def reset(self):
        self.samples.clear()

    def add(self, t, percent):
        self.samples.append((t, percent))
        while self.samples and t - self.samples[0][0] > RATE_WINDOW_S:
            self.samples.popleft()

    def minutes_left(self, percent):
        if len(self.samples) < 2:
            return None
        (t0, p0), (t1, p1) = self.samples[0], self.samples[-1]
        if t1 - t0 < RATE_MIN_SPAN_S:
            return None
        per_s = (p0 - p1) / (t1 - t0)
        if per_s <= 0:
            return None
        # Count down to the shutdown point, not to 0 %.
        return max(0, round((percent - SHUTDOWN_PCT) / per_s / 60))


def write_status(status, path=STATUS_FILE):
    status = dict(status, updated=int(time.time()))
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".status-")
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(status, f)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)          # atomic: readers never see half a file
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def is_low(voltage, percent):
    return voltage <= SHUTDOWN_V or percent <= SHUTDOWN_PCT


def set_radios(blocked, dry_run=False):
    """Block or unblock Wi-Fi and Bluetooth via rfkill."""
    rfkill = shutil.which("rfkill") or "/usr/sbin/rfkill"
    if blocked:
        log("radios: blocking wifi and bluetooth (on battery)")
    else:
        log("radios: unblocking wifi and bluetooth (external power)")
    if dry_run:
        return
    try:
        subprocess.run(
            [rfkill, "block" if blocked else "unblock", "wifi", "bluetooth"],
            check=False, timeout=5,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except OSError as e:
        log(f"radios: rfkill failed ({e})")


def consume_poweroff_request(path=POWEROFF_FILE):
    """Read and remove a pending power-off request file, or return None."""
    if not os.path.exists(path):
        return None
    try:
        with open(path) as f:
            data = json.load(f)
        if not isinstance(data, dict):
            data = {"reason": "idle"}
    except (OSError, ValueError):
        data = {"reason": "idle"}
    try:
        os.unlink(path)
    except OSError:
        pass
    return data


def perform_shutdown(status, reason, notice_s, dry_run, gauge=None, check_hard_floor=False,
                     action="poweroff", cancel_on_ac=True):
    """Announce shutdown/reboot in STATUS_FILE, wait notice_s, then run systemctl."""
    write_status(dict(status, shutting_down=True, shutdown_reason=reason))
    if notice_s > 0:
        time.sleep(notice_s)
    if cancel_on_ac and read_on_ac() is True:
        if not check_hard_floor or (gauge and (gauge.read() or (0, 0))[0] > HARD_FLOOR_V):
            log("external power connected: shutdown cancelled")
            write_status(dict(status, shutting_down=False))
            return False
    if dry_run:
        log(f"dry run: not running systemctl {action}")
        write_status(dict(status, shutting_down=False))
        return False
    cmd = "reboot" if action == "reboot" else "poweroff"
    subprocess.run(["systemctl", cmd], check=False)
    return True


def build_status(reading, on_ac, minutes_left):
    if reading is None:
        return {"available": False}
    voltage, percent = reading
    return {
        "available": True,
        "percent": round(percent, 1),
        "voltage": round(voltage, 3),
        "on_ac": on_ac,
        # The X1200 doesn't report charging directly: on external power and
        # not yet full is a close enough guess for the UI.
        "charging": bool(on_ac) and percent < 99.5,
        "minutes_left": None if on_ac else minutes_left,
        "shutting_down": False,
    }


def run(once=False, dry_run=False):
    gauge = Gauge()
    rate = RateEstimator()
    low_count = 0
    last_ac = None
    last_radio_blocked = None
    last_logged = 0.0

    while True:
        now = time.time()
        reading = gauge.read()
        on_ac = read_on_ac()

        if on_ac is not last_ac:
            if last_ac is not None:
                log("external power " + ("connected" if on_ac else "disconnected"))
            rate.reset()
            last_ac = on_ac

        if reading is not None and on_ac is False:
            rate.add(now, reading[1])
        status = build_status(reading, on_ac,
                              rate.minutes_left(reading[1]) if reading else None)

        if once:
            print(json.dumps(status, indent=2))
            return 0
        write_status(status)

        def sync_radios():
            nonlocal last_radio_blocked
            if not (RADIOS_OFF_ON_BATTERY and reading is not None and on_ac is not None):
                return
            keep_on = os.path.exists(RADIOS_OVERRIDE_FILE)
            want_blocked = (on_ac is False) and (not keep_on)
            if want_blocked != last_radio_blocked:
                set_radios(want_blocked, dry_run=dry_run)
                last_radio_blocked = want_blocked

        sync_radios()

        if reading is not None and now - last_logged >= 300:
            log(f"{reading[1]:.0f}% {reading[0]:.3f} V, on_ac={on_ac}")
            last_logged = now

        # Don't shut down while external power is connected. If the power pin
        # can't be read (on_ac None), go by the battery alone. A cell this far
        # below the threshold can't be on a working charger, so HARD_FLOOR_V
        # shuts down regardless: it protects against a wrong X1200_PLD_* setting.
        if reading is not None and ((on_ac is not True and is_low(*reading))
                                    or reading[0] <= HARD_FLOOR_V):
            low_count += 1
        else:
            low_count = 0

        if low_count >= LOW_READINGS_TO_SHUTDOWN:
            v, p = reading
            log(f"battery empty ({p:.0f}%, {v:.3f} V): shutting down in {SHUTDOWN_NOTICE_S} s")
            if perform_shutdown(status, reason="low_battery", notice_s=SHUTDOWN_NOTICE_S,
                                dry_run=dry_run, gauge=gauge, check_hard_floor=True):
                return 0
            low_count = 0

        deadline = time.time() + READ_INTERVAL
        while True:
            sync_radios()
            req = consume_poweroff_request()
            if req is not None:
                action = str(req.get("action") or "poweroff")
                reason = str(req.get("reason") or "idle")
                if action == "poweroff" and reason == "idle" and read_on_ac() is True:
                    log("idle power-off ignored: external power connected")
                else:
                    log(f"{action} requested ({reason})")
                    if perform_shutdown(
                        status, reason=reason, notice_s=2, dry_run=dry_run,
                        action=action, cancel_on_ac=(action == "poweroff" and reason == "idle"),
                    ):
                        return 0
            remaining = deadline - time.time()
            if remaining <= 0:
                break
            time.sleep(min(1.0, remaining))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--once", action="store_true", help="print one reading and exit")
    ap.add_argument("--dry-run", action="store_true",
                    help="log instead of shutting down when the battery is empty")
    args = ap.parse_args()
    try:
        return run(once=args.once, dry_run=args.dry_run)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
