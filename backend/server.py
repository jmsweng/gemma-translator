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

import http.server
import socketserver
import urllib.request
import urllib.error
import urllib.parse
import os
import base64
import io
import json
import numpy as np
import wave
import traceback
import socket
import ssl
import time

import atexit
import shutil
import subprocess
import tempfile
import threading
from collections import OrderedDict

# Multilingual STT via Moonshine.
# Language is fixed at recognizer construction, so we lazily build (and cache) one
# recognizer per language actually used.
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SUPPORTED_STT_LANGS = {"en", "ar", "es", "ja", "zh", "ko", "it", "de", "vi"}
MAX_MODELS = 2

# Highest system volume the UI may set (0.0-1.0). start.sh exports it from
# .env.handheld; without a handheld config there's no cap.
try:
    VOLUME_MAX = min(1.0, max(0.0, float(os.environ.get("VOLUME_MAX", "1.0"))))
except ValueError:
    VOLUME_MAX = 1.0

# Battery status written by tools/x1200_monitor.py (handheld case).
BATTERY_STATUS_FILE = os.environ.get("X1200_STATUS_FILE", "/run/x1200/status.json")
BATTERY_STALE_S = 120

# Handheld Phase 4: backlight dimming/off and idle auto power-off.
def _env_int(name, default):
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


_raw_bl_gpio = os.environ.get("BACKLIGHT_GPIO", "").strip()
try:
    BACKLIGHT_GPIO = int(_raw_bl_gpio) if _raw_bl_gpio else None
except ValueError:
    BACKLIGHT_GPIO = None
BACKLIGHT_DIM_PERCENT = max(1, min(99, _env_int("BACKLIGHT_DIM_PERCENT", 20)))
IDLE_SCREEN_OFF_SECONDS = max(0, _env_int("IDLE_SCREEN_OFF_SECONDS", 120))
IDLE_POWEROFF_MINUTES = max(0, _env_int("IDLE_POWEROFF_MINUTES", 20))
POWEROFF_REQUEST_FILE = os.environ.get(
    "X1200_POWEROFF_FILE",
    os.path.join(os.path.dirname(BATTERY_STATUS_FILE) or "/run/x1200", "poweroff_request"),
)
RADIOS_OVERRIDE_FILE = os.environ.get(
    "X1200_RADIOS_OVERRIDE_FILE",
    os.path.join(os.path.dirname(BATTERY_STATUS_FILE) or "/run/x1200", "radios_keep_on"),
)
VOLUME_STATE_PATH = os.path.join(BASE_DIR, ".volume")
MIC_GAIN_STATE_PATH = os.path.join(BASE_DIR, ".mic_gain")
RESPEAKER_LOOPBACK_CONF = os.path.expanduser("~/.config/pipewire/pipewire.conf.d/91-respeaker-asr.conf")
LAST_LANGS_PATH = os.path.join(BASE_DIR, ".last_langs")
BACKLIGHT_PWM_SCRIPT = os.path.realpath(os.path.join(BASE_DIR, "..", "tools", "backlight_pwm.py"))


