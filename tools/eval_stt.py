#!/usr/bin/env python3
"""Measure speech recognition on real human speech, without needing to speak
the language.

Takes clips of native speakers reading sentences from Google's FLEURS dataset
(CC-BY-4.0), each with a reference transcript, runs them through Moonshine
with exactly the model and options server.py uses, and reports per language:

  - error rate: word error rate (characters for Chinese, Japanese, Korean)
  - ending dropped: share of clips whose transcript is missing the last
    word(s) of the sentence, and how many words go missing on average
  - speed: seconds of compute per second of audio

With --compare it also runs the old Base model on the same clips, which shows
whether pinning a language back to ModelArch.BASE in STT_ARCH would help.
--arch also runs other models (e.g. --arch TINY_STREAMING), and
--voices times each TTS voice for the language and saves a sample to listen to.
Languages in STT_LOCAL_MODELS (Italian) use the local model folder.

Results and how to read them: docs/stt-measurements.md.

Run on the Pi from the project folder, while online (the first run downloads
about 100-400 MB of audio per language into ~/.cache/huggingface, and Base
models if comparing). Stop the kiosk service first if memory is tight; this
loads one model at a time.

    venv/bin/python tools/eval_stt.py ar                 # Arabic, 30 clips
    venv/bin/python tools/eval_stt.py ar ja --compare    # also try the Base model
    venv/bin/python tools/eval_stt.py --n 60             # all languages, 60 clips each
    venv/bin/python tools/eval_stt.py ar --show 10       # print the 10 worst clips
    venv/bin/python tools/eval_stt.py de --arch TINY_STREAMING   # server's model + Tiny
    venv/bin/python tools/eval_stt.py de vi it --voices  # also time every voice

Every clip's result is also written to eval_stt_results.csv.
"""

import argparse
import csv
import difflib
import io
import os
import statistics
import sys
import tarfile
import time
import unicodedata

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root
sys.path.insert(0, os.path.join(ROOT, "backend"))

# Our language code -> FLEURS config.
FLEURS = {
    "en": "en_us",
    "es": "es_419",
    "ar": "ar_eg",
    "ja": "ja_jp",
    "zh": "cmn_hans_cn",
    "ko": "ko_kr",
    "it": "it_it",
    "de": "de_de",
    "vi": "vi_vn",
}
# Sentence each voice reads for --voices.
VOICE_SAMPLES = {
    "en": "Hello! How much is a ticket to the central station?",
    "es": "¡Hola! ¿Cuánto cuesta un billete a la estación central?",
    "it": "Buongiorno! Quanto costa un biglietto per la stazione centrale?",
    "de": "Guten Tag! Wie viel kostet eine Fahrkarte zum Hauptbahnhof?",
    "vi": "Xin chào! Vé đi đến ga trung tâm giá bao nhiêu?",
    "ar": "مرحبا! كم سعر التذكرة إلى المحطة المركزية؟",
    "ja": "こんにちは。中央駅までの切符はいくらですか？",
    "zh": "你好！去中央车站的票多少钱？",
    "ko": "안녕하세요! 중앙역까지 표가 얼마예요?",
}
# Scored by characters instead of words (no reliable word boundaries).
CHAR_LANGS = {"zh", "ja", "ko"}


# ---------------------------------------------------------------- dataset

