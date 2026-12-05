/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react"
import LanguageLane from "./components/LanguageLane"
import LanguagePicker from "./components/LanguagePicker"
import TouchControls from "./components/TouchControls"
import ResponseDrawer from "./components/ResponseDrawer"
import Visualizer from "./components/Visualizer"
import { useAudioRecorder } from "./hooks/useAudioRecorder"
import {
  transcribeAudio,
  translateText,
  splitTextIntoSpeechChunks,
  warmLanguages,
} from "./utils/api"
import { playBlip } from "./utils/audio-blip"

// Core orchestrator for the two-person kiosk translator.
// Flow: hold a key → record mic (useAudioRecorder) → POST /api/stt (Moonshine)
// → LLM translation via /proxy (Gemma, strict-JSON prompt) → /api/tts playback.

// Languages offered on each lane's revolver; ttsLang selects the backend voice.
// talkLabel is the on-screen push-to-talk prompt, written in that language so
// each person reads their own lane's button. simpleLabel is the banner shown
// while simple-language mode is on. rtl flips the button's direction.
// listenOnly marks a language with a voice but no speech recognition: that
// lane can hear translations but its talk button is disabled and shows
// listenOnlyLabel. It is set at runtime for any language missing from the
// backend's stt_langs (e.g. Italian when its local model isn't installed).
// battery*Label are the handheld case's battery notices. Keep new languages
// at the end — lane state is stored as an index into this list.
const AVAILABLE_LANGUAGES = [
  {
    code: "ar",
    name: "Arabic",
    nativeName: "العربية",
    voice: "tts",
    ttsLang: "ar",
    talkLabel: "اضغط للتحدث",
    placeholderLabel: "اختر اللغات ثم اضغط للتحدث",
    simpleLabel: "وضع اللغة المبسطة مفعّل",
    batteryLowLabel: "البطارية منخفضة — اشحنها قريبًا",
    batteryCriticalLabel: "البطارية منخفضة جدًا — سيتوقف الجهاز قريبًا",
    batteryShutdownLabel: "البطارية فارغة — جارٍ إيقاف التشغيل",
    idlePoweroffLabel: "سيتم إيقاف التشغيل خلال {s} ث — المس للإبقاء قيد التشغيل",
    translatingLabel: "جارٍ الترجمة...",
    transcribingLabel: "جارٍ الاستماع...",
    checkingLabel: "جارٍ المراجعة...",
    confirmToSendLabel: "— أكّد للإرسال —",
    cancelledLabel: "— تم الإلغاء —",
    rtl: true,
  },
  {
    code: "en",
    name: "English",
    nativeName: "English",
    voice: "tts",
    ttsLang: "en",
    talkLabel: "HOLD TO TALK",
    placeholderLabel: "SELECT LANGUAGES, PUSH TO TALK",
    simpleLabel: "SIMPLE LANGUAGE ON",
    batteryLowLabel: "BATTERY LOW — PLUG IN SOON",
    batteryCriticalLabel: "BATTERY VERY LOW — TURNING OFF SOON",
    batteryShutdownLabel: "BATTERY EMPTY — SHUTTING DOWN",
    idlePoweroffLabel: "TURNING OFF IN {s}s — TOUCH TO KEEP IT ON",
    translatingLabel: "TRANSLATING...",
    transcribingLabel: "TRANSCRIBING...",
    checkingLabel: "CHECKING...",
    confirmToSendLabel: "— confirm to send —",
    cancelledLabel: "— cancelled —",
  },
  {
    code: "es",
    name: "Spanish",
    nativeName: "Español",
    voice: "tts",
    ttsLang: "es",
    talkLabel: "MANTÉN PARA HABLAR",
    placeholderLabel: "ELIGE IDIOMAS, MANTÉN PARA HABLAR",
    simpleLabel: "LENGUAJE SENCILLO ACTIVADO",
    batteryLowLabel: "BATERÍA BAJA — CONÉCTALO PRONTO",
    batteryCriticalLabel: "BATERÍA MUY BAJA — SE APAGARÁ PRONTO",
    batteryShutdownLabel: "BATERÍA AGOTADA — APAGANDO",
    idlePoweroffLabel: "SE APAGARÁ EN {s} s — TOCA PARA MANTENER ENCENDIDO",
    translatingLabel: "TRADUCIENDO...",
    transcribingLabel: "ESCUCHANDO...",
    checkingLabel: "VERIFICANDO...",
    confirmToSendLabel: "— confirmar para enviar —",
    cancelledLabel: "— cancelado —",
  },
  {
    code: "ja",
    name: "Japanese",
    nativeName: "日本語",
    voice: "tts",
    ttsLang: "ja",
    talkLabel: "押して話す",
    placeholderLabel: "言語を選び、押して話してください",
    simpleLabel: "やさしい言葉モード オン",
    batteryLowLabel: "電池残量が少なくなっています — 充電してください",
    batteryCriticalLabel: "電池残量がわずかです — まもなく電源が切れます",
    batteryShutdownLabel: "電池切れ — 電源を切っています",
    idlePoweroffLabel: "{s}秒後に電源が切れます — タッチして維持",
    translatingLabel: "翻訳中...",
    transcribingLabel: "聞き取り中...",
    checkingLabel: "確認中...",
    confirmToSendLabel: "— 送信を確認 —",
    cancelledLabel: "— キャンセル —",
  },
  {
    code: "zh",
    name: "Chinese",
    nativeName: "中文",
    voice: "tts",
    ttsLang: "zh",
    talkLabel: "按住说话",
    placeholderLabel: "选择语言，按住说话",
    simpleLabel: "简明语言模式已开启",
    batteryLowLabel: "电量低 — 请尽快充电",
    batteryCriticalLabel: "电量极低 — 即将关机",
    batteryShutdownLabel: "电量耗尽 — 正在关机",
    idlePoweroffLabel: "{s}秒后关机 — 触摸保持开机",
    translatingLabel: "正在翻译...",
    transcribingLabel: "正在识别...",
    checkingLabel: "正在核对...",
    confirmToSendLabel: "— 确认发送 —",
    cancelledLabel: "— 已取消 —",
  },
  {
    code: "ko",
    name: "Korean",
    nativeName: "한국어",
    voice: "tts",
    ttsLang: "ko",
    talkLabel: "눌러서 말하기",
    placeholderLabel: "언어를 선택하고 눌러서 말하세요",
    simpleLabel: "쉬운 말 모드 켜짐",
    batteryLowLabel: "배터리 부족 — 곧 충전하세요",
    batteryCriticalLabel: "배터리 매우 부족 — 곧 꺼집니다",
    batteryShutdownLabel: "배터리 방전 — 전원을 끄는 중",
    idlePoweroffLabel: "{s}초 후 꺼집니다 — 계속 켜려면 터치하세요",
    translatingLabel: "번역 중...",
    transcribingLabel: "인식 중...",
    checkingLabel: "확인 중...",
    confirmToSendLabel: "— 보내려면 확인 —",
    cancelledLabel: "— 취소됨 —",
  },
  {
    code: "it",
    name: "Italian",
    nativeName: "Italiano",
    voice: "tts",
    ttsLang: "it",
    talkLabel: "TIENI PREMUTO PER PARLARE",
    placeholderLabel: "SCEGLI LE LINGUE, TIENI PREMUTO PER PARLARE",
    listenOnlyLabel: "SOLO ASCOLTO",
    simpleLabel: "LINGUAGGIO SEMPLICE ATTIVO",
    batteryLowLabel: "BATTERIA SCARICA — COLLEGA PRESTO IL CARICATORE",
    batteryCriticalLabel: "BATTERIA QUASI ESAURITA — SI SPEGNERÀ A BREVE",
    batteryShutdownLabel: "BATTERIA ESAURITA — SPEGNIMENTO IN CORSO",
    idlePoweroffLabel: "SPEGNIMENTO TRA {s}s — TOCCA PER RESTARE ACCESO",
    translatingLabel: "TRADUZIONE...",
    transcribingLabel: "TRASCRIZIONE...",
    checkingLabel: "CONTROLLO...",
    confirmToSendLabel: "— conferma per inviare —",
    cancelledLabel: "— annullato —",
  },
  {
    code: "de",
    name: "German",
    nativeName: "Deutsch",
    voice: "tts",
    ttsLang: "de",
    talkLabel: "ZUM SPRECHEN HALTEN",
    placeholderLabel: "SPRACHEN WÄHLEN, ZUM SPRECHEN HALTEN",
    simpleLabel: "EINFACHE SPRACHE AN",
    batteryLowLabel: "AKKU SCHWACH — BALD AUFLADEN",
    batteryCriticalLabel: "AKKU FAST LEER — SCHALTET SICH BALD AB",
    batteryShutdownLabel: "AKKU LEER — WIRD AUSGESCHALTET",
    idlePoweroffLabel: "AUSSCHALTEN IN {s}s — TIPPEN ZUM ANLASSEN",
    translatingLabel: "WIRD ÜBERSETZT...",
    transcribingLabel: "ERKENNE SPRACHE...",
    checkingLabel: "WIRD GEPRÜFT...",
    confirmToSendLabel: "— zum Senden bestätigen —",
    cancelledLabel: "— abgebrochen —",
  },
  {
    code: "vi",
    name: "Vietnamese",
    nativeName: "Tiếng Việt",
    voice: "tts",
    ttsLang: "vi",
    talkLabel: "GIỮ ĐỂ NÓI",
    placeholderLabel: "CHỌN NGÔN NGỮ, GIỮ ĐỂ NÓI",
    simpleLabel: "CHẾ ĐỘ NGÔN NGỮ ĐƠN GIẢN BẬT",
    batteryLowLabel: "PIN YẾU — HÃY SẠC SỚM",
    batteryCriticalLabel: "PIN RẤT YẾU — SẮP TẮT MÁY",
    batteryShutdownLabel: "HẾT PIN — ĐANG TẮT MÁY",
    idlePoweroffLabel: "TẮT MÁY SAU {s}s — CHẠM ĐỂ GIỮ BẬT",
    translatingLabel: "ĐANG DỊCH...",
    transcribingLabel: "ĐANG NGHE...",
    checkingLabel: "ĐANG KIỂM TRA...",
    confirmToSendLabel: "— xác nhận để gửi —",
    cancelledLabel: "— đã hủy —",
  },
]

