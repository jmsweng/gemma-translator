#!/bin/bash
# Copyright 2026 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Automated Raspberry Pi One-Command Appliance Bootstrap Script

set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CURRENT_USER="$(whoami)"
CURRENT_UID="$(id -u)"

# --handheld: also set up the handheld battery case (Geekworm X1200 UPS and
# Seeed reSpeaker XVF3800). Off by default: PSU_MAX_CURRENT=5000 is only safe
# with a supply that can really deliver 5 A, like the X1200.
HANDHELD=0
for arg in "$@"; do
    case "$arg" in
        --handheld) HANDHELD=1 ;;
    esac
done
NEEDS_REBOOT=0
# pactl/systemctl --user need the session's runtime dir, which an SSH login may not set.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/${CURRENT_UID}}"

echo "==========================================================="
echo "Gemma Offline Translator — Pi Automated Deployment"
echo "Project Dir: ${PROJECT_DIR}"
echo "User: ${CURRENT_USER} (UID: ${CURRENT_UID})"
echo "==========================================================="

if [ "$(uname -s)" != "Linux" ]; then
    echo "[WARNING] This script is intended for Raspberry Pi OS / Debian Linux."
    echo "[WARNING] Current OS: $(uname -s)."
fi

echo "[1/9] Installing OS dependencies..."
if command -v apt-get &> /dev/null; then
    sudo apt-get update
    sudo apt-get install -y python3-venv python3-pip ffmpeg libasound2-dev pulseaudio-utils alsa-utils
else
    echo "[INFO] apt-get not detected. Skipping Debian package installation."
fi

# Node.js/npm preflight — the frontend build (step 3) requires Node 18+ (Vite 5).
# Debian/Raspberry Pi OS Bookworm ships Node 18 via apt, which satisfies this.
if ! command -v npm &> /dev/null; then
    if command -v apt-get &> /dev/null; then
        echo "[INFO] Node.js/npm not found. Installing via apt..."
        sudo apt-get install -y nodejs npm
    else
        echo "[ERROR] npm is required but not installed, and apt-get is unavailable."
        echo "[ERROR] Install Node.js 18+ (https://nodejs.org/) and re-run this script."
        exit 1
    fi
fi
NODE_MAJOR="$(node -v 2>/dev/null | sed 's/^v//' | cut -d. -f1)"
if [ -n "$NODE_MAJOR" ] && [ "$NODE_MAJOR" -lt 18 ] 2>/dev/null; then
    echo "[WARNING] Node.js v${NODE_MAJOR} detected, but v18+ is required by the frontend build."
    echo "[WARNING] Step 3 (npm build) may fail. Please upgrade Node.js first."
fi

echo "[2/9] Running backend environment setup..."
"${PROJECT_DIR}/setup.sh"

echo "[3/9] Installing frontend dependencies & building production UI..."
npm --prefix "${PROJECT_DIR}/frontend" install
npm --prefix "${PROJECT_DIR}/frontend" run build

echo "[4/9] Downloading LiteRT model..."
"${PROJECT_DIR}/download_model.sh"

echo "[5/9] Downloading Moonshine speech models (STT + TTS) for offline use..."
# The kiosk runs offline and the server loads models on first use, so fetch
# every pinned model and voice now while the network is up.
"${PROJECT_DIR}/venv/bin/python" "${PROJECT_DIR}/backend/download_models.py"

