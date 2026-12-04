#!/usr/bin/env python3
"""Hold a GPIO at a given PWM duty cycle until SIGTERM/SIGINT.

Runs on the system Python (/usr/bin/python3) using python3-lgpio so the
project venv and hashed requirements.txt stay unchanged. Used by
backend/server.py for smooth idle backlight dimming on GPIO 18.
"""

import argparse
import signal
import sys
import threading


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("gpio", type=int, help="BCM GPIO pin number (e.g. 18)")
    ap.add_argument("percent", type=float, help="Duty cycle percentage (1-99)")
    ap.add_argument("--freq", type=float, default=500.0, help="PWM frequency in Hz (default 500)")
    args = ap.parse_args()

    duty = max(0.0, min(100.0, args.percent))
    import lgpio

    stop = threading.Event()

    def _on_signal(_signum, _frame):
        stop.set()

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    try:
        h = lgpio.gpiochip_open(0)
    except Exception:
        h = lgpio.gpiochip_open(4)

    try:
        lgpio.gpio_claim_output(h, args.gpio, 1)
        lgpio.tx_pwm(h, args.gpio, args.freq, duty)
        stop.wait()
    finally:
        try:
            lgpio.tx_pwm(h, args.gpio, args.freq, 0)
            lgpio.gpio_free(h, args.gpio)
        except Exception:
            pass
        lgpio.gpiochip_close(h)
    return 0


if __name__ == "__main__":
    sys.exit(main())