// How long the 15 % battery notice stays up (it can also be tapped away).
const BATTERY_LOW_NOTICE_MS = 20000

// Translation system prompts. "fast" asks for plain text (saves ~7-8 decode
// tokens and ~80 prefill tokens per call); "slow" keeps the original JSON
// wrapper. Selectable in Developer Settings -> Translation Prompt.
const FAST_NORMAL_PROMPT = (src, dst) =>
  `Translate from ${src.name.split(" ")[0]} to ${dst.name.split(" ")[0]}. Output only the ${dst.name.split(" ")[0]} translation.`

const FAST_SIMPLE_PROMPT = (src, dst) =>
  `Translate from ${src.name.split(" ")[0]} to ${dst.name.split(" ")[0]} using simple 6th-grade words and short sentences. Replace technical words with everyday words while keeping the exact meaning. Output only the ${dst.name.split(" ")[0]} translation.`

const SLOW_NORMAL_PROMPT = (src, dst) =>
  `You are a high-performance translator. Your task is to translate text from ${src.name.split(" ")[0]} into ${dst.name.split(" ")[0]}.\nYou MUST format your response as a valid JSON object matching this structure:\n{\n  "translation": "High-quality, natural translation into ${dst.name.split(" ")[0]}"\n}\nDo NOT return anything else except this JSON object. No Markdown block wraps (no \`\`\`json), no introductory text, no conversational text. Start directly with "{" and end directly with "}".`