if [ "$HANDHELD" -eq 1 ]; then
    echo "[6/9] Configuring the handheld case (X1200 UPS + reSpeaker)..."
    # Settings file: copied once, then yours to edit (git-ignored).
    if [ ! -f "${PROJECT_DIR}/.env.handheld" ]; then
        cp "${PROJECT_DIR}/deploy/handheld.env" "${PROJECT_DIR}/.env.handheld"
        echo "[INFO] Created ${PROJECT_DIR}/.env.handheld (volume and battery settings)."
    fi

    if command -v apt-get &> /dev/null; then
        sudo apt-get install -y i2c-tools python3-smbus2 python3-lgpio
    fi

    # The X1200's battery gauge is on I2C bus 1 (address 0x36).
    if command -v raspi-config &> /dev/null; then
        sudo raspi-config nonint do_i2c 0
    else
        echo "[WARNING] raspi-config not found: enable I2C yourself."
    fi

    # Full current on the USB ports: the reSpeaker and its speaker amp run from one.
    CONFIG_TXT="/boot/firmware/config.txt"
    [ -f "$CONFIG_TXT" ] || CONFIG_TXT="/boot/config.txt"
    if [ -f "$CONFIG_TXT" ] && ! grep -q "^usb_max_current_enable=1" "$CONFIG_TXT"; then
        echo "usb_max_current_enable=1" | sudo tee -a "$CONFIG_TXT" > /dev/null
        echo "[INFO] Added usb_max_current_enable=1 to ${CONFIG_TXT}."
        NEEDS_REBOOT=1
    fi

    # Bootloader: allow 5 A from the X1200 (it can't negotiate it like a USB-C
    # PD supply), and turn the 5 V outputs off after shutdown so nothing keeps
    # draining the cells.
    if command -v rpi-eeprom-config &> /dev/null; then
        EEPROM_CUR="$(sudo rpi-eeprom-config)"
        EEPROM_NEW="$EEPROM_CUR"
        EEPROM_CHANGED=0
        for kv in PSU_MAX_CURRENT=5000 POWER_OFF_ON_HALT=1; do
            key="${kv%%=*}"
            if ! printf '%s\n' "$EEPROM_CUR" | grep -qx "$kv"; then
                EEPROM_NEW="$(printf '%s\n' "$EEPROM_NEW" | grep -v "^${key}=")"$'\n'"${kv}"
                EEPROM_CHANGED=1
            fi
        done
        if [ "$EEPROM_CHANGED" -eq 1 ]; then
            EEPROM_TMP="$(mktemp)"
            printf '%s\n' "$EEPROM_NEW" > "$EEPROM_TMP"
            sudo rpi-eeprom-config --apply "$EEPROM_TMP"
            rm -f "$EEPROM_TMP"
            echo "[INFO] Bootloader settings updated (PSU_MAX_CURRENT=5000, POWER_OFF_ON_HALT=1)."
            NEEDS_REBOOT=1
        fi
    else
        echo "[WARNING] rpi-eeprom-config not found: set PSU_MAX_CURRENT=5000 and POWER_OFF_ON_HALT=1 yourself."
    fi

    # Battery monitor: status for the UI and low-battery shutdown.
    sed -e "s|{{PROJECT_DIR}}|${PROJECT_DIR}|g" \
        -e "s|{{USER}}|${CURRENT_USER}|g" \
        "${PROJECT_DIR}/deploy/x1200-monitor.service" \
        | sudo tee /etc/systemd/system/x1200-monitor.service > /dev/null
    sudo chmod 644 /etc/systemd/system/x1200-monitor.service
    sudo systemctl daemon-reload
    sudo systemctl enable x1200-monitor.service
    sudo systemctl restart x1200-monitor.service

    # Allow the kiosk user (group netdev) to scan and switch Wi-Fi via nmcli.
    if [ -d /etc/polkit-1/rules.d ] && [ -f "${PROJECT_DIR}/deploy/50-gemma-wifi.rules" ]; then
        sudo cp "${PROJECT_DIR}/deploy/50-gemma-wifi.rules" /etc/polkit-1/rules.d/50-gemma-wifi.rules
        sudo chmod 644 /etc/polkit-1/rules.d/50-gemma-wifi.rules
    fi

    # Microphone: a virtual source with only the reSpeaker's speech-recognition
    # channel. Needs the reSpeaker plugged in now to learn its source name.
    RESPEAKER_SOURCE="$(pactl list short sources 2>/dev/null | awk '{print $2}' \
        | grep -i -E 'xvf|respeaker|seeed' | grep -v -E '\.monitor$|respeaker_asr' | head -n 1 || true)"
    if [ -n "$RESPEAKER_SOURCE" ]; then
        PW_CONF_DIR="/home/${CURRENT_USER}/.config/pipewire/pipewire.conf.d"
        mkdir -p "$PW_CONF_DIR"
        sed -e "s|{{RESPEAKER_SOURCE}}|${RESPEAKER_SOURCE}|g" \
            "${PROJECT_DIR}/deploy/pipewire/91-respeaker-asr.conf" > "${PW_CONF_DIR}/91-respeaker-asr.conf"
        systemctl --user restart pipewire pipewire-pulse wireplumber 2>/dev/null || true
        echo "[INFO] reSpeaker speech-recognition source configured (from ${RESPEAKER_SOURCE})."
    else
        echo "[WARNING] reSpeaker not found among audio sources. Plug it in and re-run with --handheld."
    fi

    RESPEAKER_CARD="$(grep -i -E 'xvf|respeaker|seeed' /proc/asound/cards 2>/dev/null | awk '{print $1; exit}' || true)"
    if [ -n "$RESPEAKER_CARD" ] && command -v amixer &> /dev/null; then
        amixer -c "$RESPEAKER_CARD" sset 'PCM',1 100% >/dev/null 2>&1 || true
        amixer -c "$RESPEAKER_CARD" sset 'Headset',0 100% cap >/dev/null 2>&1 || true
        amixer -c "$RESPEAKER_CARD" sset 'Headset',1 100% cap >/dev/null 2>&1 || true
        sudo alsactl store 2>/dev/null || true
    fi

    # Keep user PipeWire running from boot so start.sh can configure audio immediately.
    sudo loginctl enable-linger "${CURRENT_USER}" 2>/dev/null || true
