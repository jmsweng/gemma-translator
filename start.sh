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

# Unified startup script for Gemma Audio Web App
# Launches litert-lm + backend/server.py (+ Vite dev server in dev mode)

set -e

PROD_MODE=0
for arg in "$@"; do
    if [ "$arg" = "--prod" ] || [ "$arg" = "-p" ]; then
        PROD_MODE=1
    fi
done

# Ensure PipeWire env is available for volume control (wpctl)
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

# Unbuffered Python stdout so server logs reach journald immediately
# (block-buffered prints previously hid request logs and hampered debugging)
export PYTHONUNBUFFERED=1

# Limit glibc to 2 malloc arenas. server.py handles each request on a new
# thread, and with the default (up to 8 per core) memory freed when a speech
# model is swapped out stays stranded in per-thread arenas, so RSS kept growing
# with every language change (1.8 GB -> 5.6 GB over five passes through all
# languages on a Pi 5; ~2.4 GB with this set). An existing value wins.
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"

# Kill existing processes only if NOT running under systemd
# (systemd handles process lifecycle; killing ports here causes crash loops)
if [ -z "$INVOCATION_ID" ]; then
    lsof -ti:9379,3000,5173 | xargs kill -9 2>/dev/null || true
fi

LITERT_PORT=9379
API_PORT=3000
WEB_PORT=5173
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LITERT_CMD="${PROJECT_DIR}/venv/bin/litert-lm serve"
API_CMD="${PROJECT_DIR}/venv/bin/python3 ${PROJECT_DIR}/backend/server.py"
WEB_CMD="npm --prefix ${PROJECT_DIR}/frontend run dev"

