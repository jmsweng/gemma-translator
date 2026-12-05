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

import React, { useState, useEffect } from "react"
import TranslatorApp from "./TranslatorApp"
import SettingsOverlay from "./components/SettingsOverlay"
import WarmupOverlay from "./components/WarmupOverlay"
import { useWarmup } from "./hooks/useWarmup"
import { useBattery, hasBattery } from "./hooks/useBattery"
import { useIdlePower } from "./hooks/useIdlePower"
import { useVolume } from "./hooks/useVolume"
import BatteryIndicator from "./components/BatteryIndicator"
import PressButton from "./components/PressButton"
import { testConnectionAPI } from "./utils/api"

// App shell: owns the global config (keyboardMode and themeColor persist in
// localStorage), the settings overlay, and applies the theme by overriding
// the --bg-black CSS variable.
function App() {
  // Global configuration
  const [config, setConfig] = useState({
    endpointUrl: "http://localhost:9379/v1",
    modelName: "gemma4-e2b",
    apiKey: "",
    keyboardMode: localStorage.getItem("keyboardMode") || "landscape",
    touchLanguageMode: localStorage.getItem("touchLanguageMode") || "picker",
    useProxy: true,
    enableTts: true,
    enableBlips: localStorage.getItem("enableBlips") !== "false",
    visualizerBars: 16,
    systemPrompt: "Translator mode",
    promptMode: localStorage.getItem("promptMode") || "fast",
    themeColor: localStorage.getItem("themeColor") || "#ffa500",
    screenBrightness: (() => {
      const v = Number(localStorage.getItem("screenBrightness"))
      return Number.isFinite(v) && v >= 20 && v <= 100 ? v : 100
    })(),
    idleScreenOffSeconds: (() => {
      const v = localStorage.getItem("idleScreenOffSeconds")
      return v !== null && v !== "" ? Number(v) : null
    })(),
    idlePoweroffMinutes: (() => {
      const v = localStorage.getItem("idlePoweroffMinutes")
      return v !== null && v !== "" ? Number(v) : null
    })(),
  })

  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  // Model warm-up progress. While the boot job runs (or the backend isn't up
  // yet) the boot screen covers the UI and push-to-talk keys are ignored.
  const warmup = useWarmup()
  const bootLocked =
    !warmup.reachable ||
    (warmup.status?.busy && warmup.status.phase === "boot")
  // Simple mode: when on, translations are also rewritten to a 6th-grade
  // reading level. It is a sticky mode, not a one-shot action, so the button
  // reflects state rather than triggering something.
  const [simpleMode, setSimpleMode] = useState(false)
  // Battery status (handheld case only; { available: false } elsewhere).
  const battery = useBattery()
  const { volume, volumeMax, changeVolume, refresh: refreshVolume } = useVolume(warmup.reachable)
  const [translatorBusy, setTranslatorBusy] = useState(false)
  const idlePower = useIdlePower({
    battery,
    busy: bootLocked || translatorBusy,
    idleScreenOffSeconds: config.idleScreenOffSeconds,
    idlePoweroffMinutes: config.idlePoweroffMinutes,
    activeBrightness: config.screenBrightness,
  })

  const testConnection = async () => {
    try {
      await testConnectionAPI(
        config.endpointUrl,
        config.useProxy,
        config.apiKey,
      )
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || "Connection failed" }
    }
  }

  useEffect(() => {
    testConnection()
  }, [])

  useEffect(() => {
    localStorage.setItem("keyboardMode", config.keyboardMode)
  }, [config.keyboardMode])

  useEffect(() => {
    localStorage.setItem("touchLanguageMode", config.touchLanguageMode)
  }, [config.touchLanguageMode])

  useEffect(() => {
    localStorage.setItem("promptMode", config.promptMode)
  }, [config.promptMode])

  useEffect(() => {
    localStorage.setItem("enableBlips", String(config.enableBlips))
  }, [config.enableBlips])

  useEffect(() => {
    localStorage.setItem("screenBrightness", String(config.screenBrightness))
  }, [config.screenBrightness])

  useEffect(() => {
    if (config.themeColor) {
      document.documentElement.style.setProperty('--bg-black', config.themeColor)
      localStorage.setItem("themeColor", config.themeColor)
    }
  }, [config.themeColor])

  useEffect(() => {
    if (config.idleScreenOffSeconds !== null && config.idleScreenOffSeconds !== undefined) {
      localStorage.setItem("idleScreenOffSeconds", String(config.idleScreenOffSeconds))
    }
  }, [config.idleScreenOffSeconds])

  useEffect(() => {
    if (config.idlePoweroffMinutes !== null && config.idlePoweroffMinutes !== undefined) {
      localStorage.setItem("idlePoweroffMinutes", String(config.idlePoweroffMinutes))
    }
  }, [config.idlePoweroffMinutes])

  return (
    <div className={`app-container ${hasBattery(battery) ? "has-battery" : ""}`}>
      {volume !== null && (
        <div className="volume-wrap-left">
          <PressButton
            className="config-toggle-btn volume-btn"
            onClick={() => changeVolume("down")}
            disabled={volume <= 0}
            aria-label="Volume down"
            title="Volume down"
          >
            −
          </PressButton>
          <span className="volume-readout" aria-label={`Volume ${volume}%`}>
            {volume}%
          </span>
          <PressButton
            className="config-toggle-btn volume-btn"
            onClick={() => changeVolume("up")}
            disabled={volume >= volumeMax}
            aria-label="Volume up"
            title="Volume up"
          >
            +
          </PressButton>
        </div>
      )}

      <div className="config-wrap-right" style={{ opacity: 1 }}>
        <BatteryIndicator battery={battery} />
        <PressButton
          className={`config-toggle-btn config-toggle-btn-wide ${
            simpleMode ? "active" : ""
          }`}
          onClick={() => setSimpleMode((prev) => !prev)}
          aria-pressed={simpleMode}
          title={simpleMode ? "Simple language: ON" : "Simple language: OFF"}
        >
          {/* Inline SVG, not an emoji: U+1F4AC is outside DejaVu's coverage
              and the bundled Roboto Mono is a Latin subset, so the emoji renders as
              tofu on a stock Raspberry Pi OS image. currentColor keeps it in
              step with the active-state inversion. */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.9 9.9 0 0 1-3.6-.7L3 21l1.9-5A8.2 8.2 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z" />
            <circle cx="8.8" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
            <circle cx="12.5" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
            <circle cx="16.2" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
          </svg>
        </PressButton>
        <PressButton
          className="config-toggle-btn"
          onClick={() => setIsSettingsOpen(true)}
          title="Settings"
          aria-label="Settings"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </PressButton>
      </div>

      <div style={{ height: '100%' }}>
        <TranslatorApp
          config={config}
          simpleMode={simpleMode}
          inputLocked={bootLocked || idlePower.shieldActive || idlePower.stage === "countdown"}
          sttLangs={warmup.status?.stt_langs ?? null}
          battery={battery}
          idleCountdown={idlePower.stage === "countdown" ? idlePower.countdownSeconds : null}
          onCancelIdlePoweroff={idlePower.wake}
          onBusyChange={setTranslatorBusy}
        />
      </div>

      <SettingsOverlay
        isActive={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        config={config}
        setConfig={setConfig}
        onTestConnection={testConnection}
        battery={battery}
        backlightAvailable={idlePower.available}
        powerDefaults={idlePower.defaults}
        volume={volume}
        volumeMax={volumeMax}
        onVolumeChange={changeVolume}
        onRefreshVolume={refreshVolume}
      />

      <WarmupOverlay {...warmup} />

      {idlePower.shieldActive && (
        <div
          className={`screen-sleep-shield ${idlePower.waking ? "waking" : ""}`}
          aria-hidden="true"
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            idlePower.wake()
          }}
          onPointerUp={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onTouchStart={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onTouchEnd={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        />
      )}
    </div>
  )
}

export default App