else
    echo "[6/9] Handheld case setup skipped (run with --handheld for the X1200 UPS and reSpeaker)."
fi

echo "[7/9] Registering systemd service..."
SERVICE_FILE="/etc/systemd/system/gemma-translator.service"
TEMPLATE_FILE="${PROJECT_DIR}/deploy/gemma-translator.service"

if [ -f "$TEMPLATE_FILE" ]; then
    sed -e "s|{{USER}}|${CURRENT_USER}|g" \
        -e "s|{{PROJECT_DIR}}|${PROJECT_DIR}|g" \
        -e "s|{{UID}}|${CURRENT_UID}|g" \
        "$TEMPLATE_FILE" | sudo tee "$SERVICE_FILE" > /dev/null
    sudo chmod 644 "$SERVICE_FILE"

    sudo systemctl daemon-reload
    sudo systemctl enable gemma-translator.service
    sudo systemctl restart gemma-translator.service

    echo "[8/9] Configuring GUI kiosk autostart..."
    LXSESSION_DIR="/home/${CURRENT_USER}/.config/lxsession/rpd-x"
    AUTOSTART_FILE="${LXSESSION_DIR}/autostart"
    if [ -d "$LXSESSION_DIR" ] || [ -f "/etc/xdg/lxsession/rpd-x/autostart" ]; then
        mkdir -p "$LXSESSION_DIR"
        if [ -f "/etc/xdg/lxsession/rpd-x/autostart" ] && [ ! -f "$AUTOSTART_FILE" ]; then
            cp /etc/xdg/lxsession/rpd-x/autostart "$AUTOSTART_FILE"
        fi
        sed -i '/@chromium/d' "$AUTOSTART_FILE" 2>/dev/null || true
        echo '@chromium --password-store=basic --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble --disable-features=TranslateUI --check-for-update-interval=31536000 --remote-debugging-port=9222 --remote-allow-origins=* --ozone-platform=x11 --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --allow-insecure-localhost http://localhost:3000' >> "$AUTOSTART_FILE"
        echo "[INFO] Kiosk autostart configured in ${AUTOSTART_FILE} -> http://localhost:3000"
    else
        echo "[INFO] LXDE rpd-x session not detected. Skipping LXDE autostart config."
    fi

    echo "[9/9] Systemd service configured and started."
    systemctl status --no-pager gemma-translator.service || true
else
    echo "[ERROR] Template file ${TEMPLATE_FILE} not found."
    exit 1
fi

echo "==========================================================="
echo "Deployment complete! Appliance running at http://localhost:3000"
echo "==========================================================="
if [ "$NEEDS_REBOOT" -eq 1 ]; then
    echo "[INFO] Reboot to apply the new boot and bootloader settings: sudo reboot"
fi
