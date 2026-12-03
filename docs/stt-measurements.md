# Speech recognition and voice measurements

How each language's speech recognition model and voice in `backend/server.py`
were chosen, and how to measure them again. All results here are from a
Raspberry Pi 5 (8 GB) on moonshine-voice 0.1.6.

## Running the test

`tools/eval_stt.py` takes clips of native speakers reading sentences from
Google's [FLEURS](https://huggingface.co/datasets/google/fleurs) dataset
(CC-BY-4.0), each with a reference transcript, and transcribes them with
exactly the model and options `server.py` uses (`STT_ARCH`, `STT_OPTIONS`,
`STT_LOCAL_MODELS`). So you can measure a language without speaking it.

Run it on the Pi from the project folder, with the project venv, while online.
Stop the kiosk first so Gemma isn't competing for the CPU, which would make the
speed numbers worse than they are in use:

```
cd ~/gemma-translator
sudo systemctl stop gemma-translator
venv/bin/python tools/eval_stt.py de vi it --arch TINY_STREAMING --voices
sudo systemctl start gemma-translator
```

The first run downloads about 100–400 MB of FLEURS audio per language into
`~/.cache/huggingface`, plus any Moonshine models and voices that aren't on the
Pi yet. Later runs reuse them.

### Options

| Option | What it does |
|---|---|
| `de vi it` | Languages to test (default: every language with speech recognition) |
| `--n 60` | Clips per language (default 30) |
| `--compare` | Also run the Base model on the same clips |
| `--arch TINY_STREAMING SMALL_STREAMING` | Also run these models. A language only offers some sizes; others fail with a message |
| `--voices` | Time every voice for each language and save a sample of each to `voice_samples/` |
| `--show 10` | Print the 10 worst clips per model (default 3), with the reference and the transcript |
| `--split dev` | Use the FLEURS dev clips instead of test |
| `--csv FILE` | Where to write per-clip results (default `eval_stt_results.csv`, overwritten each run) |

The model `server.py` uses is always run and marked `(server)`. A language in
`STT_LOCAL_MODELS` (Italian) runs from its local folder; other sizes for it are
fetched from Moonshine, so they only work if Moonshine publishes that language.

Examples:

```
venv/bin/python tools/eval_stt.py ar                       # Arabic, 30 clips
venv/bin/python tools/eval_stt.py ar ja --compare          # also try Base
venv/bin/python tools/eval_stt.py de --arch TINY_STREAMING # German Small vs Tiny
venv/bin/python tools/eval_stt.py it --show 10             # Italian, 10 worst clips
STT_VAD_THRESHOLD=0.6 venv/bin/python tools/eval_stt.py en # try a VAD setting
```

### Reading the output

Each model gets one summary line:

```
de  SMALL_STREAMING (server)       8.7% WER   ending dropped in  0/30 clips   0.19s compute per s of audio
```

- **Error rate:** word error rate, or character error rate (CER) for Chinese,
  Japanese and Korean, which have no reliable word boundaries. Lower is
  better. FLEURS is read speech on varied microphones and writes numbers as
  digits, so compare models and languages against each other rather than
  against 0%.
- **Ending dropped:** clips whose transcript stops before the sentence does.
  More than one or two usually means `max_tokens_per_second` is too low for
  the language (see `STT_OPTIONS`).
- **Speed:** seconds of compute per second of audio. Transcription starts when
  the talk button is released, so a 4-second sentence at 0.2 waits about
  0.8 s for its text.

With `--voices`, each voice gets a line like:

```
de  piper_de_DE-thorsten-medium (server)          0.45s for  3.4s of speech (0.13s per s)
```

Speech is split into short chunks and starts once the first is ready, so the
per-second figure matters more than the total. Listen to the samples in
`voice_samples/` before switching voices; the faster ones are usually rougher.

To keep a run, add its numbers to the tables below. The CSV is overwritten on
the next run.

## Speech recognition results

30 FLEURS test clips per language.

| Language | Model (server) | Error | Speed | Alternatives tested | Date |
|---|---|---|---|---|---|
| English | Medium Streaming | 12.1% | 0.38 | Base 14.1% / 0.14 | 2026-11-22 |
| Spanish | Small Streaming | 5.8% | 0.20 | Base 2.0% / 0.82 (too slow to talk to) | 2026-11-22 |
| Japanese | Small Streaming | 8.3% CER | 0.17 | Base 14.6% / 0.20 (cut off endings) | 2026-11-22 |
| Chinese | Base | 10.9% CER | 0.21 | Tiny Streaming 13.6% / 0.06 | 2026-11-22 |
| Arabic | Tiny Streaming | 14.3% | 0.08 | Base 21.0% / 0.36 | 2026-11-22 |
| Korean | Tiny | 10.2% CER | 0.19 | only model | 2026-11-22 |
| German | Small Streaming | 8.7% | 0.19 | Tiny Streaming 13.4% / 0.07 | 2026-12-02 |
| Vietnamese | Tiny Streaming | 11.4% | 0.07 | Base 12.8% / 0.25 | 2026-12-02 |
| Italian | Small Streaming, custom fine-tune | 12.0% | 0.27 | none (no official model) | 2026-12-02 |

Notes:

- **Korean** uses `max_tokens_per_second` 26.0: at 13.0, 4 of 30 clips were cut
  off mid-word, and at 26.0 none were and CER fell from 11.2% to 10.2%. It also
  uses `vad_threshold` 0.6, which stopped it inventing a phrase during pauses
  in room noise (CER 10.9% to 10.0% in that test). Other languages showed no
  gain from a higher threshold, and English and Chinese got worse.
- **German** stays on Small: Tiny would save about 0.5 s per sentence but makes
  about 50% more errors.
- **Vietnamese** Tiny Streaming is both faster and more accurate than Base. It
  uses `max_tokens_per_second` 13.0; no endings were dropped.
- **Italian** is the model in `backend/models/small-streaming-it` (not in git).
  It is a little slower than Spanish Small, likely because its larger
  tokenizer (32k tokens) makes the decoder bigger (82 MB vs 61 MB).
- No German, Vietnamese or Italian clip had its ending dropped.

## Voice results

One sample sentence per voice, 2026-12-02. Compute seconds per second of
speech; lower is faster.

| Language | Voice | Speed |
|---|---|---|
| German | `thorsten-medium` (server) | 0.13 |
| | `thorsten_emotional-medium` | 0.13 |
| | `mls-medium` | 0.12 |
| | `karlsson-low`, `kerstin-low`, `pavoque-low`, `ramona-low`, `thorsten-low` | 0.10 |
| | `eva_k-x_low` (Moonshine's default) | 0.08 |
| | `thorsten-high` | 0.70 (too slow) |
| Vietnamese | `vais1000-medium` (server) | 0.14 |
| | `25hours_single-low` (Moonshine's default) | 0.10 |
| | `vivos-x_low` | 0.08 |
| Italian | `paola-medium` (server, Moonshine's default) | 0.13 |
| | `riccardo-x_low` | 0.08 |

A low voice would start speaking less than 0.1 s sooner, so the medium voices
were kept.

## Where the time goes

On 2026-11-22 a sentence took about 6 s for Gemma's translation and about
3.5 s of speech synthesis in total; recognition is under 1 s for every
language (see Speed above). Gemma's translation is the main wait, and it is
the same for every language.