def load_clips(lang, split, n, unique=False):
    """Return up to n (file_name, transcript, audio float32 @16 kHz) from FLEURS.

    FLEURS has several speakers read each sentence, in adjacent rows. With
    unique=True only the first recording of each sentence is kept."""
    from huggingface_hub import hf_hub_download

    cfg = FLEURS[lang]
    try:
        tsv = hf_hub_download("google/fleurs", f"data/{cfg}/{split}.tsv", repo_type="dataset")
        print(f"  downloading/locating FLEURS {cfg} {split} audio (first run can take a while)...", flush=True)
        tgz = hf_hub_download("google/fleurs", f"data/{cfg}/audio/{split}.tar.gz", repo_type="dataset")
    except Exception as e:
        raise RuntimeError(
            f"could not download FLEURS {cfg}: {e}\n"
            "  Needs internet. If the error mentions 401/403, run: venv/bin/huggingface-cli login"
        ) from None

    rows, seen = [], set()
    with open(tsv, encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 4:
                continue
            # id, file name, raw transcription, normalized transcription, ...
            if unique:
                if parts[0] in seen:
                    continue
                seen.add(parts[0])
            rows.append((parts[1], parts[2]))
            if len(rows) >= n:
                break
    wanted = {name: text for name, text in rows}

    import soundfile as sf
    audio = {}
    with tarfile.open(tgz, "r:gz") as tar:
        for member in tar:
            name = os.path.basename(member.name)
            if name in wanted and member.isfile():
                data, rate = sf.read(io.BytesIO(tar.extractfile(member).read()), dtype="float32")
                if data.ndim > 1:
                    data = data.mean(axis=1)
                if rate != 16000:
                    t = np.arange(int(len(data) * 16000 / rate)) / 16000
                    data = np.interp(t, np.arange(len(data)) / rate, data).astype(np.float32)
                audio[name] = data
                if len(audio) == len(wanted):
                    break
    return [(name, wanted[name], audio[name]) for name, _ in rows if name in audio]


# ---------------------------------------------------------------- scoring

def normalize(text):
    text = unicodedata.normalize("NFKC", text).lower()
    out = []
    for ch in text:
        cat = unicodedata.category(ch)
        if cat.startswith("P") or cat.startswith("S"):
            out.append(" ")           # punctuation and symbols -> space
        elif cat == "Mn" or ch == "ـ":
            continue                  # combining marks (Arabic diacritics), tatweel
        else:
            out.append(ch)
    return " ".join("".join(out).split())


def tokens(text, lang):
    t = normalize(text)
    return list(t.replace(" ", "")) if lang in CHAR_LANGS else t.split()


def score(ref, hyp, lang):
    """Edit-distance error rate, plus how many reference tokens are missing at the end."""
    r, h = tokens(ref, lang), tokens(hyp, lang)
    # Levenshtein distance on tokens.
    prev = list(range(len(h) + 1))
    for i, rt in enumerate(r, 1):
        cur = [i] + [0] * len(h)
        for j, ht in enumerate(h, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (rt != ht))
        prev = cur
    errors = prev[-1]
    rate = errors / max(len(r), 1)

    # Trailing deletion: reference tokens after the last one the transcript matched.
    sm = difflib.SequenceMatcher(None, r, h, autojunk=False)
    blocks = [b for b in sm.get_matching_blocks() if b.size]
    if not r:
        tail = 0
    elif not blocks:
        tail = len(r)
    else:
        last = blocks[-1]
        ref_left = len(r) - (last.a + last.size)
        hyp_left = len(h) - (last.b + last.size)
        # Missing ending = reference continues but the transcript has (almost) nothing after.
        tail = ref_left if ref_left > 0 and hyp_left <= ref_left // 3 else 0
    return rate, tail, len(r)


# ---------------------------------------------------------------- running

def run(lang, arch_name, clips, options, local_dir=None):
    from moonshine_voice import ModelArch, Transcriber, get_model_for_language

    arch = ModelArch[arch_name]
    if local_dir:
        path, model_arch = local_dir, arch
    else:
        path, model_arch = get_model_for_language(lang, arch)
    rec = Transcriber(model_path=path, model_arch=model_arch, options=options or None)
    results = []
    try:
        for name, ref, audio in clips:
            t0 = time.time()
            transcript = rec.transcribe_without_streaming(audio, 16000)
            secs = time.time() - t0
            hyp = " ".join(line.text for line in transcript.lines)
            rate, tail, nref = score(ref, hyp, lang)
            results.append(dict(lang=lang, arch=arch_name, clip=name, ref=ref, hyp=hyp,
                                error_rate=rate, tail_missing=tail, ref_tokens=nref,
                                audio_s=len(audio) / 16000, compute_s=secs))
    finally:
        rec.close()
    return results


def summarize(results, char):
    unit = "chars" if char else "words"
    rates = [r["error_rate"] for r in results]
    dropped = [r for r in results if r["tail_missing"] > 0]
    rtf = sum(r["compute_s"] for r in results) / max(sum(r["audio_s"] for r in results), 1e-9)
    avg_tail = statistics.mean(r["tail_missing"] for r in dropped) if dropped else 0
    return (f"{statistics.mean(rates):6.1%} {('CER' if char else 'WER')}   "
            f"ending dropped in {len(dropped):2d}/{len(results)} clips"
            f"{f' (avg {avg_tail:.1f} {unit})' if dropped else ''}   "
            f"{rtf:.2f}s compute per s of audio")


def time_voices(lang, server, out_dir="voice_samples"):
    """Synthesize the sample sentence with every voice for lang; print timings."""
    import wave
    from moonshine_voice import TextToSpeech
    from moonshine_voice.download import list_tts_voices

    tag = server.TTS_LANG_MAP.get(lang)
    text = VOICE_SAMPLES.get(lang)
    if not tag or not text:
        print(f"  voices: skip, no TTS language or sample sentence for {lang}")
        return []
    current = server.TTS_VOICE_MAP.get(lang, "(default)")
    avail = list_tts_voices(tag)
    os.makedirs(out_dir, exist_ok=True)
    lines = []
    for voice in avail["present"] + avail["downloadable"]:
        try:
            tts = TextToSpeech().language(tag).voice(voice).load()
            tts.synthesize("OK")  # first call does one-off setup
            t0 = time.time()
            audio, rate = tts.synthesize(text)
            secs = time.time() - t0
            tts.close()
        except Exception as e:
            print(f"  voice {voice}: FAIL {e}")
            continue
        pcm = (np.clip(np.asarray(audio, dtype=np.float32), -1, 1) * 32767).astype("<i2")
        dur = len(pcm) / rate
        path = os.path.join(out_dir, f"{lang}_{voice}.wav")
        with wave.open(path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(int(rate))
            w.writeframes(pcm.tobytes())
        mark = " (server)" if voice == current else ""
        line = f"{lang:3} {voice + mark:44} {secs:5.2f}s for {dur:4.1f}s of speech ({secs / dur:.2f}s per s)"
        print(f"  {line}")
        lines.append(line)
    return lines


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("langs", nargs="*", default=["ar", "ja", "ko", "es", "zh", "en", "it", "de", "vi"],
                    help="language codes (default: all with speech recognition)")
    ap.add_argument("--n", type=int, default=30, help="clips per language (default 30)")
    ap.add_argument("--split", default="test", choices=["test", "dev", "train"])
    ap.add_argument("--compare", action="store_true", help="also run the Base model on the same clips")
    ap.add_argument("--arch", nargs="+", default=[], metavar="ARCH",
                    help="also run these models, e.g. TINY_STREAMING SMALL_STREAMING")
    ap.add_argument("--voices", action="store_true",
                    help="time every TTS voice for each language and save samples to voice_samples/")
    ap.add_argument("--show", type=int, default=3, help="worst clips to print per run (default 3)")
    ap.add_argument("--csv", default="eval_stt_results.csv")
    args = ap.parse_args()

    import server  # for STT_ARCH / STT_OPTIONS / STT_VAD_THRESHOLD; does not start the server

    bad = [l for l in args.langs if l not in FLEURS]
    if bad:
        sys.exit(f"unknown language(s): {', '.join(bad)}")

    all_results = []
    summary = []
    voice_summary = []
    for lang in args.langs:
        print(f"\n== {lang} ==", flush=True)
        if args.voices:
            voice_summary += time_voices(lang, server)
        if lang not in server.STT_ARCH:
            print("  skip: no speech recognition model for this language in server.py")
            continue
        local_dir = getattr(server, "STT_LOCAL_MODELS", {}).get(lang)
        if local_dir and lang not in server.SUPPORTED_STT_LANGS:
            print(f"  skip: local model missing or incomplete: {local_dir}")
            continue
        try:
            clips = load_clips(lang, args.split, args.n)
        except Exception as e:
            print(f"  FAIL loading clips: {e}")
            continue
        print(f"  {len(clips)} clips, {sum(len(a) for _, _, a in clips) / 16000:.0f}s of audio")

        options = dict(server.STT_OPTIONS.get(lang, {}))
        if server.STT_VAD_THRESHOLD:
            options["vad_threshold"] = server.STT_VAD_THRESHOLD
        archs = [server.STT_ARCH[lang]]
        if args.compare and "BASE" not in archs:
            archs.append("BASE")
        for a in args.arch:
            if a not in archs:
                archs.append(a)

        for arch in archs:
            label = f"{arch}{' (server)' if arch == server.STT_ARCH[lang] else ''}"
            print(f"  running {label}...", flush=True)
            try:
                # The local folder only holds the server's model; other sizes
                # come from Moonshine (Italian has none).
                res = run(lang, arch, clips, options,
                          local_dir if arch == server.STT_ARCH[lang] else None)
            except Exception as e:
                print(f"  FAIL {arch}: {e}")
                continue
            all_results += res
            line = summarize(res, lang in CHAR_LANGS)
            summary.append(f"{lang:3} {label:28} {line}")
            print(f"  {line}")
            worst = sorted(res, key=lambda r: (r["tail_missing"], r["error_rate"]), reverse=True)
            for r in worst[: args.show]:
                if r["error_rate"] == 0:
                    break
                tail = f", last {r['tail_missing']} missing" if r["tail_missing"] else ""
                print(f"    {r['clip']}  ({r['error_rate']:.0%}{tail})")
                print(f"      ref: {r['ref']}")
                print(f"      got: {r['hyp']}")

    if all_results:
        with open(args.csv, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=list(all_results[0]))
            w.writeheader()
            w.writerows(all_results)
        print("\n== summary ==")
        for line in summary:
            print(line)
        print(f"\nPer-clip results: {args.csv}")
        print("FLEURS is read speech recorded on varied mics; expect higher error rates than the")
        print("synthetic check. Compare models and languages against each other, not against 0%.")
    if voice_summary:
        print("\n== voices (lower s per s = faster; samples in voice_samples/) ==")
        for line in voice_summary:
            print(line)


if __name__ == "__main__":
    main()