CLEANING_UP=0
cleanup() {
    [ "$CLEANING_UP" -eq 1 ] && return
    CLEANING_UP=1
    echo "[start.sh] Shutting down..."
    # Kill only tracked child processes, not the entire process group
    for pid in $LITERT_PID $API_PID $WEB_PID; do
        [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
    done
    wait 2>/dev/null || true
    echo "[start.sh] All processes stopped."
}
trap cleanup EXIT TERM INT

# Wait for network (max 15s) - simpler check for macOS/Linux
echo "[start.sh] Waiting for network..."
for i in $(seq 1 15); do
    if ping -c 1 8.8.8.8 &> /dev/null; then
        echo "[start.sh] Network ready."
        break
    fi
    sleep 1
done

# Check node_modules
cd "${PROJECT_DIR}/frontend"
if [ ! -d "node_modules" ]; then
    echo "[start.sh] Installing npm dependencies in frontend..."
    npm install
fi
if [ "$PROD_MODE" -eq 1 ] && [ ! -d "dist" ]; then
    echo "[start.sh] Building production frontend assets..."
    npm run build
fi
cd "$PROJECT_DIR"

# Handheld-case settings (volume cap, battery monitor), written by
# deploy-pi.sh --handheld. Exported so server.py sees VOLUME_MAX too.
if [ -f "${PROJECT_DIR}/.env.handheld" ]; then
    set -a
    # shellcheck source=/dev/null
    . "${PROJECT_DIR}/.env.handheld"
    set +a
fi
VOLUME_DEFAULT="${VOLUME_DEFAULT:-1.0}"
export VOLUME_MAX="${VOLUME_MAX:-1.0}"

# XVF3800 Linux USB audio defaults 'PCM',1 to -20 dB (40/60) while PipeWire
# only drives 'PCM',0. Lift 'PCM',1 to 100% (0 dB) so playback isn't quiet,
# and ensure capture controls ('Headset',0 and 'Headset',1) are unmuted at 100%.
RESPEAKER_CARD="$(grep -i -E 'xvf|respeaker|seeed' /proc/asound/cards 2>/dev/null | awk '{print $1; exit}' || true)"
if [ -n "$RESPEAKER_CARD" ] && command -v amixer &> /dev/null; then
    amixer -c "$RESPEAKER_CARD" sset 'PCM',1 100% >/dev/null 2>&1 || true
    amixer -c "$RESPEAKER_CARD" sset 'Headset',0 100% cap >/dev/null 2>&1 || true
    amixer -c "$RESPEAKER_CARD" sset 'Headset',1 100% cap >/dev/null 2>&1 || true
fi

# Configure PipeWire defaults, persisted speaker volume, and persisted mic gain.
# Run in the background so boot doesn't wait if user PipeWire is still starting.
configure_audio() {
    local i has_asr_conf=0 res_sink="" res_src=""
    if [ -f "${HOME}/.config/pipewire/pipewire.conf.d/91-respeaker-asr.conf" ]; then
        has_asr_conf=1
    fi

    if command -v pactl &> /dev/null; then
        for i in $(seq 1 30); do
            if pactl info >/dev/null 2>&1; then
                if [ -z "$RESPEAKER_CARD" ]; then
                    break
                fi
                res_sink="$(pactl list short sinks 2>/dev/null | awk '{print $2}' | grep -i -E 'xvf|respeaker|seeed' | head -n 1 || true)"
                if [ -n "$res_sink" ]; then
                    if [ "$has_asr_conf" -eq 0 ] || pactl list short sources 2>/dev/null | awk '{print $2}' | grep -qx respeaker_asr; then
                        break
                    fi
                fi
            fi
            sleep 1
        done

        res_sink="$(pactl list short sinks 2>/dev/null | awk '{print $2}' | grep -i -E 'xvf|respeaker|seeed' | head -n 1 || true)"
        if [ -n "$res_sink" ]; then
            pactl set-default-sink "$res_sink" && echo "[start.sh] Speaker output: ${res_sink}"
        fi
        if pactl list short sources 2>/dev/null | awk '{print $2}' | grep -qx respeaker_asr; then
            pactl set-default-source respeaker_asr && echo "[start.sh] Microphone: reSpeaker speech-recognition channel"
        else
            res_src="$(pactl list short sources 2>/dev/null | awk '{print $2}' | grep -i -E 'xvf|respeaker|seeed' | grep -v '\.monitor$' | head -n 1 || true)"
            if [ -n "$res_src" ]; then
                pactl set-default-source "$res_src" && echo "[start.sh] Microphone: ${res_src}"
            fi
        fi
    fi

    # Set the system speaker volume (saved backend/.volume or VOLUME_DEFAULT, capped at VOLUME_MAX)
    local saved_vol="" start_vol
    if [ -f "${PROJECT_DIR}/backend/.volume" ]; then
        saved_vol="$(tr -d ' \t\r\n' < "${PROJECT_DIR}/backend/.volume")"
    fi
    start_vol="$(awk -v s="$saved_vol" -v d="$VOLUME_DEFAULT" -v m="$VOLUME_MAX" 'BEGIN { v = (s ~ /^[0-9]+(\.[0-9]+)?$/ ? s + 0 : d + 0); if (v < 0) v = 0; if (v > m) v = m; printf "%.2f", v }')"
    echo "[start.sh] Setting system volume to ${start_vol} (max ${VOLUME_MAX})..."
    wpctl set-volume -l "$VOLUME_MAX" @DEFAULT_AUDIO_SINK@ "$start_vol" \
        || amixer sset Master "$(awk -v v="$start_vol" 'BEGIN { printf "%d%%", v * 100 }')" 2>/dev/null \
        || true

    # Set the microphone gain (saved backend/.mic_gain or 1.00) and ensure unmuted
    local saved_mic="" start_mic
    if [ -f "${PROJECT_DIR}/backend/.mic_gain" ]; then
        saved_mic="$(tr -d ' \t\r\n' < "${PROJECT_DIR}/backend/.mic_gain")"
    fi
    start_mic="$(awk -v s="$saved_mic" 'BEGIN { v = (s ~ /^[0-9]+(\.[0-9]+)?$/ ? s + 0 : 1.0); if (v < 0.5) v = 0.5; if (v > 2.0) v = 2.0; printf "%.2f", v }')"
    if command -v wpctl &> /dev/null; then
        wpctl set-mute @DEFAULT_AUDIO_SOURCE@ 0 >/dev/null 2>&1 || true
        wpctl set-volume @DEFAULT_AUDIO_SOURCE@ "$start_mic" >/dev/null 2>&1 \
            && echo "[start.sh] Setting mic gain to ${start_mic}..." || true
    fi
}
( configure_audio ) &

# Start litert-lm in background
echo "[start.sh] Starting litert-lm..."
$LITERT_CMD &
LITERT_PID=$!

# Wait for litert-lm to be ready (max 60s)
echo "[start.sh] Waiting for litert-lm on port ${LITERT_PORT}..."
for i in $(seq 1 60); do
    if nc -z localhost ${LITERT_PORT} 2>/dev/null; then
        echo "[start.sh] litert-lm ready after ${i}s."
        break
    fi
    # Check if process died
    if ! kill -0 $LITERT_PID 2>/dev/null; then
        echo "[start.sh] litert-lm process died. Exiting."
        exit 1
    fi
    sleep 1
done

# Start API server
echo "[start.sh] Starting API server on port ${API_PORT}..."
$API_CMD &
API_PID=$!

if [ "$PROD_MODE" -eq 1 ]; then
    echo "[start.sh] Running in PRODUCTION mode (Vite dev server skipped)."
    echo "[start.sh] All services running."
    echo "[start.sh] LiteRT-LM PID: $LITERT_PID"
    echo "[start.sh] API Server PID: $API_PID"
    echo "[start.sh] Access the UI at http://localhost:${API_PORT}"
    wait -n "$LITERT_PID" "$API_PID"
else
    # Start web UI server
    echo "[start.sh] Starting Web UI on port ${WEB_PORT}..."
    $WEB_CMD &
    WEB_PID=$!

    echo "[start.sh] All services running."
    echo "[start.sh] LiteRT-LM PID: $LITERT_PID"
    echo "[start.sh] API Server PID: $API_PID"
    echo "[start.sh] Web UI PID: $WEB_PID"
    echo "[start.sh] Access the UI at http://localhost:${WEB_PORT}"
    wait -n "$LITERT_PID" "$API_PID" "$WEB_PID"
fi

echo "[start.sh] A child process exited. Shutting down."
exit 1