const SLOW_SIMPLE_PROMPT = (src, dst) =>
  `You are a high-performance translator. Your task is to translate text from ${src.name.split(" ")[0]} into ${dst.name.split(" ")[0]}.\nSimplify the translation to a 6th-grade reading level: use short sentences, common everyday words, and avoid technical jargon, idioms, or complex grammar, while still preserving the original meaning as accurately as possible.\nYou MUST format your response as a valid JSON object matching this structure:\n{\n  "translation": "High-quality, natural translation into ${dst.name.split(" ")[0]}"\n}\nDo NOT return anything else except this JSON object. No Markdown block wraps (no \`\`\`json), no introductory text, no conversational text. Start directly with "{" and end directly with "}".`

const getSystemPrompt = (src, dst, { simple = false, promptMode = "fast" } = {}) => {
  if (promptMode === "slow") {
    return simple ? SLOW_SIMPLE_PROMPT(src, dst) : SLOW_NORMAL_PROMPT(src, dst)
  }
  return simple ? FAST_SIMPLE_PROMPT(src, dst) : FAST_NORMAL_PROMPT(src, dst)
}

function TranslatorApp({
  config,
  simpleMode = false,
  inputLocked = false,
  sttLangs = null,
  battery = null,
  idleCountdown = null,
  onCancelIdlePoweroff = null,
  onBusyChange = null,
}) {
  // Mark languages the backend can't transcribe as listen-only. Until the
  // backend has answered (sttLangs null), trust the static list. Keyed on a
  // string because each status poll delivers a new array.
  const sttKey = sttLangs ? sttLangs.join(",") : null
  const languages = useMemo(() => {
    const stt = sttKey === null ? null : sttKey.split(",")
    return AVAILABLE_LANGUAGES.map((l) =>
      stt && !stt.includes(l.code) ? { ...l, listenOnly: true } : l,
    )
  }, [sttKey])

  // Read inside the key handlers via a ref so the listener effect's deps
  // don't change when the boot screen goes away.
  const inputLockedRef = useRef(inputLocked)
  inputLockedRef.current = inputLocked

  // UI State
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const [activePerson, setActivePerson] = useState(1)
  // Which lane's language picker is open (1, 2, or null). Unused when
  // config.touchLanguageMode is "cycle".
  const [pickerLane, setPickerLane] = useState(null)
  // Lane whose button produced the result on screen; drives which side of the
  // drawer the transcription and translation bubbles sit on.
  const [sourceLane, setSourceLane] = useState(1)

  // Translation State
  const [transcriptionData, setTranscriptionData] = useState({
    source: "",
    text: "— listening —",
  })
  const [translationData, setTranslationData] = useState({
    target: "",
    text: "— waiting —",
  })
  const [metaText, setMetaText] = useState("")

  // Currently-playing TTS audio element (chunked playback chain)
  const onlineAudioPlayerRef = useRef(null)

  // Language Lanes State (persisted across restarts in localStorage).
  const [lang1Index, setLang1Index] = useState(() => {
    const saved = localStorage.getItem("lang1Code")
    const idx = saved ? AVAILABLE_LANGUAGES.findIndex((l) => l.code === saved) : -1
    return idx >= 0 ? idx : 0
  })
  const [lang2Index, setLang2Index] = useState(() => {
    const saved1 = localStorage.getItem("lang1Code")
    const idx1 = saved1 ? AVAILABLE_LANGUAGES.findIndex((l) => l.code === saved1) : 0
    const saved2 = localStorage.getItem("lang2Code")
    const idx2 = saved2 ? AVAILABLE_LANGUAGES.findIndex((l) => l.code === saved2) : -1
    if (idx2 >= 0 && idx2 !== (idx1 >= 0 ? idx1 : 0)) return idx2
    return (idx1 >= 0 ? idx1 : 0) === 1 ? 0 : 1
  })
  const [activeLaneRecording, setActiveLaneRecording] = useState(null) // 1 or 2

  useEffect(() => {
    localStorage.setItem("lang1Code", AVAILABLE_LANGUAGES[lang1Index].code)
    localStorage.setItem("lang2Code", AVAILABLE_LANGUAGES[lang2Index].code)
  }, [lang1Index, lang2Index])

  // Round-trip confirmation (simple mode). The simplified translation is held
  // back until the speaker confirms the back-translation reads correctly, so
  // nothing is spoken to the listener that the speaker has not vetted.
  const [pendingTranslation, setPendingTranslation] = useState(null)
  const [awaitingApproval, setAwaitingApproval] = useState(false)
  const [isApproved, setIsApproved] = useState(false)

  // Cancel: the speaker can stop a translation if the transcript shows the
  // speech was misheard. The button shows from when the transcript appears
  // until the translation has finished being spoken. Each recording is a
  // "job"; a job that was cancelled or replaced by a newer recording must not
  // touch the screen or start speaking when its pending requests come back.
  const [canCancel, setCanCancel] = useState(false)
  const jobRef = useRef(null)
  const [processingStage, setProcessingStage] = useState(null)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [replayableTranslation, setReplayableTranslation] = useState(null)
  const [recordingSeconds, setRecordingSeconds] = useState(0)

  const { isRecording, startRecording, stopRecording, analyser, micError } =
    useAudioRecorder()

  const blip = useCallback(
    (kind) => {
      if (config.enableBlips !== false) playBlip(kind)
    },
    [config.enableBlips],
  )

  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0)
      return
    }
    setRecordingSeconds(0)
    const t = setInterval(() => setRecordingSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [isRecording])

  useEffect(() => {
    onBusyChange?.(isRecording || processingStage !== null || isSpeaking)
  }, [isRecording, processingStage, isSpeaking, onBusyChange])

  // Pre-load models for the current lane pair. Debounced so rotating through
  // the language revolver only loads where the user stops.
  useEffect(() => {
    const t = setTimeout(() => {
      warmLanguages([
        AVAILABLE_LANGUAGES[lang1Index].code,
        AVAILABLE_LANGUAGES[lang2Index].code,
      ])
    }, 700)
    return () => clearTimeout(t)
  }, [lang1Index, lang2Index])

  useEffect(() => {
    if (micError) {
      setIsDrawerOpen(true)
      setTranscriptionData({ source: "Microphone", text: "Access Failed" })
      setTranslationData({
        target: "Error",
        // The hook explains the HTTPS requirement itself when it applies;
        // on the kiosk (localhost) that hint was always wrong.
        text: micError,
      })
    }
  }, [micError])

  // Current TTS playback session and optional simple-mode prefetch session.
  const ttsSessionRef = useRef(null)
  const prefetchedTtsRef = useRef(null)

  const cancelTTSSession = useCallback((session) => {
    if (!session) return
    session.cancelled = true
    session.controller?.abort()
    session.urls.forEach((u) => URL.revokeObjectURL(u))
  }, [])

  const stopSpeaking = useCallback(() => {
    cancelTTSSession(ttsSessionRef.current)
    ttsSessionRef.current = null
    cancelTTSSession(prefetchedTtsRef.current)
    prefetchedTtsRef.current = null
    if (onlineAudioPlayerRef.current) {
      onlineAudioPlayerRef.current.pause()
      onlineAudioPlayerRef.current = null
    }
    setIsSpeaking(false)
  }, [cancelTTSSession])

  useEffect(() => () => stopSpeaking(), [stopSpeaking])

  // Synthesize TTS chunks sequentially in the background so playback can
  // start immediately (used directly by playTTS, and prefetched in simple
  // mode while waiting for the speaker to confirm).
  const prefetchTTS = useCallback((text, targetLang) => {
    if (!text) return null
    const chunks = splitTextIntoSpeechChunks(text)
    if (chunks.length === 0) return null

    const session = {
      cancelled: false,
      failed: false,
      urls: [],
      controller: new AbortController(),
      chunks,
      audio: [],
    }

    const fetchChunk = async (chunk) => {
      if (session.cancelled) return null
      const ttsUrl = `/api/tts?text=${encodeURIComponent(chunk)}&lang=${encodeURIComponent(targetLang)}`
      const res = await fetch(ttsUrl, { signal: session.controller.signal })
      if (!res.ok) throw new Error(`TTS ${res.status}`)
      const url = URL.createObjectURL(await res.blob())
      if (session.cancelled) {
        URL.revokeObjectURL(url)
        return null
      }
      session.urls.push(url)
      return url
    }

    let chain = Promise.resolve()
    for (const chunk of chunks) {
      chain = chain.then(() => fetchChunk(chunk))
      // Prevent unhandled rejection warnings if a prefetched session fails
      // before playback is requested; playTTS still observes the rejection.
      chain.catch(() => {
        if (!session.cancelled) session.failed = true
      })
      session.audio.push(chain)
    }

    return session
  }, [])

  // Speak text via /api/tts. Reuses a prefetched session if one is ready or
  // still in flight; otherwise starts a fresh one.
  const playTTS = useCallback(
    (text, targetLang, onEnd = () => {}, existingSession = null) => {
      if (!text) return onEnd()
      stopSpeaking()

      const session =
        existingSession && !existingSession.cancelled && !existingSession.failed
          ? existingSession
          : prefetchTTS(text, targetLang)
      if (!session) return onEnd()

      ttsSessionRef.current = session
      setIsSpeaking(true)

      const fail = (e) => {
        if (session.cancelled) return
        console.error("TTS playback error:", e)
        stopSpeaking()
        onEnd()
        alert("TTS playback failed. Backend server may be offline.")
      }

      // onEnd runs once speech finishes or fails, not when it is stopped or
      // superseded (whoever stopped it handles that).
      const playChunk = (i) => {
        if (session.cancelled) return
        if (i >= session.chunks.length) {
          stopSpeaking()
          onEnd()
          return
        }
        session.audio[i]
          .then((url) => {
            if (!url || session.cancelled) return
            const player = new Audio(url)
            player.volume = 1.0
            onlineAudioPlayerRef.current = player
            player.onended = () => playChunk(i + 1)
            player.onerror = () => fail(new Error("audio element error"))
            return player.play()
          })
          .catch(fail)
      }

      playChunk(0)
    },
    [stopSpeaking, prefetchTTS],
  )

  // Rotate a lane's language, skipping the slot held by the other lane
  // (the two lanes may never show the same language).
  const handleRotateLanguage = useCallback(
    (lane, direction) => {
      if (isRecording) return
      const N = AVAILABLE_LANGUAGES.length

      blip("language")

      if (lane === 1) {
        let ni = (lang1Index + direction + N) % N
        if (ni === lang2Index) ni = (ni + direction + N) % N
        setLang1Index(ni)
      } else {
        let ni = (lang2Index + direction + N) % N
        if (ni === lang1Index) ni = (ni + direction + N) % N
        setLang2Index(ni)
      }
    },
    [lang1Index, lang2Index, isRecording],
  )

  // Set a lane to an explicit language. If the other lane already holds it,
  // the two swap rather than colliding (lanes may never match).
  const handleSelectLanguage = useCallback(
    (lane, index) => {
      if (isRecording) return
      blip("language")
      if (lane === 1) {
        if (index === lang2Index) setLang2Index(lang1Index)
        setLang1Index(index)
      } else {
        if (index === lang1Index) setLang1Index(lang2Index)
        setLang2Index(index)
      }
      setPickerLane(null)
    },
    [lang1Index, lang2Index, isRecording],
  )

  // Tapping a lane's language readout: open the picker, or just advance to the
  // next language if the kiosk is set to "cycle".
  const handleTapLanguage = useCallback(
    (lane) => {
      if (isRecording) return
      if (config.touchLanguageMode === "cycle") {
        handleRotateLanguage(lane, 1)
      } else {
        blip("speaker")
        setPickerLane(lane)
      }
    },
    [config.touchLanguageMode, handleRotateLanguage, isRecording],
  )

  // Recording triggers
  const handleRecordStart = useCallback(
    async (lane) => {
      if (isRecording) return
      // Listen-only lane (no speech recognition for its language): ignore the
      // Z/X keys too, not just the disabled on-screen button. Otherwise the
      // backend would silently transcribe the audio as English.
      const laneLang = languages[lane === 1 ? lang1Index : lang2Index]
      if (laneLang.listenOnly) return
      stopSpeaking()

      setActivePerson((prev) => {
        if (prev !== lane) blip("speaker")
        return lane
      })
      setActiveLaneRecording(lane)
      blip("ping")

      const ok = await startRecording()
      if (!ok) {
        setActiveLaneRecording(null)
      }
    },
    [isRecording, stopSpeaking, startRecording, lang1Index, lang2Index, languages],
  )

  const handleRecordStop = useCallback(async () => {
    if (!isRecording) return

    const recordedLane = activeLaneRecording
    setActiveLaneRecording(null)
    const audioData = await stopRecording()

    if (audioData) {
      processTranslation(recordedLane, audioData.base64Data)
    }
  }, [isRecording, activeLaneRecording, stopRecording])

  // Speaker's language and their listener's, for a given lane.
  const laneLanguages = (lane) => ({
    src:
      lane === 1
        ? AVAILABLE_LANGUAGES[lang1Index]
        : AVAILABLE_LANGUAGES[lang2Index],
    dst:
      lane === 1
        ? AVAILABLE_LANGUAGES[lang2Index]
        : AVAILABLE_LANGUAGES[lang1Index],
  })

  // Translation Pipeline: mic audio -> transcription -> translation -> speech.
  const processTranslation = async (lane, base64Data) => {
    // A new recording replaces whatever was still in flight.
    jobRef.current?.controller.abort()
    cancelTTSSession(prefetchedTtsRef.current)
    prefetchedTtsRef.current = null
    const { src, dst } = laneLanguages(lane)
    const job = { controller: new AbortController(), cancelled: false, src }
    jobRef.current = job
    const live = () => jobRef.current === job && !job.cancelled
    const finished = () => {
      if (jobRef.current === job) {
        setCanCancel(false)
      }
    }
    setCanCancel(false)
    setProcessingStage("transcribing")

    setIsDrawerOpen(true)
    setSourceLane(lane)

    setTranscriptionData({
      source: `${src.name} (Source)`,
      text: src.transcribingLabel,
    })
    setTranslationData({
      target: `${dst.name} (Translation)`,
      text: dst.translatingLabel,
    })
    setMetaText("")
    setPendingTranslation(null)
    setReplayableTranslation(null)
    setAwaitingApproval(false)
    setIsApproved(false)

    // 1. Transcription
    let transcribedText
    try {
      setTranscriptionData((prev) => ({ ...prev, text: src.transcribingLabel }))
      transcribedText = await transcribeAudio(base64Data, src.code)
    } catch (err) {
      if (!live()) return
      console.error(err)
      setProcessingStage(null)
      setTranscriptionData((prev) => ({
        ...prev,
        text: "(Transcription failed)",
      }))
      setTranslationData((prev) => ({ ...prev, text: `Error: ${err.message}` }))
      return
    }

    if (!live()) return
    setTranscriptionData((prev) => ({ ...prev, text: transcribedText }))

    if (!transcribedText.trim()) {
      setProcessingStage(null)
      setTranslationData((prev) => ({ ...prev, text: "(No speech detected)" }))
      return
    }

    // The speaker can now read what was heard, and cancel if it's wrong.
    setCanCancel(true)
    setProcessingStage("translating")

    // 2. Translation. Simple mode folds the plain-language instruction into
    // this same pass, so there is no extra round trip.
    const promptMode = config.promptMode || "fast"
    const systemPrompt = getSystemPrompt(src, dst, { simple: simpleMode, promptMode })

    try {
      const result = await translateText(
        transcribedText,
        { ...config, modelName: config.modelName, systemPrompt },
        job.controller.signal,
      )
      if (!live()) return

      // Plain mode: show it and speak it straight away.
      if (!simpleMode) {
        setProcessingStage(null)
        setTranslationData((prev) => ({ ...prev, text: result.translation }))
        setMetaText(`Duration: ${result.duration}s | Tokens: ${result.tokens}`)
        setReplayableTranslation({ text: result.translation, ttsLang: dst.ttsLang })
        if (config.enableTts) {
          playTTS(result.translation, dst.ttsLang, finished)
        } else {
          finished()
        }
        return
      }

      // 3. Simple mode: translate the simplified result straight back into
      // the speaker's language so they can check that simplifying did not
      // drop or distort anything. Reuses the plain prompt with the languages
      // reversed — the check is worthless if the return leg is simplified
      // too, since that could paper over the very loss being looked for.
      setProcessingStage("checking")
      setTranslationData((prev) => ({
        ...prev,
        text: src.checkingLabel,
      }))

      let backText = ""
      try {
        const back = await translateText(
          result.translation,
          {
            ...config,
            modelName: config.modelName,
            systemPrompt: getSystemPrompt(dst, src, { simple: false, promptMode }),
          },
          job.controller.signal,
        )
        if (!live()) return
        backText = back.translation
        setMetaText(
          `Duration: ${(Number(result.duration) + Number(back.duration)).toFixed(2)}s | Tokens: ${result.tokens + back.tokens}`,
        )
      } catch (err) {
        if (!live()) return
        // A failed round trip must not strand the translation. Fall back to
        // confirming against the raw transcription instead.
        console.error(err)
        backText = transcribedText
        setMetaText(
          `Duration: ${result.duration}s | Tokens: ${result.tokens} | round-trip check unavailable`,
        )
      }

      setTranscriptionData({
        source: `${src.name} (Round trip)`,
        text: backText,
      })
      setTranslationData((prev) => ({
        ...prev,
        text: src.confirmToSendLabel,
      }))
      setPendingTranslation({ text: result.translation, ttsLang: dst.ttsLang })
      setAwaitingApproval(true)
      setProcessingStage(null)
      if (config.enableTts) {
        cancelTTSSession(prefetchedTtsRef.current)
        prefetchedTtsRef.current = prefetchTTS(result.translation, dst.ttsLang)
      }
    } catch (err) {
      if (!live()) return
      setProcessingStage(null)
      finished()
      console.error(err)
      setTranslationData((prev) => ({ ...prev, text: `Error: ${err.message}` }))
    }
  }

  // Speaker tapped cancel (or pressed Escape): stop waiting for the
  // translation, stop or skip the speech, and leave the lane ready to talk.
  const handleCancel = useCallback(() => {
    const job = jobRef.current
    if (!job || job.cancelled) return
    job.cancelled = true
    job.controller.abort()
    stopSpeaking()
    setProcessingStage(null)
    setCanCancel(false)
    setAwaitingApproval(false)
    setIsApproved(false)
    setPendingTranslation(null)
    setReplayableTranslation(null)
    setTranslationData((prev) => ({
      ...prev,
      text: job.src?.cancelledLabel || "— cancelled —",
    }))
    setMetaText("")
    blip("speaker")
  }, [stopSpeaking, blip])
  const handleCancelRef = useRef(handleCancel)
  handleCancelRef.current = handleCancel

  // Speaker ticked the box: reveal the held translation and speak it.
  const handleApproveRoundTrip = useCallback(() => {
    if (!pendingTranslation) return
    setIsApproved(true)
    setAwaitingApproval(false)
    setTranslationData((prev) => ({ ...prev, text: pendingTranslation.text }))
    setReplayableTranslation({
      text: pendingTranslation.text,
      ttsLang: pendingTranslation.ttsLang,
    })
    blip("speaker")
    const job = jobRef.current
    const finished = () => {
      if (jobRef.current === job) setCanCancel(false)
    }
    const prefetched = prefetchedTtsRef.current
    prefetchedTtsRef.current = null
    if (config.enableTts) {
      playTTS(pendingTranslation.text, pendingTranslation.ttsLang, finished, prefetched)
    } else {
      cancelTTSSession(prefetched)
      finished()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTranslation, config.enableTts])

  const handleReplayTranslation = useCallback(() => {
    if (!replayableTranslation || isRecording || processingStage !== null || !config.enableTts) {
      return
    }
    blip("speaker")
    playTTS(replayableTranslation.text, replayableTranslation.ttsLang)
  }, [replayableTranslation, isRecording, processingStage, config.enableTts, playTTS, blip])

  // Push-to-talk keyboard control (two modes, see README):
  // landscape = one "active person" driven by Space/Z/arrows;
  // vertical   = independent per-lane keys (Z/X for record, arrows and -/+).
  // keydown starts recording, keyup stops — e.repeat guards auto-repeat.
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (inputLockedRef.current) return
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return
      const key = e.key.toLowerCase()

      // Escape cancels the current translation, in either keyboard mode.
      if (key === "escape") {
        e.preventDefault()
        handleCancelRef.current()
        return
      }

      if (config.keyboardMode === "landscape") {
        if (key === " " || e.key === "Spacebar") {
          e.preventDefault()
          if (!isRecording) {
            blip("speaker")
            setActivePerson((p) => (p === 1 ? 2 : 1))
          }
        } else if (key === "z") {
          e.preventDefault()
          if (!e.repeat && !isRecording) handleRecordStart(activePerson)
        } else if (e.key === "ArrowLeft") {
          e.preventDefault()
          handleRotateLanguage(activePerson, -1)
        } else if (e.key === "ArrowRight") {
          e.preventDefault()
          handleRotateLanguage(activePerson, 1)
        }
      } else {
        if (key === "z") {
          e.preventDefault()
          if (!e.repeat && !isRecording) handleRecordStart(1)
        } else if (key === "x") {
          e.preventDefault()
          if (!e.repeat && !isRecording) handleRecordStart(2)
        } else if (e.key === "ArrowLeft") {
          e.preventDefault()
          handleRotateLanguage(1, -1)
        } else if (e.key === "ArrowRight") {
          e.preventDefault()
          handleRotateLanguage(1, 1)
        } else if (key === "-" || key === "_") {
          e.preventDefault()
          handleRotateLanguage(2, -1)
        } else if (key === "+" || key === "=") {
          e.preventDefault()
          handleRotateLanguage(2, 1)
        }
      }
    }

    const handleKeyUp = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return
      const key = e.key.toLowerCase()

      if (config.keyboardMode === "landscape") {
        if (key === "z" && isRecording) handleRecordStop()
      } else {
        if (key === "z" && activeLaneRecording === 1) handleRecordStop()
        if (key === "x" && activeLaneRecording === 2) handleRecordStop()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("keyup", handleKeyUp)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("keyup", handleKeyUp)
    }
  }, [
    config.keyboardMode,
    isRecording,
    activePerson,
    activeLaneRecording,
    handleRecordStart,
    handleRecordStop,
    handleRotateLanguage,
  ])

  // Battery notices (handheld case). "low" shows for BATTERY_LOW_NOTICE_MS
  // when the level first drops to 15 % on battery; "critical" stays up at 5 %
  // and below until the charger is connected. Both re-arm once the battery
  // is charged back up or plugged in. "shutdown" covers the screen while
  // tools/x1200_monitor.py powers the Pi off.
  const [batteryNotice, setBatteryNotice] = useState(null)
  const lowNoticeArmed = useRef(true)
  const lowNoticeUntil = useRef(0)
  useEffect(() => {
    if (!battery?.available || battery.stale) {
      setBatteryNotice(null)
      return
    }
    if (battery.shutting_down) {
      setBatteryNotice("shutdown")
      return
    }
    const pct = battery.percent
    if (battery.on_ac || pct > 17) {
      lowNoticeArmed.current = true
      setBatteryNotice(null)
      return
    }
    if (pct <= 5) {
      setBatteryNotice("critical")
      return
    }
    if (pct <= 15 && lowNoticeArmed.current) {
      lowNoticeArmed.current = false
      lowNoticeUntil.current = Date.now() + BATTERY_LOW_NOTICE_MS
    }
    // Keep the low notice up until its time is over, even if another reading
    // arrives meanwhile (each reading re-runs this effect).
    const remaining = lowNoticeUntil.current - Date.now()
    if (remaining > 0) {
      setBatteryNotice("low")
      const t = setTimeout(() => setBatteryNotice((n) => (n === "low" ? null : n)), remaining)
      return () => clearTimeout(t)
    }
    setBatteryNotice(null)
  }, [battery])

  const noticeLanguages = [AVAILABLE_LANGUAGES[lang1Index], AVAILABLE_LANGUAGES[lang2Index]]
  const activeSourceLang =
    sourceLane === 1 ? AVAILABLE_LANGUAGES[lang1Index] : AVAILABLE_LANGUAGES[lang2Index]
  const activeTargetLang =
    sourceLane === 1 ? AVAILABLE_LANGUAGES[lang2Index] : AVAILABLE_LANGUAGES[lang1Index]

  return (
    <div className="translator-envelope">
      <ResponseDrawer
        isActive={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        transcriptionSource={transcriptionData.source}
        transcriptionText={transcriptionData.text}
        translationTarget={translationData.target}
        translationText={translationData.text}
        metaText={metaText}
        sourceLane={sourceLane}
        awaitingApproval={awaitingApproval}
        isApproved={isApproved}
        onApprove={handleApproveRoundTrip}
        canCancel={canCancel}
        onCancel={handleCancel}
        processingStage={processingStage}
        sourceLang={activeSourceLang}
        targetLang={activeTargetLang}
        canReplay={!!replayableTranslation && !isRecording && processingStage === null && config.enableTts}
        onReplay={handleReplayTranslation}
        placeholderLangs={noticeLanguages}
      />

      {/* Simple-language mode banner: one line per lane, each in that lane's
          language, so both people know translations are being simplified
          and round-trip checked. */}
      {simpleMode && (
        <div className="simple-mode-banner" aria-live="polite">
          {[lang1Index, lang2Index].map((i) => {
            const l = AVAILABLE_LANGUAGES[i]
            return (
              <span key={l.code} lang={l.code} dir={l.rtl ? "rtl" : "ltr"}>
                {l.simpleLabel}
              </span>
            )
          })}
        </div>
      )}

      {(batteryNotice === "low" || batteryNotice === "critical") && (
        <div
          className={`battery-banner ${simpleMode ? "below-simple" : ""}`}
          role="alert"
          onClick={() => {
            if (batteryNotice === "low") {
              lowNoticeUntil.current = 0
              setBatteryNotice(null)
            }
          }}
        >
          {noticeLanguages.map((l) => (
            <span key={l.code} lang={l.code} dir={l.rtl ? "rtl" : "ltr"}>
              {batteryNotice === "low" ? l.batteryLowLabel : l.batteryCriticalLabel}
            </span>
          ))}
        </div>
      )}

      {batteryNotice === "shutdown" && (
        <div className="battery-shutdown-overlay" role="alert">
          {noticeLanguages.map((l) => (
            <div key={l.code} lang={l.code} dir={l.rtl ? "rtl" : "ltr"}>
              {l.batteryShutdownLabel}
            </div>
          ))}
        </div>
      )}

      {idleCountdown !== null && batteryNotice !== "shutdown" && (
        <div
          className="idle-poweroff-overlay"
          role="alertdialog"
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onCancelIdlePoweroff?.()
          }}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onCancelIdlePoweroff?.()
          }}
        >
          {noticeLanguages.map((l) => (
            <div key={l.code} lang={l.code} dir={l.rtl ? "rtl" : "ltr"}>
              {l.idlePoweroffLabel.replace("{s}", String(idleCountdown))}
            </div>
          ))}
        </div>
      )}

      <main className="translator-workspace">
        <div className="languages-container">
          <LanguageLane
            laneId={1}
            laneLabel="1"
            languages={AVAILABLE_LANGUAGES}
            currentIndex={lang1Index}
            isRecording={activeLaneRecording === 1}
            isActivePerson={
              config.keyboardMode === "landscape" && activePerson === 1
            }
            onRotate={(dir) => handleRotateLanguage(1, dir)}
            onTapLanguage={() => handleTapLanguage(1)}
          />
          <LanguageLane
            laneId={2}
            laneLabel="2"
            languages={AVAILABLE_LANGUAGES}
            currentIndex={lang2Index}
            isRecording={activeLaneRecording === 2}
            isActivePerson={
              config.keyboardMode === "landscape" && activePerson === 2
            }
            onRotate={(dir) => handleRotateLanguage(2, dir)}
            onTapLanguage={() => handleTapLanguage(2)}
          />
        </div>

        <TouchControls
          recordingLane={activeLaneRecording}
          lang1={languages[lang1Index]}
          lang2={languages[lang2Index]}
          onStart={handleRecordStart}
          onStop={handleRecordStop}
        />

        <Visualizer
          activePerson={activePerson}
          isRecording={isRecording}
          analyser={analyser}
          barsCount={parseInt(config.visualizerBars, 10)}
          processingStage={processingStage}
          sourceLang={activeSourceLang}
          targetLang={activeTargetLang}
          recordingSeconds={recordingSeconds}
        />
      </main>

      <LanguagePicker
        laneId={pickerLane}
        languages={languages}
        currentIndex={pickerLane === 1 ? lang1Index : lang2Index}
        otherIndex={pickerLane === 1 ? lang2Index : lang1Index}
        onSelect={(i) => handleSelectLanguage(pickerLane, i)}
        onClose={() => setPickerLane(null)}
      />

    </div>
  )
}

export default TranslatorApp