class BacklightController:
    """Thread-safe backlight control via pinctrl (on/off) and tools/backlight_pwm.py."""

    def __init__(self, gpio=BACKLIGHT_GPIO):
        self.gpio = gpio
        self._lock = threading.Lock()
        self._brightness = 100
        self._pwm_proc = None

    @property
    def available(self):
        return self.gpio is not None and shutil.which("pinctrl") is not None

    @property
    def pwm_supported(self):
        return (
            self.available
            and os.path.isfile("/usr/bin/python3")
            and os.path.isfile(BACKLIGHT_PWM_SCRIPT)
            and (os.path.exists("/dev/gpiochip0") or os.path.exists("/dev/gpiochip4"))
        )

    def _stop_pwm_locked(self):
        if self._pwm_proc is None:
            return
        if self._pwm_proc.poll() is None:
            self._pwm_proc.terminate()
            try:
                self._pwm_proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self._pwm_proc.kill()
                self._pwm_proc.wait(timeout=1)
        self._pwm_proc = None

    def set_brightness(self, level):
        level = max(0, min(100, int(level)))
        with self._lock:
            self._stop_pwm_locked()
            if not self.available:
                self._brightness = 100
                return self._brightness
            if level == 0:
                subprocess.run(
                    ["pinctrl", "set", str(self.gpio), "op", "dl"],
                    check=False, timeout=2,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                self._brightness = 0
            elif level >= 100:
                subprocess.run(
                    ["pinctrl", "set", str(self.gpio), "no", "pd"],
                    check=False, timeout=2,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                self._brightness = 100
            elif self.pwm_supported:
                proc = subprocess.Popen(
                    ["/usr/bin/python3", BACKLIGHT_PWM_SCRIPT, str(self.gpio), str(level)],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                time.sleep(0.05)
                if proc.poll() is not None and proc.returncode != 0:
                    subprocess.run(
                        ["pinctrl", "set", str(self.gpio), "no", "pd"],
                        check=False, timeout=2,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    self._brightness = 100
                else:
                    self._pwm_proc = proc
                    self._brightness = level
            else:
                subprocess.run(
                    ["pinctrl", "set", str(self.gpio), "no", "pd"],
                    check=False, timeout=2,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                self._brightness = 100
            return self._brightness

    def cleanup(self):
        if self.available:
            self.set_brightness(100)

    def status(self):
        with self._lock:
            brightness = self._brightness
        return {
            "available": self.available,
            "pwm_supported": self.pwm_supported,
            "brightness": brightness,
            "dim_percent": BACKLIGHT_DIM_PERCENT,
            "idle_screen_off_seconds": IDLE_SCREEN_OFF_SECONDS,
            "idle_poweroff_minutes": IDLE_POWEROFF_MINUTES,
        }


_backlight = BacklightController()
atexit.register(_backlight.cleanup)
# STT model architecture per language, pinned so a moonshine-voice upgrade can't
# silently swap models. Chosen by transcribing FLEURS test clips (real speakers,
# known transcripts) on the Pi with tools/eval_stt.py, 2026-11-22 and (de, vi,
# it) 2026-12-02 (30 clips each; error rate, compute s per s of audio). Full
# results and how to re-run: docs/stt-measurements.md.
#   en  Medium Streaming 12.1% / 0.38   (Base 14.1% / 0.14)
#   es  Small Streaming   5.8% / 0.20   (Base  2.0% / 0.82: too slow to talk to)
#   ja  Small Streaming   8.3% / 0.17   (Base 14.6% / 0.20, cut off endings)
#   zh  Base             10.9% / 0.21   (Tiny Streaming 13.6% / 0.06)
#   ar  Tiny Streaming   14.3% / 0.08   (Base 21.0% / 0.36)
#   ko  Tiny             10.2% / 0.19   (only model; see STT_OPTIONS)
#   de  Small Streaming   8.7% / 0.19   (Tiny Streaming 13.4% / 0.07)
#   vi  Tiny Streaming   11.4% / 0.07   (Base 12.8% / 0.25)
#   it  Small Streaming  12.0% / 0.27   (custom fine-tune in backend/models;
#       no official Italian model)
# Base and Korean Tiny are under the non-commercial Moonshine Community License.
# Names, not enum values, so this module imports without moonshine_voice;
# backend/download_models.py reads the same map.
STT_ARCH = {
    "en": "MEDIUM_STREAMING",
    "es": "SMALL_STREAMING",
    "ja": "SMALL_STREAMING",
    "zh": "BASE",  # more accurate than Tiny Streaming; still well under 1 s per sentence
    "ar": "TINY_STREAMING",
    "ko": "TINY",  # only a non-streaming Tiny exists
    "it": "SMALL_STREAMING",
    "de": "SMALL_STREAMING",  # same size as es/ja
    "vi": "TINY_STREAMING",  # Base is the only other model, and was too slow for es
}
# Local (custom-trained) STT model directories, loaded directly instead of
# downloading from Moonshine AI via get_model_for_language(). backend/models/ is
# not in git: copy the exported model folder there on each Pi (see
# CHANGES_FROM_UPSTREAM.md, section 9). STT_ARCH must match the model's size.
STT_LOCAL_MODELS = {
    "it": os.path.join(BASE_DIR, "models", "small-streaming-it"),
}
# Files a streaming model folder needs. The frontend is either one frontend.ort
# (what moonshine_voice.lora export + quantize produce) or the split
# frontend.model.ort + frontend.weights.ort that Moonshine's own models use.
_LOCAL_STT_FILES = ("encoder.ort", "adapter.ort", "cross_kv.ort", "decoder_kv.ort",
                    "streaming_config.json", "tokenizer.bin")


def local_stt_model_problem(path):
    """None if path holds a complete streaming model, else what's wrong."""
    if not os.path.isdir(path):
        return f"folder not found: {path}"
    missing = [f for f in _LOCAL_STT_FILES if not os.path.isfile(os.path.join(path, f))]
    has_frontend = os.path.isfile(os.path.join(path, "frontend.ort")) or all(
        os.path.isfile(os.path.join(path, f))
        for f in ("frontend.model.ort", "frontend.weights.ort"))
    if not has_frontend:
        missing.append("frontend.ort")
    return f"missing {', '.join(missing)} in {path}" if missing else None


# A language whose local model is missing or incomplete is dropped from STT, so
# the UI shows it as listen-only (via /api/warmup's stt_langs) instead of the
# first transcription failing mid-conversation.
for _lang, _path in STT_LOCAL_MODELS.items():
    _problem = local_stt_model_problem(_path)
    if _problem:
        print(f"[STT] WARNING: no speech recognition for '{_lang}' ({_problem}); "
              f"it will be listen-only.", flush=True)
        SUPPORTED_STT_LANGS.discard(_lang)
# Extra Transcriber options per language (values must be strings). The default
# max_tokens_per_second (6.5) can cut off valid output in non-Latin scripts.
# Korean needs more: at 13.0, 4 of 30 FLEURS ko_kr clips were cut off mid-word
# (one mid-character); at 26.0, none were and CER fell 11.2% -> 10.2%. A higher
# cap also lets a hallucinated tail run longer, so don't raise it further
# without re-measuring on FLEURS clips.
# vad_threshold (default 0.5) is 0.6 for Korean only. On FLEURS clips with 2 s
# of kiosk room noise inserted before, after and mid-speech, Korean at 0.5 invented
# a phrase ("저는 매일 밤에 노래...") and averaged 3.1 extra chars per clip with a
# mid-sentence pause; at 0.6 that phrase was gone, mid-pause extras halved to
# 1.5 and CER fell 10.9% -> 10.0%. Other languages showed no clear gain, and
# en/zh got worse as the threshold rose, so they stay at the default.
STT_OPTIONS = {
    "ja": {"max_tokens_per_second": "13.0"},
    "zh": {"max_tokens_per_second": "13.0"},
    "ar": {"max_tokens_per_second": "13.0"},
    "ko": {"max_tokens_per_second": "26.0", "vad_threshold": "0.6"},
    # Vietnamese has many short syllables per second; at 13.0 no FLEURS clip
    # was cut off (2026-12-02).
    "vi": {"max_tokens_per_second": "13.0"},
}
# Optional VAD threshold override for testing, applied to every language
# (including Korean's 0.6 above), e.g. STT_VAD_THRESHOLD=0.6 ./start.sh
STT_VAD_THRESHOLD = os.environ.get("STT_VAD_THRESHOLD", "").strip()
_stt_recognizers = OrderedDict()  # language -> recognizer
# RLock (reentrant): handle_stt holds the lock across get_stt_recognizer() + inference,
# and get_stt_recognizer() re-acquires it on the same thread. A plain Lock() self-deadlocks.
_stt_lock = threading.RLock()
# Immutable snapshot of loaded STT languages, readable without taking _stt_lock.
_stt_resident = frozenset()

# Multilingual TTS via moonshine-voice (Kokoro / Piper backed). Language is fixed at
# TextToSpeech construction, so we lazily build (and cache) one engine per language used.
# Maps our UI language codes -> moonshine-voice language codes.
TTS_LANG_MAP = {
    "ar": "ar-msa",
    "en": "en-us",
    "es": "es-es",
    "ja": "ja-jp",
    "zh": "zh-hans",
    "ko": "ko-kr",
    "it": "it-it",
    "de": "de-de",
    "vi": "vi-vn",
}
# Optional per-language voice override (moonshine-voice voice IDs). Languages not
# listed here use moonshine's default voice for that language.
TTS_VOICE_MAP = {
    "zh": "kokoro_zf_xiaoxiao",  # 晓晓 — soft, gentle female Mandarin
    # The defaults are the first voice alphabetically: an x_low German voice and
    # a low Vietnamese one. The medium voices take 0.13-0.14 s per s of speech
    # on the Pi vs 0.08-0.10 for those, under 0.1 s later to start speaking
    # (docs/stt-measurements.md).
    "de": "piper_de_DE-thorsten-medium",
    "vi": "piper_vi_VN-vais1000-medium",
}
_tts_engines = OrderedDict()  # our-lang-code -> TextToSpeech
# RLock (reentrant): handle_tts holds the lock across get_tts_engine() + synthesis,
# and get_tts_engine() re-acquires it on the same thread. A plain Lock() self-deadlocks.
_tts_lock = threading.RLock()
_tts_resident = frozenset()  # see _stt_resident

try:
    import ctypes
    _libc = ctypes.CDLL("libc.so.6")
    _malloc_trim = _libc.malloc_trim
    _malloc_trim.argtypes = [ctypes.c_size_t]
except (OSError, AttributeError):  # not glibc (e.g. macOS): nothing to trim
    _malloc_trim = None


def _close_quietly(model):
    """Free an evicted model's native memory now instead of waiting for GC,
    then ask glibc to return freed pages to the OS. Without the trim, RSS
    kept climbing across language swaps even though the models were freed.
    Callers hold the model's lock, so nothing else is using it."""
    try:
        model.close()
    except Exception as e:
        print(f"[Models] close() failed: {e}")
    if _malloc_trim is not None:
        try:
            _malloc_trim(0)
        except Exception as e:
            print(f"[Models] malloc_trim failed: {e}")


def get_tts_engine(language="en"):
    if language not in TTS_LANG_MAP:
        language = "en"
    with _tts_lock:
        if language in _tts_engines:
            _tts_engines.move_to_end(language)
            return _tts_engines[language]
        from moonshine_voice import TextToSpeech
        moon_lang = TTS_LANG_MAP[language]
        voice = TTS_VOICE_MAP.get(language)
        print(f"[TTS] Loading moonshine-voice (lang={language} -> {moon_lang}, voice={voice or 'default'})...")
        if len(_tts_engines) >= MAX_MODELS:
            oldest_lang, oldest_engine = _tts_engines.popitem(last=False)
            print(f"[TTS] Evicting model for {oldest_lang}")
            _close_quietly(oldest_engine)
            del oldest_engine
        global _tts_resident
        try:
            # moonshine-voice >= 0.1.1: no constructor args; configure, then load().
            tts = TextToSpeech().language(moon_lang)
            if voice:
                tts = tts.voice(voice)
            tts.load()
            _tts_engines[language] = tts
        finally:
            _tts_resident = frozenset(_tts_engines)
        return _tts_engines[language]

def get_stt_recognizer(language="en"):
    if language not in SUPPORTED_STT_LANGS:
        language = "en"
    with _stt_lock:
        if language in _stt_recognizers:
            _stt_recognizers.move_to_end(language)
            return _stt_recognizers[language]
        from moonshine_voice import get_model_for_language, Transcriber, ModelArch
        arch = ModelArch[STT_ARCH[language]]
        options = dict(STT_OPTIONS.get(language, {}))
        if STT_VAD_THRESHOLD:
            options["vad_threshold"] = STT_VAD_THRESHOLD
        print(f"[STT] Loading Moonshine STT (lang={language}, arch={arch.name}, options={options or 'default'})...")
        if len(_stt_recognizers) >= MAX_MODELS:
            oldest_lang, oldest_recognizer = _stt_recognizers.popitem(last=False)
            print(f"[STT] Evicting model for {oldest_lang}")
            _close_quietly(oldest_recognizer)
            del oldest_recognizer
        global _stt_resident
        try:
            local_dir = STT_LOCAL_MODELS.get(language)
            if local_dir:
                # Checked at startup; see local_stt_model_problem().
                model_path, model_arch = local_dir, arch
            else:
                model_path, model_arch = get_model_for_language(language, arch)
            _stt_recognizers[language] = Transcriber(model_path=model_path, model_arch=model_arch,
                                                     options=options or None)
        finally:
            _stt_resident = frozenset(_stt_recognizers)
        return _stt_recognizers[language]


# ---------------------------------------------------------------------------
# Warm-up
#
# Why the first translation was slow:
#   1. litert-lm does not build the Gemma engine until the first
#      /v1/chat/completions request arrives (litert_lm_cli serve_util:
#      get_or_initialize_server_engine). That request pays the whole load.
#   2. Moonshine STT/TTS are built lazily per language, and constructing them is
#      not the whole cost: the first transcribe/synthesize call also does
#      one-time allocation and graph setup.
#   3. The UI starts on Arabic + English, not just English.
#
# So at boot we send one real throwaway request to each model, for both
# starting lanes. When the UI changes a lane's language it POSTs /api/warmup
# and we load what's missing before anyone talks.
#
# Work is organised as "jobs" (boot, or one language swap), each a list of
# steps. GET /api/warmup reports the current job's progress for the UI's
# loading bar. Progress is time-based: each step's expected duration is what
# it took last time (saved to .warmup_timings.json), so the bar gets accurate
# after the first boot.
#
# Race the previous attempt hit: the UI asked for a swap, polled immediately,
# saw "ready" (nothing had started yet), and hid the overlay. Here the POST
# marks the job busy *before* it returns, and returns the status itself.
#
# Set WARMUP_ENABLED=0 to switch all of this off.
# ---------------------------------------------------------------------------
WARMUP_ENABLED = os.environ.get("WARMUP_ENABLED", "1").lower() not in ("0", "false", "no")
WARMUP_LANGS = [l.strip() for l in os.environ.get("WARMUP_LANGS", "ar,en").split(",") if l.strip()]
# Must match the model name the UI sends (App.jsx default "gemma4-e2b"):
# litert-lm re-initializes its engine when the requested model id changes, so a
# warm-up under a different name would be thrown away on the first real request.
WARMUP_LLM_MODEL = os.environ.get("WARMUP_LLM_MODEL", "gemma4-e2b")
WARMUP_LLM_URL = os.environ.get("WARMUP_LLM_URL", "http://127.0.0.1:9379/v1/chat/completions")
WARMUP_LLM_WAIT = int(os.environ.get("WARMUP_LLM_WAIT", "180"))
WARMUP_TIMINGS_PATH = os.path.join(BASE_DIR, ".warmup_timings.json")

# First-boot guesses for a Pi 5 (seconds); replaced by measured values.
DEFAULT_ETAS = {"llm": 45.0, "stt": 12.0, "tts": 14.0}
MAX_SANE_WARMUP_S = 600.0
LANG_NAMES = {"ar": "Arabic", "en": "English", "es": "Spanish",
              "ja": "Japanese", "zh": "Chinese", "ko": "Korean",
              "it": "Italian", "de": "German", "vi": "Vietnamese"}
# Short native-script phrase per language so TTS warm-up exercises each
# language's phonemizer/G2P on boot and on language switches.
TTS_WARMUP_TEXT = {
    "ar": "مرحبا",
    "en": "Hello",
    "es": "Hola",
    "ja": "こんにちは",
    "zh": "你好",
    "ko": "안녕하세요",
    "it": "Ciao",
    "de": "Hallo",
    "vi": "Xin chào",
}

# One condition variable guards all warm-up state. Never wait on _stt_lock /
# _tts_lock while holding it (a load can hold those for many seconds); use the
# _stt_resident / _tts_resident snapshots instead.
_warm_cv = threading.Condition()
_warm = {"job": 0, "phase": "idle", "busy": False, "steps": [], "langs": [],
         "started_at": None, "error": None}
_warm_queued = None    # (job_id, steps, langs) for the worker to run
_warm_pending = None   # lane pair asked for while a job was running (latest wins)
_timings_lock = threading.Lock()


def _load_timings():
    try:
        with open(WARMUP_TIMINGS_PATH) as f:
            d = json.load(f)
        if not isinstance(d, dict):
            return {}
        return {
            k: float(v)
            for k, v in d.items()
            if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 < v <= MAX_SANE_WARMUP_S
        }
    except Exception:
        return {}


def _save_timing(key, seconds):
    if seconds <= 0 or seconds > MAX_SANE_WARMUP_S:
        return
    with _timings_lock:
        t = _load_timings()
        old = t.get(key)
        # A step that was already warm (e.g. only server.py restarted, so Gemma
        # was still loaded in litert-lm) finishes almost instantly. Don't let
        # that wipe out the real cold-load time.
        if old and seconds < 0.25 * old:
            return
        t[key] = round(seconds, 2)
        try:
            with open(WARMUP_TIMINGS_PATH, "w") as f:
                json.dump(t, f)
        except Exception:
            pass  # read-only checkout etc.; ETAs just stay at their defaults


def _make_step(kind, lang=None, timings=None):
    key = "llm" if kind == "llm" else f"{kind}:{lang}"
    name = LANG_NAMES.get(lang, (lang or "").upper())
    label = {"llm": "Gemma translation model",
             "stt": f"{name} speech recognition",
             "tts": f"{name} voice"}[kind]
    return {"id": key, "kind": kind, "lang": lang,
            "track": "llm" if kind == "llm" else "speech",
            "label": label, "status": "pending",
            "eta": float((timings or {}).get(key, DEFAULT_ETAS[kind]))}


def _missing_lang_steps(langs, timings):
    steps = [_make_step("stt", l, timings) for l in langs
             if l in SUPPORTED_STT_LANGS and l not in _stt_resident]
    steps += [_make_step("tts", l, timings) for l in langs
              if l in TTS_LANG_MAP and l not in _tts_resident]
    return steps


def _start_job_locked(phase, steps, langs):
    """Caller holds _warm_cv. Publishes the job as busy immediately."""
    global _warm_queued
    _warm["job"] += 1
    _warm.update(phase=phase, busy=True, steps=steps, langs=list(langs),
                 started_at=time.monotonic(), error=None)
    _warm_queued = (_warm["job"], steps, list(langs))
    _warm_cv.notify_all()


def _finish_job_locked():
    """Caller holds _warm_cv. Chain straight into a queued swap, or go idle."""
    global _warm_pending
    langs, _warm_pending = _warm_pending, None
    if langs:
        steps = _missing_lang_steps(langs, _load_timings())
        if steps:
            _start_job_locked("language", steps, langs)
            return
    _warm.update(busy=False, phase="idle")


def _set_step(job, step_id, **fields):
    with _warm_cv:
        if _warm["job"] != job:
            return
        for st in _warm["steps"]:
            if st["id"] == step_id:
                st.update(fields)
                if fields.get("status") == "error" and not _warm["error"]:
                    _warm["error"] = f"{st['label']}: {fields.get('detail', 'failed')}"


def _warm_llm():
    """One short, real completion so litert-lm builds the engine now."""
    payload = json.dumps({
        "model": WARMUP_LLM_MODEL,
        "messages": [
            {"role": "system", "content": "Translate from English to Arabic. Output only the translation."},
            {"role": "user", "content": "Hello"},
        ],
    }).encode("utf-8")
    deadline = time.monotonic() + WARMUP_LLM_WAIT
    last_err = None
    while time.monotonic() < deadline:
        try:
            req = urllib.request.Request(WARMUP_LLM_URL, data=payload, method="POST",
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=WARMUP_LLM_WAIT) as resp:
                resp.read()
            return
        except urllib.error.HTTPError as e:
            last_err = f"HTTP {e.code}"
            if 400 <= e.code < 500:  # e.g. wrong model name; retrying won't help
                break
            time.sleep(2)
        except Exception as e:  # litert-lm not listening yet, etc.
            last_err = str(e)
            time.sleep(2)
    raise RuntimeError(last_err or "timed out")


def _run_step(job, st):
    kind, lang = st["kind"], st["lang"]
    _set_step(job, st["id"], status="running", started_at=time.monotonic())
    print(f"[Warmup] Loading {st['label']}...", flush=True)
    t0 = time.monotonic()
    try:
        if kind == "llm":
            cold = True
            _warm_llm()
        elif kind == "stt":
            cold = lang not in _stt_resident
            with _stt_lock:
                rec = get_stt_recognizer(lang)
                # Quiet noise rather than pure zeros so the model actually runs.
                rec.transcribe_without_streaming(
                    (np.random.default_rng(0).standard_normal(16000) * 1e-3).astype(np.float32), 16000)
        else:
            cold = lang not in _tts_resident
            with _tts_lock:
                get_tts_engine(lang).synthesize(TTS_WARMUP_TEXT.get(lang, "Hello"))
        secs = time.monotonic() - t0
        if cold:
            _save_timing(st["id"], secs)
        _set_step(job, st["id"], status="done", seconds=round(secs, 2))
        print(f"[Warmup] {st['label']} ready in {secs:.1f}s", flush=True)
    except Exception as e:
        _set_step(job, st["id"], status="error", detail=str(e))
        print(f"[Warmup] {st['label']} failed ({e}); it will load on first use.", flush=True)


def _run_job(job, steps, langs):
    # Gemma lives in the litert-lm process, so it loads alongside Moonshine.
    llm_steps = [st for st in steps if st["track"] == "llm"]
    llm_thread = None
    if llm_steps:
        llm_thread = threading.Thread(
            target=lambda: [_run_step(job, st) for st in llm_steps], daemon=True)
        llm_thread.start()
    # Touch the lane languages that are already loaded so the LRU caches evict
    # the language being replaced, not the one staying on the other lane.
    for lang in langs:
        if lang in _stt_resident:
            with _stt_lock:
                get_stt_recognizer(lang)
        if lang in _tts_resident:
            with _tts_lock:
                get_tts_engine(lang)
    for st in steps:
        if st["track"] == "speech":
            _run_step(job, st)
    if llm_thread:
        llm_thread.join()


def _warm_worker():
    global _warm_queued
    while True:
        with _warm_cv:
            while _warm_queued is None:
                _warm_cv.wait()
            job, steps, langs = _warm_queued
            _warm_queued = None
        t0 = time.monotonic()
        _run_job(job, steps, langs)
        print(f"[Warmup] Job {job} done in {time.monotonic() - t0:.1f}s", flush=True)
        with _warm_cv:
            _finish_job_locked()


def _load_last_langs():
    try:
        with open(LAST_LANGS_PATH) as f:
            raw = f.read().strip()
        langs = [l.strip() for l in raw.split(",") if l.strip() in LANG_NAMES]
        langs = list(dict.fromkeys(langs))[:MAX_MODELS]
        return langs if len(langs) >= 2 else None
    except Exception:
        return None


def _save_last_langs(langs):
    cleaned = [l for l in dict.fromkeys(langs) if l in LANG_NAMES][:MAX_MODELS]
    if len(cleaned) < 2:
        return
    try:
        with open(LAST_LANGS_PATH, "w") as f:
            f.write(",".join(cleaned) + "\n")
    except Exception:
        pass


def _wifi_rfkill_blocked():
    rfkill = shutil.which("rfkill") or "/usr/sbin/rfkill"
    try:
        out = subprocess.check_output([rfkill, "list", "wifi"], text=True, timeout=2)
        if "Soft blocked: yes" in out or "Hard blocked: yes" in out:
            return True
        if "Soft blocked: no" in out:
            return False
    except Exception:
        pass
    return None


def _run_nmcli(args, timeout=20):
    cmd = ["nmcli", *args]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    err = (res.stderr or "").lower()
    if res.returncode != 0 and ("not authorized" in err or "insufficient privileges" in err):
        res = subprocess.run(["sudo", "-n", "nmcli", *args], capture_output=True, text=True, timeout=timeout)
    return res


def _split_nmcli_terse(line):
    fields = []
    cur = []
    escaped = False
    for ch in line:
        if escaped:
            cur.append(ch)
            escaped = False
        elif ch == "\\":
            escaped = True
        elif ch == ":":
            fields.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    fields.append("".join(cur))
    return fields


def _get_wifi_iface():
    if shutil.which("nmcli") is None:
        return (None, "", "")
    try:
        res = _run_nmcli(["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device", "status"], timeout=5)
        if res.returncode != 0:
            return (None, "", "")
        for line in res.stdout.splitlines():
            parts = _split_nmcli_terse(line)
            if len(parts) >= 4 and parts[1] == "wifi":
                return (parts[0], parts[2], parts[3])
    except Exception:
        pass
    return (None, "", "")


def _get_saved_wifi_connections():
    saved = {}
    if shutil.which("nmcli") is None:
        return saved
    try:
        res = _run_nmcli(["-t", "-f", "NAME,UUID,TYPE", "connection", "show"], timeout=5)
        if res.returncode != 0:
            return saved
        for line in res.stdout.splitlines():
            parts = _split_nmcli_terse(line)
            if len(parts) >= 3 and parts[2] == "802-11-wireless":
                name, uuid = parts[0], parts[1]
                ssid_res = _run_nmcli(["-g", "802-11-wireless.ssid", "connection", "show", "uuid", uuid], timeout=5)
                ssid = ssid_res.stdout.strip() if ssid_res.returncode == 0 else ""
                if ssid:
                    saved.setdefault(ssid, []).append({"name": name, "uuid": uuid})
    except Exception:
        pass
    return saved


def _get_wifi_ip(iface):
    if not iface:
        return None
    try:
        res = _run_nmcli(["-g", "IP4.ADDRESS", "device", "show", iface], timeout=5)
        if res.returncode == 0:
            first = next((ln.strip() for ln in res.stdout.splitlines() if ln.strip()), "")
            if first:
                return first.split("/", 1)[0]
    except Exception:
        pass
    return None


def _get_active_wifi_ssid(iface, active_conn):
    if not iface or not active_conn:
        return None
    try:
        res = _run_nmcli(["-g", "802-11-wireless.ssid", "connection", "show", active_conn], timeout=4)
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()
    except Exception:
        pass
    return None


def _wifi_status(rescan=False):
    wifi_blocked = _wifi_rfkill_blocked()
    if shutil.which("nmcli") is None:
        return {
            "available": False,
            "iface": None,
            "wifi_blocked": wifi_blocked,
            "state": "",
            "current_ssid": None,
            "wifi_ip": None,
            "networks": [],
            "saved_only": [],
        }

    iface, state, active_conn = _get_wifi_iface()
    if rescan and iface and not wifi_blocked:
        try:
            _run_nmcli(["device", "wifi", "rescan", "ifname", iface], timeout=12)
        except Exception:
            pass

    saved_map = _get_saved_wifi_connections()
    wifi_ip = _get_wifi_ip(iface) if (iface and not wifi_blocked) else None
    by_ssid = {}

    if iface and not wifi_blocked:
        try:
            res = _run_nmcli(
                ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "no", "ifname", iface],
                timeout=10,
            )
            if res.returncode == 0:
                for line in res.stdout.splitlines():
                    parts = _split_nmcli_terse(line)
                    if len(parts) < 4:
                        continue
                    in_use = parts[0].strip() == "*"
                    ssid = parts[1]
                    if not ssid:
                        continue
                    try:
                        signal = max(0, min(100, int(parts[2])))
                    except ValueError:
                        signal = 0
                    sec = parts[3].strip()
                    if sec == "--":
                        sec = ""
                    existing = by_ssid.get(ssid)
                    if existing is None:
                        by_ssid[ssid] = {
                            "ssid": ssid,
                            "signal": signal,
                            "security": sec,
                            "secured": bool(sec),
                            "in_use": in_use,
                            "saved": ssid in saved_map,
                        }
                    else:
                        if signal > existing["signal"]:
                            existing["signal"] = signal
                        if in_use:
                            existing["in_use"] = True
                        if sec and not existing["security"]:
                            existing["security"] = sec
                            existing["secured"] = True
        except Exception:
            pass

    networks = sorted(
        by_ssid.values(),
        key=lambda n: (not n["in_use"], not n["saved"], -n["signal"], n["ssid"].lower()),
    )
    current_ssid = next((n["ssid"] for n in networks if n["in_use"]), None)
    if current_ssid is None and not wifi_blocked and active_conn:
        current_ssid = _get_active_wifi_ssid(iface, active_conn)

    saved_only = [
        {"ssid": s, "saved": True}
        for s in sorted(saved_map.keys(), key=str.lower)
        if s not in by_ssid
    ]
    return {
        "available": bool(iface),
        "iface": iface,
        "wifi_blocked": wifi_blocked,
        "state": state,
        "current_ssid": current_ssid,
        "wifi_ip": wifi_ip,
        "networks": networks,
        "saved_only": saved_only,
    }


def _pipewire_env():
    env = os.environ.copy()
    uid = os.getuid()
    if "XDG_RUNTIME_DIR" not in env:
        env["XDG_RUNTIME_DIR"] = f"/run/user/{uid}"
    if "DBUS_SESSION_BUS_ADDRESS" not in env:
        env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path=/run/user/{uid}/bus"
    return env


def _read_respeaker_channel():
    if not os.path.isfile(RESPEAKER_LOOPBACK_CONF):
        return None
    try:
        with open(RESPEAKER_LOOPBACK_CONF, "r", encoding="utf-8") as f:
            text = f.read()
        import re
        m = re.search(r"audio\.position\s*=\s*\[\s*(FL|FR)\s*\]", text)
        if m:
            return "conference" if m.group(1) == "FL" else "asr"
    except OSError:
        pass
    return None


def _get_mic_status():
    import re
    env = _pipewire_env()
    source = None
    description = ""
    gain = None
    muted = False

    try:
        out = subprocess.check_output(["pactl", "info"], text=True, timeout=3, env=env)
        m = re.search(r"^Default Source:\s*(.+)$", out, re.MULTILINE)
        if m:
            source = m.group(1).strip()
    except Exception:
        pass

    if source:
        try:
            out = subprocess.check_output(["pactl", "list", "sources"], text=True, timeout=3, env=env)
            in_block = False
            for line in out.splitlines():
                s = line.strip()
                if s.startswith("Name:"):
                    in_block = (s.split(":", 1)[1].strip() == source)
                elif in_block and s.startswith("Description:"):
                    description = s.split(":", 1)[1].strip()
                    break
        except Exception:
            pass

    try:
        out = subprocess.check_output(
            ["wpctl", "get-volume", "@DEFAULT_AUDIO_SOURCE@"],
            text=True, timeout=3, env=env,
        )
        m = re.search(r"Volume:\s+([0-9.]+)", out)
        if m:
            gain = round(float(m.group(1)) * 100)
        muted = "[MUTED]" in out
    except Exception:
        pass

    hardware_dsp = bool(
        source and re.search(r"respeaker|xvf3800|seeed", f"{source} {description}", re.I)
    )
    return {
        "available": bool(source),
        "source": source,
        "description": description or source or "",
        "hardware_dsp": hardware_dsp,
        "gain": gain,
        "muted": muted,
        "channel": _read_respeaker_channel(),
    }


def _reapply_audio_defaults(env):
    res_sink = None
    has_asr = False
    for _ in range(16):
        try:
            sinks = subprocess.check_output(["pactl", "list", "short", "sinks"], text=True, timeout=2, env=env)
            for ln in sinks.splitlines():
                cols = ln.split()
                if len(cols) >= 2 and any(k in cols[1].lower() for k in ("xvf", "respeaker", "seeed")):
                    res_sink = cols[1]
                    break
            sources = subprocess.check_output(["pactl", "list", "short", "sources"], text=True, timeout=2, env=env)
            has_asr = any(len(ln.split()) >= 2 and ln.split()[1] == "respeaker_asr" for ln in sources.splitlines())
            if res_sink and has_asr:
                break
        except Exception:
            pass
        time.sleep(0.5)

    if res_sink:
        subprocess.run(["pactl", "set-default-sink", res_sink], check=False, timeout=2, env=env,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if has_asr:
        subprocess.run(["pactl", "set-default-source", "respeaker_asr"], check=False, timeout=2, env=env,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    try:
        if os.path.isfile(VOLUME_STATE_PATH):
            with open(VOLUME_STATE_PATH, "r") as vf:
                vol = min(VOLUME_MAX, max(0.0, float(vf.read().strip())))
            subprocess.run(["wpctl", "set-volume", "-l", f"{VOLUME_MAX:.2f}", "@DEFAULT_AUDIO_SINK@", f"{vol:.2f}"],
                           check=False, timeout=2, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass

    try:
        mic_gain = 1.0
        if os.path.isfile(MIC_GAIN_STATE_PATH):
            with open(MIC_GAIN_STATE_PATH, "r") as mf:
                mic_gain = min(2.0, max(0.5, float(mf.read().strip())))
        subprocess.run(["wpctl", "set-mute", "@DEFAULT_AUDIO_SOURCE@", "0"],
                       check=False, timeout=2, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["wpctl", "set-volume", "@DEFAULT_AUDIO_SOURCE@", f"{mic_gain:.2f}"],
                       check=False, timeout=2, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def _get_system_info():
    ips = []
    try:
        out = subprocess.check_output(["hostname", "-I"], text=True, timeout=2).strip()
        for tok in out.split():
            if ":" not in tok and not tok.startswith("127."):
                ips.append(tok)
    except Exception:
        pass
    if not ips:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            s.close()
            if ip and not ip.startswith("127."):
                ips.append(ip)
        except Exception:
            pass

    wifi_blocked = _wifi_rfkill_blocked()
    iface, _state, active_conn = _get_wifi_iface()
    wifi_ssid = _get_active_wifi_ssid(iface, active_conn) if (iface and not wifi_blocked) else None

    power_dir = os.path.dirname(POWEROFF_REQUEST_FILE) or "/run/x1200"
    return {
        "ips": ips,
        "wifi_blocked": wifi_blocked,
        "wifi_available": bool(iface),
        "wifi_ssid": wifi_ssid,
        "radios_off_on_battery": os.environ.get("RADIOS_OFF_ON_BATTERY", "0") == "1",
        "keep_radios_on": os.path.exists(RADIOS_OVERRIDE_FILE),
        "can_power_control": os.path.isdir(power_dir) and os.access(power_dir, os.W_OK),
    }


def request_warm_languages(langs):
    """POST /api/warmup. Returns the status, already marked busy if work starts."""
    global _warm_pending
    langs = [l for l in dict.fromkeys(langs) if isinstance(l, str) and l][:MAX_MODELS]
    if len(langs) >= 2:
        _save_last_langs(langs)
    with _warm_cv:
        if WARMUP_ENABLED and langs:
            if _warm["busy"]:
                _warm_pending = langs
            else:
                steps = _missing_lang_steps(langs, _load_timings())
                if steps:
                    _start_job_locked("language", steps, langs)
        return _status_locked()


def start_warmup():
    if not WARMUP_ENABLED:
        print("[Warmup] Disabled (WARMUP_ENABLED=0); models load on first use.", flush=True)
        return
    threading.Thread(target=_warm_worker, daemon=True, name="warmup").start()
    timings = _load_timings()
    if "WARMUP_LANGS" in os.environ:
        langs = WARMUP_LANGS[:MAX_MODELS]
    else:
        langs = _load_last_langs() or WARMUP_LANGS[:MAX_MODELS]
    steps = [_make_step("llm", timings=timings)] + _missing_lang_steps(langs, timings)
    with _warm_cv:
        _start_job_locked("boot", steps, langs)


# ---------------------------------------------------------------------------
# Model downloads
#
# The kiosk usually runs offline, and a model that isn't on the Pi only fails
# when someone picks that language. So after the boot warm-up, a background
# thread checks that every pinned STT model and TTS voice is on disk. The check
# reads the file lists and sizes built into moonshine-voice, so it needs no
# network. If anything is missing and download.moonshine.ai is reachable, it
# downloads just that; if offline, it checks again every
# MODEL_DOWNLOAD_RETRY_S seconds until everything is there.
#
# moonshine-voice writes each file to a temp file under a file lock and skips
# files it already has, so this can't clash with a language loading the same
# model at the same time; that load just waits for the file.
# Local models (STT_LOCAL_MODELS) can't be downloaded and are skipped.
AUTO_DOWNLOAD_MODELS = os.environ.get("AUTO_DOWNLOAD_MODELS", "1").strip() != "0"
MODEL_DOWNLOAD_RETRY_S = 600
MODEL_DOWNLOAD_HOST = "download.moonshine.ai"


def _file_ok(path, size):
    return os.path.isfile(path) and (not isinstance(size, int) or os.path.getsize(path) == size)


def missing_speech_models():
    """[(kind, lang)] for each pinned STT model or TTS voice not fully on disk."""
    from moonshine_voice import ModelArch
    from moonshine_voice import download as mvd
    missing = []
    cache = str(mvd._cache_root_dir(None))
    for lang in sorted(SUPPORTED_STT_LANGS):
        if lang in STT_LOCAL_MODELS:
            continue
        try:
            info = mvd.find_model_info(lang, ModelArch[STT_ARCH[lang]])
            groups = [mvd._primary_stt_group(info)]
            spelling = mvd._spelling_group_for_language(info["language"])
            if spelling:
                groups.append(spelling)
            ok = all(_file_ok(os.path.join(cache, g["base_url"].replace("https://", ""), f["name"]),
                              f.get("size"))
                     for g in groups for f in g.get("files", []))
        except Exception as e:  # e.g. a moonshine-voice upgrade moved things
            print(f"[Models] Couldn't check STT {lang}: {e}", flush=True)
            ok = False
        if not ok:
            missing.append(("stt", lang))
    root = mvd.tts_asset_cache_path()
    for lang, tag in sorted(TTS_LANG_MAP.items()):
        try:
            keys = mvd.list_tts_dependency_keys(tag, voice=TTS_VOICE_MAP.get(lang))
            ok = all(os.path.isfile(os.path.join(root, k))
                     for k in keys if mvd.is_downloadable_tts_asset_key(k))
        except Exception as e:
            print(f"[Models] Couldn't check TTS {lang}: {e}", flush=True)
            ok = False
        if not ok:
            missing.append(("tts", lang))
    return missing


def _download_speech_model(kind, lang):
    from moonshine_voice import ModelArch, get_model_for_language
    from moonshine_voice import download as mvd
    if kind == "stt":
        get_model_for_language(lang, ModelArch[STT_ARCH[lang]])
    else:
        # Fetch the files only; loading the voice would cost memory next to Gemma.
        keys = mvd.list_tts_dependency_keys(TTS_LANG_MAP[lang], voice=TTS_VOICE_MAP.get(lang))
        mvd._download_asset_keys(keys, mvd.tts_asset_cache_path(), show_progress=False)


def _online(timeout=5):
    try:
        socket.create_connection((MODEL_DOWNLOAD_HOST, 443), timeout=timeout).close()
        return True
    except OSError:
        return False


def _describe(missing):
    return ", ".join(f"{LANG_NAMES.get(l, l)} {'speech recognition' if k == 'stt' else 'voice'}"
                     for k, l in missing)


def _model_download_worker():
    # Let the boot warm-up go first: it loads Gemma and both starting lanes,
    # downloading their models itself if needed.
    while warmup_status()["busy"]:
        time.sleep(2)
    while True:
        try:
            missing = missing_speech_models()
            if not missing:
                print("[Models] All speech models are on the device.", flush=True)
                return
            if _online():
                print(f"[Models] Downloading {len(missing)} missing: {_describe(missing)}", flush=True)
                for kind, lang in missing:
                    t0 = time.time()
                    try:
                        _download_speech_model(kind, lang)
                        print(f"[Models] Downloaded {_describe([(kind, lang)])} "
                              f"({time.time() - t0:.0f}s)", flush=True)
                    except Exception as e:
                        print(f"[Models] Failed {_describe([(kind, lang)])}: {e}", flush=True)
                if not missing_speech_models():
                    print("[Models] All speech models are on the device.", flush=True)
                    return
            else:
                print(f"[Models] {len(missing)} missing ({_describe(missing)}); no internet, "
                      f"checking again in {MODEL_DOWNLOAD_RETRY_S // 60} min.", flush=True)
        except Exception as e:
            print(f"[Models] Check failed: {e}", flush=True)
        time.sleep(MODEL_DOWNLOAD_RETRY_S)


def start_model_downloads():
    if not AUTO_DOWNLOAD_MODELS:
        print("[Models] Automatic downloads disabled (AUTO_DOWNLOAD_MODELS=0).", flush=True)
        return
    threading.Thread(target=_model_download_worker, daemon=True, name="model-download").start()


def _status_locked():
    now = time.monotonic()
    steps = _warm["steps"]
    # Expected seconds left per track; the tracks run in parallel, so the job
    # finishes when the slowest track does.
    remaining = {}
    for st in steps:
        if st["status"] in ("done", "error"):
            left = 0.0
        elif st["status"] == "running":
            # Running over its estimate: assume ~1s more, so the bar creeps
            # toward the end instead of stalling or claiming 100%.
            left = max(st["eta"] - (now - st.get("started_at", now)), 1.0)
        else:
            left = st["eta"]
        remaining[st["track"]] = remaining.get(st["track"], 0.0) + left
    left = max(remaining.values()) if remaining else 0.0
    elapsed = now - _warm["started_at"] if _warm["started_at"] else 0.0
    if not _warm["busy"]:
        progress = 1.0
    elif elapsed + left <= 0:
        progress = 0.0
    else:
        progress = min(elapsed / (elapsed + left), 0.99)
    running = [st for st in steps if st["status"] == "running"]
    # Prefer the speech step for the headline: it changes more often than Gemma.
    current = next((st for st in running if st["track"] == "speech"), running[0] if running else None)
    loading_langs = list(dict.fromkeys(st["lang"] for st in steps if st["lang"]))
    return {
        "job": _warm["job"],
        "phase": _warm["phase"],
        "busy": _warm["busy"],
        "ready": not _warm["busy"],
        "progress": round(progress, 4),
        "elapsed": round(elapsed, 1),
        "remaining": round(left, 1) if _warm["busy"] else 0.0,
        "label": current["label"] if current else ("Finishing" if _warm["busy"] else "Ready"),
        "loading_langs": [{"code": l, "name": LANG_NAMES.get(l, l)} for l in loading_langs],
        # The lane pair this job is for, in lane order; the UI writes the
        # loading message once in each of these languages.
        "langs": list(_warm["langs"]),
        "steps": [{"id": st["id"], "label": st["label"], "status": st["status"]} for st in steps],
        "error": _warm["error"],
        # Languages with speech recognition; the UI makes the rest listen-only.
        "stt_langs": sorted(SUPPORTED_STT_LANGS),
    }


def warmup_status():
    with _warm_cv:
        return _status_locked()


PORT = 3000

class ProxyHTTPRequestHandler(http.server.BaseHTTPRequestHandler):
    def end_headers(self):
        # Add CORS headers
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE')
        self.send_header('Access-Control-Allow-Headers', 'X-Requested-With, Content-Type, x-target-url, authorization')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def handle_proxy(self):
        # Parse query parameter "url"
        parsed_path = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed_path.query)
        target_url = query.get('url', [None])[0]

        if not target_url:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b'Error: Missing "url" query parameter.')
            return

        # Restrict target URL to local LLM endpoint (http/https localhost/127.0.0.1)
        parsed_target = urllib.parse.urlparse(target_url)
        if parsed_target.scheme not in ('http', 'https') or parsed_target.hostname not in ('localhost', '127.0.0.1') or parsed_target.port not in (9379, None):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: Proxy target must be localhost:9379')
            return

        print(f"[Proxy] Routing {self.command} request to: {target_url}")
        
        # Read request body if method is POST/PUT/PATCH
        body = None
        if self.command in ['POST', 'PUT', 'PATCH']:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length)

        # Build request to target url
        req = urllib.request.Request(
            target_url,
            data=body,
            method=self.command
        )

        # Forward headers (Content-Type, Authorization, etc.)
        for key, val in self.headers.items():
            if key.lower() not in ['host', 'connection', 'content-length', 'x-target-url']:
                req.add_header(key, val)

        try:
            with urllib.request.urlopen(req, timeout=300) as response:
                res_body = response.read()
                self.send_response(response.status)
                # Forward response headers
                for key, val in response.headers.items():
                    if key.lower() not in ['content-length', 'connection']:
                        self.send_header(key, val)
                self.end_headers()
                self.wfile.write(res_body)
        except urllib.error.HTTPError as e:
            print(f"[Proxy Error] HTTP Error {e.code}: {e.reason}")
            try:
                res_body = e.read()
            except Exception:
                res_body = str(e).encode('utf-8')
            self.send_response(e.code)
            self.end_headers()
            self.wfile.write(res_body)
        except Exception as e:
            print(f"[Proxy Error] Exception: {e}")
            self.send_response(500)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_tts(self):
        parsed_path = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed_path.query)
        text = query.get('text', [None])[0]
        lang = query.get('lang', ['en'])[0]

        if not text:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b'Error: Missing "text" parameter.')
            return

        print(f"[TTS] Synthesizing with moonshine-voice: {text[:50]}... (lang: {lang})")

        try:
            with _tts_lock:
                engine = get_tts_engine(lang)
                audio, sample_rate = engine.synthesize(text)

            # moonshine-voice returns mono float samples in [-1, 1]; encode to 16-bit PCM WAV.
            samples = np.asarray(audio, dtype=np.float32)
            samples = np.clip(samples, -1.0, 1.0)
            pcm16 = (samples * 32767.0).astype('<i2')

            with io.BytesIO() as buf:
                with wave.open(buf, 'wb') as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(int(sample_rate))
                    wf.writeframes(pcm16.tobytes())
                wav_bytes = buf.getvalue()

            self.send_response(200)
            self.send_header('Content-Type', 'audio/wav')
            self.send_header('Content-Length', str(len(wav_bytes)))
            self.end_headers()
            self.wfile.write(wav_bytes)
        except Exception as e:
            traceback.print_exc()
            print(f"[TTS Error] Exception: {e}")
            self.send_response(500)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_stt(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length)
            
            if not body:
                raise ValueError("No body data")
                
            data = json.loads(body.decode('utf-8'))
            audio_b64 = data.get('audio_base64')
            if not audio_b64:
                raise ValueError("Missing audio_base64 parameter")

            language = data.get('language', 'en')
            if language not in SUPPORTED_STT_LANGS:
                # get_stt_recognizer() would fall back to English and return a
                # confident but wrong transcript.
                raise ValueError(f"No speech recognition for language '{language}'")
            raw_data = base64.b64decode(audio_b64)
            
            # The browser sends a raw Float32Array buffer
            audio_np = np.frombuffer(raw_data, dtype=np.float32)

            with _stt_lock:
                recognizer = get_stt_recognizer(language)
                transcript = recognizer.transcribe_without_streaming(audio_np, 16000)
            text = " ".join([line.text for line in transcript.lines])
            print(f"[STT] Transcribed: {text}")

            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({"text": text}).encode('utf-8'))
        except Exception as e:
            traceback.print_exc()
            print(f"[STT Error] Exception: {e}")
            self.send_response(500)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_warmup(self):
        """GET: status JSON. POST {"langs": ["ar", "en"]}: load those in the background."""
        try:
            if self.command == 'POST':
                n = int(self.headers.get('Content-Length', 0))
                data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
                langs = data.get('langs') or []
                if not isinstance(langs, list):
                    raise ValueError('langs must be a list')
                status = request_warm_languages(langs)
            else:
                status = warmup_status()
            payload = json.dumps(status).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as e:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_volume(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: Volume control is only accessible locally')
            return

        try:
            content_length = int(self.headers.get('Content-Length', 0))
            if content_length > 0:
                body = self.rfile.read(content_length)
                data = json.loads(body.decode('utf-8')) if body else {}
                action = data.get('action')
            else:
                action = "get"
            
            import subprocess
            import re
            
            # PipeWire/wpctl needs XDG_RUNTIME_DIR to find its socket.
            # The server process may not have it set (e.g. when launched by systemd).
            env = os.environ.copy()
            if 'XDG_RUNTIME_DIR' not in env:
                uid = os.getuid()
                env['XDG_RUNTIME_DIR'] = f'/run/user/{uid}'
            
            def get_vol():
                # Try wpctl (PipeWire) first - outputs "Volume: 0.75"
                try:
                    out = subprocess.check_output(
                        ["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"],
                        text=True, timeout=2, env=env
                    )
                    m = re.search(r'Volume:\s+([0-9.]+)', out)
                    if m:
                        return round(float(m.group(1)) * 100)
                except Exception:
                    pass
                # Try pactl (PulseAudio)
                try:
                    out = subprocess.check_output(
                        ["pactl", "get-sink-volume", "@DEFAULT_SINK@"],
                        text=True, timeout=2, env=env
                    )
                    m = re.search(r'(\d+)%', out)
                    if m:
                        return int(m.group(1))
                except Exception:
                    pass
                # Try amixer
                try:
                    out = subprocess.check_output(
                        ["amixer", "sget", "Master"],
                        text=True, timeout=2, env=env
                    )
                    m = re.search(r'\[(\d+)%\]', out)
                    if m:
                        return int(m.group(1))
                except Exception:
                    pass
                return None

            def set_vol(direction):
                # Try wpctl first
                try:
                    arg = "5%+" if direction == "up" else "5%-"
                    subprocess.run(
                        ["wpctl", "set-volume", "-l", f"{VOLUME_MAX:.2f}", "@DEFAULT_AUDIO_SINK@", arg],
                        check=True, timeout=2, env=env,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
                    )
                    return True
                except Exception:
                    pass
                # Try pactl
                try:
                    arg = "+5%" if direction == "up" else "-5%"
                    subprocess.run(
                        ["pactl", "set-sink-volume", "@DEFAULT_SINK@", arg],
                        check=True, timeout=2, env=env,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
                    )
                    return True
                except Exception:
                    pass
                # Try amixer
                try:
                    arg = "5%+" if direction == "up" else "5%-"
                    subprocess.run(
                        ["amixer", "sset", "Master", arg],
                        check=True, timeout=2, env=env,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
                    )
                    return True
                except Exception:
                    pass
                return False

            def clamp_vol():
                # wpctl's -l already caps "up"; this also covers the pactl and
                # amixer fallbacks, and a volume set above the cap elsewhere.
                vol = get_vol()
                cap = round(VOLUME_MAX * 100)
                if vol is None or vol <= cap:
                    return
                for cmd in (["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", f"{VOLUME_MAX:.2f}"],
                            ["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{cap}%"],
                            ["amixer", "sset", "Master", f"{cap}%"]):
                    try:
                        subprocess.run(cmd, check=True, timeout=2, env=env,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                        return
                    except Exception:
                        pass

            success = False
            if action in ("up", "down"):
                success = set_vol(action)
                if success:
                    clamp_vol()
            elif action == "get":
                success = True

            if success:
                current_vol = get_vol()
                if action in ("up", "down") and current_vol is not None:
                    try:
                        with open(VOLUME_STATE_PATH, "w") as vf:
                            vf.write(f"{min(100, max(0, int(current_vol))) / 100.0:.2f}\n")
                    except OSError:
                        pass
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"status": "ok", "volume": current_vol,
                                             "max": round(VOLUME_MAX * 100)}).encode('utf-8'))
            else:
                self.send_response(500)
                self.end_headers()
                self.wfile.write(b'Failed to change system volume')
        except Exception as e:
            self.send_response(500)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_battery(self):
        # Battery status from tools/x1200_monitor.py (handheld case). The server
        # never touches I2C itself: the monitor is the only reader of the X1200.
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: battery status is only accessible locally')
            return
        try:
            with open(BATTERY_STATUS_FILE) as f:
                status = json.load(f)
            if not isinstance(status, dict):
                raise ValueError("status is not an object")
            age = time.time() - status.get("updated", 0)
            status["stale"] = age > BATTERY_STALE_S
        except (OSError, ValueError):
            status = {"available": False}
        payload = json.dumps(status).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_backlight(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: backlight control is only accessible locally')
            return
        try:
            if self.command == 'POST':
                n = int(self.headers.get('Content-Length', 0))
                data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
                if 'brightness' not in data or isinstance(data['brightness'], bool):
                    raise ValueError('brightness must be an integer 0..100')
                _backlight.set_brightness(int(data['brightness']))
            payload = json.dumps(_backlight.status()).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as e:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

    def handle_poweroff(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: poweroff is only accessible locally')
            return
        try:
            n = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
            action = str(data.get('action') or 'poweroff')
            if action not in ('poweroff', 'reboot'):
                raise ValueError('action must be poweroff or reboot')
            reason = str(data.get('reason') or 'idle')
            directory = os.path.dirname(POWEROFF_REQUEST_FILE) or '.'
            fd, tmp = tempfile.mkstemp(dir=directory, prefix='.poweroff-')
            try:
                with os.fdopen(fd, 'w') as f:
                    json.dump({'action': action, 'reason': reason, 'requested_at': int(time.time())}, f)
                os.chmod(tmp, 0o644)
                os.replace(tmp, POWEROFF_REQUEST_FILE)
            except BaseException:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise
            payload = json.dumps({'ok': True, 'action': action}).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as e:
            payload = json.dumps({'ok': False, 'error': str(e)}).encode('utf-8')
            self.send_response(503)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    def handle_system(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: system info is only accessible locally')
            return
        try:
            if self.command == 'POST':
                n = int(self.headers.get('Content-Length', 0))
                data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
                if 'keep_radios_on' in data:
                    if data['keep_radios_on']:
                        directory = os.path.dirname(RADIOS_OVERRIDE_FILE) or '/run/x1200'
                        fd, tmp = tempfile.mkstemp(dir=directory, prefix='.radios-')
                        os.close(fd)
                        os.chmod(tmp, 0o644)
                        os.replace(tmp, RADIOS_OVERRIDE_FILE)
                    else:
                        try:
                            os.unlink(RADIOS_OVERRIDE_FILE)
                        except FileNotFoundError:
                            pass
            payload = json.dumps(_get_system_info()).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as e:
            payload = json.dumps({'error': str(e)}).encode('utf-8')
            self.send_response(503)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    def _send_json(self, status_code, data):
        payload = json.dumps(data).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_wifi(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: wifi control is only accessible locally')
            return

        if self.command == 'GET':
            parsed = urllib.parse.urlparse(self.path)
            query = urllib.parse.parse_qs(parsed.query)
            rescan = query.get('rescan', ['0'])[0].lower() in ('1', 'true', 'yes')
            self._send_json(200, _wifi_status(rescan=rescan))
            return

        try:
            n = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
            action = str(data.get('action') or '').strip().lower()

            if action == 'scan':
                self._send_json(200, {'ok': True, **_wifi_status(rescan=True)})
                return

            if _wifi_rfkill_blocked() is True:
                self._send_json(400, {'ok': False, 'error': 'Wi-Fi is disabled'})
                return

            iface, _state, _active = _get_wifi_iface()
            if not iface:
                self._send_json(400, {'ok': False, 'error': 'No Wi-Fi adapter found'})
                return

            if action == 'disconnect':
                res = _run_nmcli(['device', 'disconnect', iface], timeout=10)
                if res.returncode != 0:
                    msg = (res.stderr or res.stdout or 'Failed to disconnect').strip()
                    self._send_json(400, {'ok': False, 'error': msg.splitlines()[-1]})
                    return
                self._send_json(200, {'ok': True, **_wifi_status(rescan=False)})
                return

            ssid = data.get('ssid')
            if not isinstance(ssid, str) or not ssid or len(ssid) > 64 or any(c in ssid for c in ('\n', '\r', '\0')):
                self._send_json(400, {'ok': False, 'error': 'Invalid network name (SSID)'})
                return

            saved_map = _get_saved_wifi_connections()
            saved_profiles = saved_map.get(ssid, [])

            if action == 'forget':
                if not saved_profiles:
                    self._send_json(400, {'ok': False, 'error': 'Network is not saved'})
                    return
                for prof in saved_profiles:
                    res = _run_nmcli(['connection', 'delete', 'uuid', prof['uuid']], timeout=10)
                    if res.returncode != 0:
                        msg = (res.stderr or res.stdout or 'Failed to forget network').strip()
                        self._send_json(400, {'ok': False, 'error': msg.splitlines()[-1]})
                        return
                self._send_json(200, {'ok': True, **_wifi_status(rescan=False)})
                return

            if action == 'connect':
                password = data.get('password')
                if password is not None and not isinstance(password, str):
                    self._send_json(400, {'ok': False, 'error': 'Invalid password'})
                    return
                hidden = bool(data.get('hidden'))
                use_saved = bool(data.get('use_saved')) or (password is None and bool(saved_profiles))

                if use_saved:
                    if not saved_profiles:
                        self._send_json(400, {'ok': False, 'error': 'No saved credentials for this network'})
                        return
                    res = _run_nmcli(['connection', 'up', 'uuid', saved_profiles[0]['uuid'], 'ifname', iface], timeout=25)
                else:
                    prior_uuids = {p['uuid'] for p in saved_profiles}
                    used_modify = False
                    res = None
                    if saved_profiles and password:
                        mod = _run_nmcli(
                            ['connection', 'modify', 'uuid', saved_profiles[0]['uuid'],
                             'wifi-sec.key-mgmt', 'wpa-psk', 'wifi-sec.psk', password],
                            timeout=10,
                        )
                        if mod.returncode == 0:
                            used_modify = True
                            res = _run_nmcli(['connection', 'up', 'uuid', saved_profiles[0]['uuid'], 'ifname', iface], timeout=25)
                    if not used_modify:
                        cmd = ['device', 'wifi', 'connect', ssid, 'ifname', iface]
                        if password:
                            cmd.extend(['password', password])
                        if hidden:
                            cmd.extend(['hidden', 'yes'])
                        res = _run_nmcli(cmd, timeout=25)
                        if res.returncode != 0 and not saved_profiles:
                            for prof in _get_saved_wifi_connections().get(ssid, []):
                                if prof['uuid'] not in prior_uuids:
                                    _run_nmcli(['connection', 'delete', 'uuid', prof['uuid']], timeout=5)

                if res.returncode != 0:
                    msg = (res.stderr or res.stdout or 'Connection failed').strip()
                    last_line = msg.splitlines()[-1] if msg else 'Connection failed'
                    self._send_json(400, {'ok': False, 'error': last_line})
                    return

                self._send_json(200, {'ok': True, **_wifi_status(rescan=False)})
                return

            self._send_json(400, {'ok': False, 'error': 'Unknown action'})
        except Exception as e:
            self._send_json(500, {'ok': False, 'error': str(e)})

    def handle_mic(self):
        client_ip = self.client_address[0]
        if client_ip not in ('127.0.0.1', '::1', 'localhost'):
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden: microphone control is only accessible locally')
            return

        if self.command == 'GET':
            self._send_json(200, _get_mic_status())
            return

        try:
            import re
            n = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(n).decode('utf-8')) if n else {}
            env = _pipewire_env()

            if 'gain' in data:
                raw_gain = data['gain']
                if isinstance(raw_gain, bool):
                    raise ValueError('gain must be a number 50..200')
                gain_pct = round(float(raw_gain))
                if gain_pct < 50 or gain_pct > 200:
                    raise ValueError('gain must be between 50 and 200')
                subprocess.run(
                    ["wpctl", "set-mute", "@DEFAULT_AUDIO_SOURCE@", "0"],
                    check=False, timeout=2, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                subprocess.run(
                    ["wpctl", "set-volume", "@DEFAULT_AUDIO_SOURCE@", f"{gain_pct / 100.0:.2f}"],
                    check=True, timeout=3, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                try:
                    with open(MIC_GAIN_STATE_PATH, "w") as mf:
                        mf.write(f"{gain_pct / 100.0:.2f}\n")
                except OSError:
                    pass

            if 'channel' in data:
                channel = str(data['channel']).strip().lower()
                if channel not in ('asr', 'conference'):
                    raise ValueError('channel must be asr or conference')
                if not os.path.isfile(RESPEAKER_LOOPBACK_CONF):
                    raise ValueError('reSpeaker PipeWire config not found')
                pos = 'FL' if channel == 'conference' else 'FR'
                desc = (
                    'reSpeaker (conference channel)'
                    if channel == 'conference'
                    else 'reSpeaker (speech recognition channel)'
                )
                with open(RESPEAKER_LOOPBACK_CONF, 'r', encoding='utf-8') as f:
                    text = f.read()
                new_text = re.sub(
                    r'(audio\.position\s*=\s*\[\s*)(FL|FR)(\s*\])',
                    rf'\g<1>{pos}\g<3>',
                    text,
                    count=1,
                )
                new_text = re.sub(
                    r'(node\.description\s*=\s*")[^"]*(")',
                    rf'\g<1>{desc}\g<2>',
                    new_text,
                    count=1,
                )
                directory = os.path.dirname(RESPEAKER_LOOPBACK_CONF) or '.'
                fd, tmp = tempfile.mkstemp(dir=directory, prefix='.respeaker-')
                try:
                    with os.fdopen(fd, 'w', encoding='utf-8') as tf:
                        tf.write(new_text)
                    os.chmod(tmp, 0o644)
                    os.replace(tmp, RESPEAKER_LOOPBACK_CONF)
                except BaseException:
                    try:
                        os.unlink(tmp)
                    except OSError:
                        pass
                    raise

                res = subprocess.run(
                    ['systemctl', '--user', 'restart', 'pipewire', 'pipewire-pulse', 'wireplumber'],
                    capture_output=True, text=True, timeout=10, env=env,
                )
                if res.returncode != 0:
                    raise RuntimeError((res.stderr or res.stdout or 'Failed to restart PipeWire').strip())
                _reapply_audio_defaults(env)

            self._send_json(200, {'ok': True, **_get_mic_status()})
        except ValueError as e:
            self._send_json(400, {'ok': False, 'error': str(e)})
        except Exception as e:
            self._send_json(500, {'ok': False, 'error': str(e)})

    def do_POST(self):
        if self.path.startswith('/proxy'):
            self.handle_proxy()
            return
        if self.path.startswith('/api/stt'):
            self.handle_stt()
            return
        if self.path.startswith('/api/warmup'):
            self.handle_warmup()
            return
        if self.path.startswith('/api/volume'):
            self.handle_volume()
            return
        if self.path.startswith('/api/backlight'):
            self.handle_backlight()
            return
        if self.path.startswith('/api/poweroff'):
            self.handle_poweroff()
            return
        if self.path.startswith('/api/system'):
            self.handle_system()
            return
        if self.path.startswith('/api/wifi'):
            self.handle_wifi()
            return
        if self.path.startswith('/api/mic'):
            self.handle_mic()
            return
        
        self.send_response(404)
        self.end_headers()

    def do_GET(self):
        if self.path.startswith('/proxy'):
            self.handle_proxy()
            return

        if self.path.startswith('/api/tts'):
            self.handle_tts()
            return

        if self.path.startswith('/api/warmup'):
            self.handle_warmup()
            return
            
        if self.path.startswith('/api/volume'):
            self.handle_volume()
            return

        if self.path.startswith('/api/battery'):
            self.handle_battery()
            return

        if self.path.startswith('/api/backlight'):
            self.handle_backlight()
            return

        if self.path.startswith('/api/system'):
            self.handle_system()
            return

        if self.path.startswith('/api/wifi'):
            self.handle_wifi()
            return

        if self.path.startswith('/api/mic'):
            self.handle_mic()
            return

        # Clean path to serve static files (strip any ?query cache-buster)
        url_path = self.path.split('?', 1)[0]
        if url_path == '/':
            url_path = '/index.html'

        dist_dir = os.path.realpath(os.path.join(BASE_DIR, '..', 'frontend', 'dist'))
        if not os.path.exists(dist_dir):
            dist_dir = os.path.realpath(os.path.join(BASE_DIR, 'dist'))
        if not os.path.exists(dist_dir):
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'dist/ directory not found')
            return

        filename = url_path.lstrip('/')
        filepath = os.path.realpath(os.path.join(dist_dir, filename))
        
        # Check if the file is within dist directory
        if not filepath.startswith(dist_dir + os.sep) and filepath != dist_dir:
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b'Forbidden')
            return

        if not os.path.exists(filepath) or os.path.isdir(filepath):
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'File not found')
            return

        # Determine MIME type
        ext = os.path.splitext(filepath)[1].lower()
        mime_types = {
            '.html': 'text/html',
            '.css': 'text/css',
            '.js': 'application/javascript',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.gif': 'image/gif',
            '.svg': 'image/svg+xml',
            '.ico': 'image/x-icon',
        }
        content_type = mime_types.get(ext, 'application/octet-stream')

        # Read and serve file
        try:
            with open(filepath, 'rb') as f:
                self.send_response(200)
                self.send_header('Content-Type', content_type)
                self.end_headers()
                self.wfile.write(f.read())
        except Exception as e:
            self.send_response(500)
            self.end_headers()
            self.wfile.write(str(e).encode('utf-8'))

if __name__ == '__main__':
    # Allow port reuse
    socketserver.TCPServer.allow_reuse_address = True
    local_ip = "localhost"
    try:
        # Create a dummy socket to find local network IP
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        pass

    use_ssl = os.path.exists('cert.pem') and os.path.exists('key.pem')

    with socketserver.ThreadingTCPServer(("", PORT), ProxyHTTPRequestHandler) as httpd:
        if use_ssl:
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(certfile='cert.pem', keyfile='key.pem')
            httpd.socket = context.wrap_socket(httpd.socket, server_side=True)

        protocol = "https" if use_ssl else "http"
        print(f"===========================================================")
        print(f"LiteRT-LM Audio Testbed client running at:")
        print(f"👉 {protocol}://localhost:{PORT}")
        if local_ip != "localhost":
            print(f"👉 {protocol}://{local_ip}:{PORT} (Local Network)")
        print(f"===========================================================")
        if _backlight.available:
            _backlight.set_brightness(100)
        start_warmup()
        start_model_downloads()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server.")
