# Software plan for the battery case

The compact handheld case (v2) adds new hardware to the kiosk:

- **Geekworm X1200 UPS** under the Pi, with two 18650 cells in parallel (one cell's voltage, 4.2 V full). It boosts to 5.1 V for the Pi and is charged through its own USB-C port on the side of the case.
- **Seeed reSpeaker Flex XVF3800 Linear**, the USB version without the ESP32 (part 100099135). The four-mic strip sits under the top of the case, and the core board connects to a Pi USB-A port. It shows up as one USB sound card that does echo cancellation, noise suppression and gain control in hardware.
- **Two 40 mm 8 Ω speakers** in parallel (4 Ω), one in each end of the case, driven by the reSpeaker's amplifier.
- **A power button** on the case end, wired in parallel with the X1200's onboard button. It acts like the Pi 5's own power button.

This plan lists the software changes the case needs, in the order they should be done. Phase 1 must be finished before the device runs on battery unattended, because without it the cells can run flat mid-write and corrupt the SD card.

**Status:** phases 1–4 (items 1–5) are implemented. Set them up with `./deploy-pi.sh --handheld`, which is off by default because `PSU_MAX_CURRENT=5000` is only safe with a supply that can really deliver 5 A. Settings (volume, battery thresholds, power-pin polarity, idle/backlight timers) live in `.env.handheld` in the project folder, copied from `deploy/handheld.env`. Discharge measurements (Phase 4 item 7) and the hardware checklist are still pending.

**Still to check on the real hardware:**
- the power-pin polarity (`X1200_PLD_ACTIVE_HIGH`)
- the gauge readings against a multimeter
- the volume numbers, by ear
- the rest of the testing checklist below

## Phase 1: X1200 setup and safe shutdown

### One-time Pi configuration

`deploy-pi.sh --handheld` does all of these:

1. **Enable I2C.** Run `sudo raspi-config nonint do_i2c 0`. The X1200's battery gauge is on I2C bus 1 at address `0x36`. `sudo i2cdetect -y 1` should list `36`. If it doesn't, the X1200's spring pins aren't making contact with the Pi.
2. **Bootloader settings.** In `sudo rpi-eeprom-config -e`:
   - `PSU_MAX_CURRENT=5000`. The X1200 can supply 5 A, but it can't tell the Pi so the way a USB-C PD supply does. Without this line the Pi warns about the power supply and limits the current to its USB ports.
   - `POWER_OFF_ON_HALT=1` makes the Pi turn its 5 V outputs off after shutdown, so nothing keeps draining the cells.

   The script should only change these if they're missing, and say that a reboot is needed.
3. **USB current.** Add `usb_max_current_enable=1` to `/boot/firmware/config.txt`. The reSpeaker, including its speaker amplifier, is powered from a USB port.
4. **Packages.** It installs `python3-smbus2` and `i2c-tools` from apt. The monitor runs on the system Python, so the hashed `requirements.txt` doesn't change.

### Battery monitor service

Add a small service that is the only thing reading the X1200. Then the web server, the UI and the shutdown logic all use one set of readings and never compete for the I2C bus.

- **`tools/x1200_monitor.py`**, run by **`deploy/x1200-monitor.service`** as root, because it needs to call `shutdown`. It runs on the system Python with `smbus2`, and reads the power pin with Raspberry Pi OS's `pinctrl` tool, so it needs no GPIO library.
- **Every 30 s it reads:**
  - Cell voltage and state of charge from the gauge at `0x36`. The gauge is a Maxim chip in the MAX17040 family: VCELL is register `0x02` and SOC is register `0x04`, which is what Geekworm's `bat.py` reads. Check this against Geekworm's script on the real board.
  - Whether external power is present. Community scripts use GPIO 6 as the X1200's power-loss signal. `read_on_ac()` configures GPIO 6 as an input (`pinctrl set 6 ip pn`) if it is unconfigured (`no` / `| --`) after boot. Check its polarity on the real board before relying on it.
- **It writes** `/run/x1200/status.json` atomically (write to a temp file, then rename), for example:

  ```json
  {"available": true, "percent": 76, "voltage": 3.92, "on_ac": false,
   "charging": false, "minutes_left": 105, "updated": 1764770000}
  ```

  `minutes_left` is only an estimate, from how fast the percentage has dropped over the last ~10 minutes. Leave it as `null` until there's enough history, and when on external power.
- **Low-battery shutdown.** Shut down when not on external power and two readings in a row are at or below **3.20 V or 3 %**, whichever comes first. 3.20 V is Geekworm's default. Before shutting down, write `"shutting_down": true` to the status file and wait 15 s, so the UI can show a message.
- **Safety floor.** At or below **3.05 V** it shuts down even if external power seems to be connected. That protects the cells if the power-pin polarity setting is wrong.
- **Testing.** `sudo python3 tools/x1200_monitor.py --once` prints one reading. `--dry-run` with a high `X1200_SHUTDOWN_V` exercises the shutdown path on a charged battery without powering off.
- **If the gauge doesn't answer** (no X1200, development machine), write `{"available": false}` and keep running, so the UI simply hides the battery indicator.

### Power button

Nothing to install. The X1200 button (and the case button) behaves like the Pi 5 power button: press to start, press again for a graceful shutdown, after which the X1200 cuts power. Hold to force off.

**To test:** with Chromium in kiosk mode, check what a single press does. On Raspberry Pi OS with the desktop, one press can open a shutdown menu instead of shutting down at once. If it does, make a single press shut down straight away (desktop power-key setting, or a small `logind` / key-handler rule), since there's no mouse or keyboard to answer a menu.

## Phase 2: Microphones and speakers

Recording and playback both happen in Chromium (`getUserMedia` and `new Audio()`), through PipeWire's default devices. So most of this phase is PipeWire configuration, plus two small code changes.

1. **Make the reSpeaker the default input and output.** `start.sh` does this on every start with `pactl set-default-sink` and `set-default-source`, whenever a reSpeaker is present. That works the same on every WirePlumber version, and does nothing on a setup without one.

   This also matters for echo cancellation. The reSpeaker can only remove its own speaker sound from the mics if playback goes out through the reSpeaker.
2. **Use the speech-recognition channel.** The default USB firmware sends two processed channels: channel 0 is tuned for calls ("conference") and channel 1 for speech recognition ("ASR"). Chromium would mix the two.
   - `deploy/pipewire/91-respeaker-asr.conf` adds a mono virtual source, `respeaker_asr`, that passes only channel 1 (omitting `node.dont-reconnect` so it attaches once WirePlumber exposes the USB card after boot).
   - `deploy-pi.sh --handheld` installs it with the reSpeaker's source name filled in. The reSpeaker must be plugged in during deploy.
3. **Stop Chromium processing the audio again.** `frontend/src/hooks/useAudioRecorder.js` calls `getUserMedia({ audio: true })`, which turns on Chromium's own echo cancellation, noise suppression and automatic gain control. The reSpeaker already does all three, and doing them twice usually makes recognition worse. Request:

   ```js
   getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
   ```

   This applies only when the default microphone's name matches reSpeaker/XVF3800/Seeed, so other microphones keep Chromium's processing. If the request fails, it falls back to `{ audio: true }`.
4. **Cap the volume and lift the XVF3800's `'PCM',1` mixer.**
   - The XVF3800's Linux USB audio defaults `'PCM',1` to `-20 dB` (`40/60`) while PipeWire drives `'PCM',0`. `start.sh` and `deploy-pi.sh --handheld` set `'PCM',1` to `100%` (`0 dB`).
   - `deploy/handheld.env` sets `VOLUME_DEFAULT=0.9` and `VOLUME_MAX=1.0`.
   - Use `wpctl set-volume -l <max>` so the volume can't go above `VOLUME_MAX`.
   - `handle_volume` in `backend/server.py` steps 5 % at a time and clamps to `VOLUME_MAX` (including `pactl` and `amixer` fallbacks).

   Pick the final numbers by ear on the real speakers. The aim is no distortion and no big current spikes on the battery. The speakers are rated 2 W each.
5. **Check speech quality.** The reSpeaker plays at 16 kHz, and the Piper voices are 22 kHz. PipeWire resamples automatically, so nothing breaks, but listen to each language once for dullness or artifacts.
6. **Re-measure recognition with the new mics.** The figures in `docs/stt-measurements.md` come from clean recordings. Record a short set of real phrases through the reSpeaker in a normal room and compare. Watch for clipped word endings, since the reSpeaker's own voice detection and gain control now sit in front of Moonshine's.

## Phase 3: Battery indicator in the web UI

### Backend

- Add `GET /api/battery` to `backend/server.py`. It returns the contents of `/run/x1200/status.json`, plus `"stale": true` if the file is older than 2 minutes. If the file is missing, it returns `{"available": false}`.
- Local requests only, like `/api/volume`.
- No I2C access from the server itself.

### Frontend

- **`frontend/src/hooks/useBattery.js`:** fetches `/api/battery` on load and every 30 s, and pauses while the page is hidden.
- **`frontend/src/components/BatteryIndicator.jsx`:** a small battery icon with the percentage, in a corner of the workspace on the 480 × 320 screen. It mustn't sit in either lane's talk-button area or overlap the visualizer.
  - The fill level follows the percentage.
  - It shows a lightning bolt when `on_ac` is true.
  - It's hidden entirely when `available` is false, so the app looks the same on a desk setup without the UPS.
  - The UI is one colour on the theme background, so low levels use the theme's inversion instead of amber and red: inverted at 20 % or below, inverted and blinking at 10 % or below.
- **Low-battery notice:** a banner like the simple-mode one, in both lanes' languages.
  - When the level first drops to 15 %, it shows "Battery low — plug in soon" for 20 s, or until tapped.
  - At 5 % and below it shows "Battery very low — turning off soon" until the charger is connected.
  - The translations of these messages should be checked by native speakers.
- **Shutdown notice:** when `shutting_down` is true, show a full-screen "Battery empty — shutting down" overlay, so the screen doesn't just go dark.
- **Settings overlay:** add a battery row with percentage, voltage, charging state and the estimated time left (`minutes_left`), for checking runtime.

## Phase 4: Battery-saving features

Expected runtime on two 2200 mAh cells (about 13 Wh usable) is about 2.5–3 h waiting with the screen on, about 2–2.5 h in normal conversation, and about 1.5 h translating nonstop. Running Gemma accounts for most of the draw, so the biggest savings come from not keeping the Pi and the screen fully powered when nobody is using the device.

In order of benefit for the effort:

1. **Idle screen-off.** After a set time with no touch and no talk-button use (`IDLE_SCREEN_OFF_SECONDS`, e.g. 120 s, configurable in Settings), turn the screen's backlight off. Any touch wakes it, and that first touch doesn't press a button.
   - **Confirmed on hardware:** the 52Pi KZ-0060 (MHS35) backlight is controlled by **GPIO 18 (Pin 12)**, active-high (`pinctrl set 18 op dl` turns it off; `pinctrl set 18 no pd` restores it).
   - **Smooth dimming confirmed:** 500 Hz PWM via `lgpio` (`tools/backlight_pwm.py`) dims smoothly without flicker or whine; **20%** (`BACKLIGHT_DIM_PERCENT=20`) is used for idle dimming before screen-off.
2. **Dim before off.** At half the idle time, drop the backlight to `BACKLIGHT_DIM_PERCENT` (20%) via PWM.
3. **Auto power-off when idle on battery.** After `IDLE_POWEROFF_MINUTES` (e.g. 20) with no use and no external power, show a 30 s "Turning off — touch to keep it on" countdown, then shut down cleanly through the same path as the low-battery shutdown. This stops a forgotten device from draining the cells.
4. **Turn off radios that aren't used.** The kiosk runs offline, so Wi-Fi and Bluetooth can be off while on battery: `rfkill block wifi bluetooth` from the monitor service when `on_ac` is false, and unblocked again on external power. Updates and model downloads still work when plugged in. Make this a setting, `RADIOS_OFF_ON_BATTERY=1`, so it can be disabled for remote debugging.
5. **Keep the Pi 5 power/status LED enabled.** The Pi 5's single bi-color (green/red) LED next to the power button is visible through the outside of the case, so it is intentionally left at its stock behavior as a clear power/standby indicator.
6. **Keep Gemma loaded.** Don't unload the language model to save power: reloading takes far longer than the energy it saves. The CPU is already idle between translations.
   - If runtime needs to improve further, measure a smaller or more heavily quantized Gemma model with the same method used for the speech models, and weigh translation quality against seconds of compute per sentence.
7. **Measure, don't guess.** Using the monitor's log, record a full discharge for each mode: waiting with the screen on, waiting with the screen off, and normal conversation. Add the results to this document. That shows which of the steps above actually pay off.

## Testing checklist

- [x] `i2cdetect -y 1` lists `0x36`. `/run/x1200/status.json` updates every 30 s.
- [ ] Cell voltage in `/run/x1200/status.json` matches a multimeter on a cell within 0.05 V.
- [ ] Unplugging and plugging the charger flips `on_ac` within one reading.
- [ ] Low-battery shutdown: test with the threshold temporarily set high (e.g. 3.9 V). The shutdown notice shows, the Pi halts cleanly, and the X1200 cuts power.
- [ ] Power button: a single press shuts down cleanly from the kiosk, and a press starts it again.
- [ ] `wpctl status` shows the reSpeaker as the default sink and the ASR-channel source as the default source after a reboot.
- [ ] Speaker sound doesn't trigger or garble recognition when someone talks right after a translation is played (echo cancellation working).
- [ ] The volume can't be raised past `VOLUME_MAX` from the UI or by restarting.
- [ ] The battery indicator shows the right level and charging state, hides itself on a machine without the X1200, and doesn't overlap the talk buttons in either lane.
- [ ] Idle screen-off and auto power-off trigger at the configured times, and the first touch after screen-off doesn't press anything.

## Open questions

- ~~How is the KZ-0060's backlight controlled?~~ Answered: active-high on GPIO 18 (Pin 12), with smooth 500 Hz PWM dimming via `lgpio` (20% idle dim).
- Which GPIO pin and polarity signal external power on this X1200 revision?
- Is the reSpeaker's 4-pin PH2.0 port (the same USB audio as its USB-C port) a better cable route in the case than USB-C? It depends on whether that connector exits sideways or upward, and whether its 5 V pin powers the board.
