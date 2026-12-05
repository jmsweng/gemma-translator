<img width="960" height="540" src="https://storage.googleapis.com/experiments-uploads/gemma-translator/gemma-translator.gif" />

# Gemma Translator (Handheld Fork)

An offline, on-device two-way voice translator powered by [Gemma 4](https://ai.google.dev/gemma/docs/core) (`gemma4-e2b` via [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-lm)) and [Moonshine](https://github.com/moonshine-ai/moonshine) speech recognition & text-to-speech, built for a pocket-sized Raspberry Pi 5 handheld with a 480×320 touchscreen, battery UPS, and reSpeaker microphone array.

> **Fork notice:** This repository is a fork of [google-gemma/gemma-translator](https://github.com/google-gemma/gemma-translator) (`47f9b3b`). It turns the original desktop/keyboard-only prototype into a standalone battery-powered touchscreen appliance. See [CHANGES_FROM_UPSTREAM.md](CHANGES_FROM_UPSTREAM.md) for the earlier change log as well.

---

## What's New Compared to Upstream (`google-gemma/gemma-translator`)

| Area | Upstream | This Fork |
| :--- | :--- | :--- |
| **Input & Touch UI** | Keyboard-only (`Z`/`X`) | Full 480×320 touchscreen UI alongside keyboard shortcuts, 3×3 language picker, tactile press inversion (`140 ms`) for resistive screens |
| **Languages** | 6 languages (Arabic, English, Spanish, Japanese, Chinese, Korean) | **9 languages**: adds **Italian** (TTS + local fine-tuned STT), **German**, and **Vietnamese**, with native-script picker tiles and listen-only fallback |
| **Translation Speed** | JSON-wrapper prompt (~4.8–15 s) | **Fast plain-text prompt** by default (~33% faster in normal mode, ~3.3× faster in simple mode, more reliable); Slow JSON prompt kept in Advanced |
| **Speech Stack** | `moonshine-voice` 0.0.65; English-only preload | `moonshine-voice` **0.1.6**, FLEURS-benchmarked models per language, `malloc_trim` memory control, automatic background model downloads |
| **First-Use & Swaps** | Models load lazily on first press | Parallel **boot warm-up** + background **language-swap warm-up** with progress screen & bilingual swap bar |
| **Speech Output** | Up to 180-char space-split chunks fetched sequentially | **Short first chunk**, sentence/clause-aware splitting (incl. CJK & Arabic), look-ahead **TTS prefetching**, and **tap-to-replay** bubbles |
| **Simple-Language Mode** | None | Simplifies to ~6th-grade level, shows speaker-language round-trip check, prefetches TTS while waiting, and speaks on confirm |
| **Status & Cancel** | Fixed English status; no cancel | Target-language `Translating...` / speaker-language `Confirm to send`, live recording timer (`0:00`), and **✕ / Esc cancel** |
| **Handheld Power & Display** | Always-on wall power | **Geekworm X1200 UPS** battery gauge + auto low-battery shutdown, **GPIO 18 500 Hz PWM** brightness/dim/screen-off, idle auto power-off, **rfkill** radio saving |
| **Audio Hardware** | Generic USB mic/speaker | **Seeed reSpeaker Flex XVF3800** PipeWire loopback (`respeaker_asr`), persistent speaker volume & mic gain, **ASR vs Conference** channel switch, **3s Mic Test** |
| **On-Device Admin** | Edit config files over SSH | Built-in **Wi-Fi Network Manager** + **on-screen QWERTY/symbol keyboard**, endpoint `Test`, `Reload UI` / `Reboot` / `Shut Down` |
| **3D-Printed Enclosure** | Original desktop case (`stl/`) | **Compact Handheld Case v2** (STLs, built-in-support 45° prints, OpenSCAD source, renders, PDF guide) on the [`case-files`](https://github.com/jmsweng/gemma-translator/tree/case-files/Translator_Case_v2) branch |

---

## Key Features Added in This Fork

### 1. Touchscreen-First 480×320 Interface
- **Localized Hold-to-Talk & Recording Timer:** Dedicated talk buttons for each lane labelled in that language (RTL-aware for Arabic), with pointer capture so slides don't get stuck and a live `0:00` duration counter while recording.
- **3×3 All-Languages Picker:** Tap either language lane to open a single-screen 3×3 grid showing native names (`العربية`, `Español`, `日本語`, `中文`, `한국어`, `Italiano`, `Deutsch`, `Tiếng Việt`, `English`) + English subtitles. Picking the other lane's language swaps both lanes cleanly; last-used languages persist across restarts (`localStorage` + `backend/.last_langs`) for faster boot warm-up. (Cycle mode is still available under Settings → Advanced.)
- **Resistive-Touch Feedback & Monochrome Icons:** `PressButton` holds a crisp color inversion for at least `140 ms` so taps visibly register on the 31 fps SPI touchscreen. All UI icons are inline SVGs (`currentColor`) so nothing renders as missing-glyph tofu on stock Pi OS.
- **Speaker-Side Bubbles, Tap-to-Replay & Scroll Hint:** The speaker's transcript always sits on their side of the screen, long results auto-scroll to the translation with a bobbing `▾` "more below" hint, and tapping any translated bubble replays its audio.
- **Instant Cancel (`✕` / `Esc`):** Cancel a misheard recording any time from when the transcript appears until playback finishes.
- **Top-Left Volume Bar:** `− <vol>% +` is always one tap away in the top-left corner and persists across reboots (`backend/.volume`).

### 2. Simple-Language Mode
Toggled from the top-right speech-bubble button (resets to off on reboot; displays a bilingual banner while active):
1. Translates and simplifies the message to roughly a **6th-grade reading level** (short sentences, everyday words, same meaning).
2. Translates the simplified message **back into the speaker's language** (`Checking...` → `Confirm to send` localized in the speaker's language) so they can verify nothing was lost.
3. **Prefetches TTS audio** in the background while waiting for confirmation, then displays and speaks to the listener immediately when the speaker taps the check button.

### 3. Faster Translation, Warm-up & Speech Output
- **Fast Translation Prompt (Default):** Uses a direct plain-text prompt instead of JSON wrapping, cutting translation latency by ~33% in normal mode and ~3.3× in simple mode on `gemma4-e2b` while avoiding JSON parse/injection failures. (The legacy JSON-wrapper `Slow` prompt remains selectable in **Settings → Advanced** with an accuracy warning.)
- **Parallel Boot & Language-Swap Warm-up:** At boot, the backend loads Gemma (`gemma4-e2b`), STT, and native-script TTS for both starting lanes concurrently, showing a full-screen progress overlay driven by monotonic timing measurements (`backend/.warmup_timings.json`). Changing languages warms missing models in the background with a non-blocking bilingual top bar.
- **Low-Latency Chunked TTS:** Splits on sentence/clause boundaries (including `. ! ? 。 ！ ？ ؟`), starts with a short first chunk, and prefetches subsequent chunks ahead of playback so speech starts quickly without inter-chunk gaps.
- **9 Languages + Memory Management:** Supports `ar`, `en`, `es`, `ja`, `zh`, `ko`, `it` (local fine-tuned `backend/models/small-streaming-it/` with automatic listen-only fallback if absent), `de`, and `vi`, using `moonshine-voice` 0.1.6 with FLEURS-benchmarked models ([docs/stt-measurements.md](docs/stt-measurements.md)), `close()` + `malloc_trim(0)`, and automatic background downloads when online.

### 4. Handheld Battery Case, Display & Power Management (`--handheld`)
Designed for portable battery operation ([docs/case-software-plan.md](docs/case-software-plan.md)):
- **Geekworm X1200 UPS Monitor (`tools/x1200_monitor.py`):** Reads battery percentage, cell voltage, AC/charging state, and estimated time remaining over I2C (`0x36` + GPIO 6 AC sense). Shows a monochrome battery icon in the top-right corner (inverted at ≤20%, blinking at ≤10%), low-battery banners, and performs a clean shutdown with a 15 s notice at ≤3.20 V / ≤3% (plus a 3.05 V safety floor).
- **PWM Screen Brightness & Idle Sleep (`tools/backlight_pwm.py`):** Drives the 52Pi KZ-0060 / MHS35 backlight on GPIO 18 at 500 Hz via `lgpio`. Supports **40% / 60% / 80% / 100%** brightness presets in Settings, dims to 20% halfway through the idle timer, turns the backlight off at `IDLE_SCREEN_OFF_SECONDS` (default 120 s), and swallows the wake touch so waking the screen never triggers a button.
- **Idle Auto Power-Off & Radio Saving:** On battery, shows a 30 s touch-to-cancel countdown after `IDLE_POWEROFF_MINUTES` (default 20 min) before shutting down. `RADIOS_OFF_ON_BATTERY=1` disables Wi-Fi/Bluetooth via `rfkill` on battery and re-enables them on external power (with a **Keep Wi-Fi/BT on while on battery** override in Settings).

### 5. On-Device Wi-Fi Manager & Touchscreen Keyboard
Open **Settings (⚙) → Change Wi-Fi Network ▸** (enabled whenever Wi-Fi is unblocked):
- Scan nearby networks, view signal strength/security/`CONNECTED`/`SAVED` badges, connect/disconnect, change passwords, forget networks (two-tap confirm), or join hidden SSIDs via `nmcli` + Polkit (`deploy/50-gemma-wifi.rules`).
- Includes a 4-row **on-screen keyboard** (`TouchKeyboard.jsx`) sized for 480×320 with lowercase, `SHIFT` uppercase, `123` numbers/symbols, `#+=` extra symbols, `DEL`, `CLR`, `SPACE`, and `Show`/`Hide` password toggle.

### 6. reSpeaker Flex XVF3800 Audio & Microphone Controls
- **Boot-Safe PipeWire Setup (`start.sh`):** Enables `loginctl` user lingering so PipeWire starts at boot, waits for PipeWire and `respeaker_asr` in the background, sets the reSpeaker as default speaker and mic (`respeaker_asr` loopback on channel 1), lifts ALSA `'PCM',1` to `100%` (fixing the `-20 dB` Linux USB default), unmutes ALSA capture controls, and restores persisted speaker volume and mic gain.
- **Chromium Duplicate DSP Bypass:** Detects reSpeaker/XVF3800 hardware (with `/api/mic` fallback before first permission grant) and disables Chromium's own AEC/noise suppression/AGC so only the XVF3800 DSP runs.
- **Microphone Settings & 3s Test:** Adjust persistent **Mic Gain** (`75% / 100% / 125% / 150%`), switch between **ASR (Ch 1)** (cleaner speech recognition) and **Conference (Ch 0)** (stronger AGC for quiet/far voices), and run **Test Mic (3s)** with a live level meter, peak dBFS readout, and automatic playback.

### 7. Organized Settings Menu
- **Main view:** System Volume, Screen Brightness, Microphone (Gain, Channel, 3s Test), Battery summary, Idle Screen Off, Idle Auto Power-Off, Theme Color, Speech Output & UI Sound Effects toggles, Network status + Wi-Fi manager, and Device actions (`Reload UI`, two-tap `Reboot`, two-tap `Shut Down`).
- **Advanced ▸ (collapsible):** API Endpoint with live `Test` button (`Testing...` / `Connected` / `Failed`), Model Name, API Key, Touch Language Mode (`picker` / `cycle`), Keyboard Mode (`landscape` / `vertical`), Translation Prompt (`fast` / `slow`), and Visualizer Bars.

---

## Compact Handheld Case v2 (3D-Printable Enclosure)

<img width="720" src="https://raw.githubusercontent.com/jmsweng/gemma-translator/case-files/Translator_Case_v2/renders/v2_renders.png" />

The **Compact Case v2** files (STLs with and without heat-set inserts, 45° built-in fin-support prints, OpenSCAD source, renders, and `Assembly_Guide.pdf`) are stored on the dedicated orphan branch **[`case-files`](https://github.com/jmsweng/gemma-translator/tree/case-files/Translator_Case_v2)** so running `git pull` on the Raspberry Pi never downloads or syncs ~13 MB of CAD/STL files onto the appliance.

To download just the case files on your computer:
```bash
git clone --branch case-files --single-branch https://github.com/jmsweng/gemma-translator.git gemma-translator-case
```
Or browse/download directly on GitHub: [`Translator_Case_v2/` on `case-files`](https://github.com/jmsweng/gemma-translator/tree/case-files/Translator_Case_v2). (The original upstream desktop `stl/` folder remains on `main`.)

---

## Hardware Requirements (Handheld Build)

- **Compute:** Raspberry Pi 5 (8 GB RAM)
- **Display:** 3.5" 480×320 SPI resistive touchscreen (e.g., 52Pi KZ-0060 / MHS35 with GPIO 18 backlight control)
- **Audio:** Seeed Studio reSpeaker Flex XVF3800 Linear USB mic array + 2 W speakers
- **Power (optional `--handheld`):** Geekworm X1200 UPS shield + 2× 18650 Li-ion cells

---

## Setup & Deployment

### Development / Manual Run (Linux or macOS)
1. **Make scripts executable:**
   ```bash
   chmod +x setup.sh download_model.sh start.sh deploy-pi.sh
   ```
2. **Create Python venv and install hashed dependencies:**
   ```bash
   ./setup.sh
   ```
3. **Download `gemma4-e2b` for LiteRT-LM:**
   ```bash
   ./download_model.sh
   ```
4. **Start all services:**
   ```bash
   ./start.sh          # Dev mode: Vite on :5173, API on :3000, LiteRT-LM on :9379
   ./start.sh --prod   # Production mode: serves built frontend/dist on :3000
   ```

### Raspberry Pi Appliance Deployment
For the full handheld build (X1200 UPS monitor, reSpeaker PipeWire loopback, Polkit Wi-Fi permissions, `loginctl` linger, `gemma-translator.service`, and Chromium kiosk autostart):
```bash
./deploy-pi.sh --handheld
```
Omit `--handheld` if deploying without the X1200 UPS and reSpeaker.

### Updating a Deployed Pi
```bash
cd ~/gemma-translator
git pull --ff-only
venv/bin/pip install --require-hashes -r backend/requirements.txt  # if requirements.txt changed
venv/bin/python backend/download_models.py                       # while online, if speech models changed
npm --prefix frontend install                                    # if frontend/package.json changed
npm --prefix frontend run build                                  # required for --prod
sudo systemctl restart gemma-translator.service
```

---

## Configuration & Local API

### Environment Variables
| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `WARMUP_ENABLED` | `1` | Set to `0` to disable boot/swap warm-up |
| `WARMUP_LANGS` | `ar,en` | Boot warm-up language pair |
| `AUTO_DOWNLOAD_MODELS` | `1` | Background-download missing Moonshine models when online (`0` disables) |
| `WARMUP_LLM_MODEL` | `gemma4-e2b` | Model ID warmed at boot (must match Settings → Model Name) |
| `WARMUP_LLM_URL` | `http://127.0.0.1:9379/v1/chat/completions` | LiteRT-LM endpoint |
| `WARMUP_LLM_WAIT` | `180` | Max seconds to wait for LiteRT-LM during boot warm-up |
| `STT_VAD_THRESHOLD` | unset (`0.5` / `0.6` for `ko`) | Override Moonshine STT VAD threshold for testing |
| `VOLUME_DEFAULT` / `VOLUME_MAX` | `0.9` / `1.0` | Initial/max speaker volume in `deploy/handheld.env` |
| `BACKLIGHT_GPIO` / `BACKLIGHT_DIM_PERCENT` | `18` / `20` | PWM backlight pin and idle dim level |
| `IDLE_SCREEN_OFF_SECONDS` / `IDLE_POWEROFF_MINUTES` | `120` / `20` | Default idle screen-off and battery auto power-off timers |
| `RADIOS_OFF_ON_BATTERY` | `1` | Disable Wi-Fi/BT via `rfkill` when on battery |

### Backend Endpoints (`http://127.0.0.1:3000`)
- `POST /proxy?url=...` — Proxies chat completions to `localhost:9379`
- `POST /api/stt`, `GET /api/tts` — Moonshine STT and `moonshine-voice` TTS
- `GET / POST /api/warmup` — Boot/language-swap warm-up status and triggers
- `GET / POST /api/volume` — System speaker volume (`backend/.volume`)
- `GET / POST /api/mic` — Default mic info, persistent gain (`backend/.mic_gain`), and reSpeaker `asr` / `conference` channel switching
- `GET /api/battery`, `GET / POST /api/backlight`, `POST /api/poweroff` — X1200 UPS telemetry, GPIO 18 PWM backlight, and clean shutdown/reboot
- `GET / POST /api/system`, `GET / POST /api/wifi` — IP/radio status, radio override, and `nmcli` Wi-Fi management (local requests only)

---

## Keyboard Shortcuts

Supports **Landscape** (default: active-person `Space` / `Z` / `←` `→`) and **Vertical** (two-hand `Z` / `X` / `←` `→` / `−` `+`) modes under **Settings → Advanced → Keyboard Mode**, plus `Esc` to cancel an in-flight translation or speech playback.

---

## Project Structure

- `frontend/` — React + Vite kiosk UI (`src/components/`, `src/hooks/`, `src/utils/`, `style.css`)
- `backend/` — Python HTTP server (`server.py`), `download_models.py`, hashed `requirements.txt`
- `deploy/` — Systemd unit templates (`gemma-translator.service`, `x1200-monitor.service`), PipeWire loopback (`pipewire/91-respeaker-asr.conf`), Polkit Wi-Fi rule (`50-gemma-wifi.rules`), and `handheld.env`
- `tools/` — `x1200_monitor.py` (UPS monitor/shutdown/rfkill), `backlight_pwm.py` (GPIO 18 PWM), `eval_stt.py` (FLEURS benchmark)
- `docs/` — [case-software-plan.md](docs/case-software-plan.md), [stt-measurements.md](docs/stt-measurements.md)
- `stl/` — Original upstream desktop case STLs (see the [`case-files`](https://github.com/jmsweng/gemma-translator/tree/case-files/Translator_Case_v2) branch for **Compact Case v2**)
- `setup.sh`, `download_model.sh`, `start.sh`, `deploy-pi.sh` — Setup, model fetch, launcher, and Pi deployment scripts

---

## Credits

Original project by [Google Creative Lab](https://github.com/googlecreativelab):
- [Alan Yam](https://github.com/alanvww)
- [Shashwath Santosh](https://x.com/shashwth)
- [Dan Motzenbecker](https://github.com/dmotz)

Fork features, handheld hardware integration, and Compact Case v2 by [jmsweng](https://github.com/jmsweng).

## Disclaimer

This is not an officially supported Google product. This project is not eligible for the [Google Open Source Software Vulnerability Rewards Program](https://bughunters.google.com/open-source-security).
