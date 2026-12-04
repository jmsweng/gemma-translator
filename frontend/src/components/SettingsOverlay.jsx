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

import React from "react"
import { hasBattery, formatMinutesLeft } from "../hooks/useBattery"
import PressButton from "./PressButton"

// Fullscreen developer settings: theme color, LLM endpoint/model/key,
// keyboard mode, TTS toggle, visualizer density, and system volume
// (proxied to amixer on the Pi via the backend's /api/volume).
export default function SettingsOverlay({
  isActive,
  onClose,
  config,
  setConfig,
  onTestConnection,
  battery = null,
  backlightAvailable = false,
  powerDefaults = null,
  volume = null,
  volumeMax = 100,
  onVolumeChange = () => {},
  onRefreshVolume = () => {},
}) {
  const THEME_COLORS = [
    { name: "RED", value: "#ff4444" },
    { name: "WHITE", value: "#ffffff" },
    { name: "YELLOW", value: "#ffeb3b" },
    { name: "BLUE", value: "#2196f3" },
    { name: "GREEN", value: "#4caf50" },
    { name: "ORANGE", value: "#ffa500" },
  ];

  const [testState, setTestState] = React.useState({ status: "idle", message: "" });

  React.useEffect(() => {
    if (isActive) {
      onRefreshVolume();
    } else {
      setTestState({ status: "idle", message: "" });
    }
  }, [isActive, onRefreshVolume]);

  React.useEffect(() => {
    setTestState({ status: "idle", message: "" });
  }, [config.endpointUrl, config.apiKey]);

  if (!isActive) return null

  const handleChange = (key, value) => {
    setConfig((prev) => ({ ...prev, [key]: value }))
  }

  const handleTestConnection = async () => {
    setTestState({ status: "testing", message: "Testing..." });
    const res = await onTestConnection();
    if (res?.ok) {
      setTestState({ status: "ok", message: "Connected — endpoint reachable" });
    } else {
      setTestState({
        status: "error",
        message: `Failed: ${res?.error || "Connection failed"}`,
      });
    }
  };

  return (
    <div
      className={`settings-overlay ${isActive ? "active" : ""}`}
      style={{ display: isActive ? "flex" : "none" }}
    >
      <header className="overlay-header">
        <h2>Developer Settings</h2>
        <PressButton className="overlay-close-btn" onClick={onClose} aria-label="Close settings">
          ✕
        </PressButton>
      </header>
      <div className="overlay-body">
        <div className="form-group" style={{ marginBottom: "10px" }}>
          <label>System Volume</label>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <PressButton
              className="overlay-btn"
              style={{ flex: 1 }}
              onClick={() => onVolumeChange('down')}
            >
              -
            </PressButton>
            <span style={{ minWidth: "40px", textAlign: "center", fontWeight: "bold" }}>
              {volume !== null ? `${volume}%` : "--"}
              {volumeMax < 100 && (
                <span style={{ display: "block", fontSize: "10px", fontWeight: "normal" }}>
                  max {volumeMax}%
                </span>
              )}
            </span>
            <PressButton
              className="overlay-btn"
              style={{ flex: 1 }}
              onClick={() => onVolumeChange('up')}
            >
              +
            </PressButton>
          </div>
        </div>

        {hasBattery(battery) && (
          <div className="form-group" style={{ marginBottom: "10px" }}>
            <label>Battery</label>
            <div>{batterySummary(battery)}</div>
          </div>
        )}

        {backlightAvailable && (
          <div className="form-group">
            <label>Idle Screen Off</label>
            <select
              value={String(
                config.idleScreenOffSeconds ??
                  powerDefaults?.idle_screen_off_seconds ??
                  120,
              )}
              onChange={(e) =>
                handleChange("idleScreenOffSeconds", Number(e.target.value))
              }
            >
              {(() => {
                const def = powerDefaults?.idle_screen_off_seconds ?? 120
                const presets = [30, 60, 120, 300, 0]
                const values = presets.includes(def) ? presets : [def, ...presets]
                const labels = {
                  30: "30 seconds",
                  60: "1 minute",
                  120: "2 minutes",
                  300: "5 minutes",
                  0: "Off",
                }
                return values.map((v) => (
                  <option key={v} value={String(v)}>
                    {labels[v] || `${v} seconds`}
                    {v === def ? " (default)" : ""}
                  </option>
                ))
              })()}
            </select>
          </div>
        )}

        {hasBattery(battery) && (
          <div className="form-group">
            <label>Idle Auto Power-Off (Battery)</label>
            <select
              value={String(
                config.idlePoweroffMinutes ??
                  powerDefaults?.idle_poweroff_minutes ??
                  20,
              )}
              onChange={(e) =>
                handleChange("idlePoweroffMinutes", Number(e.target.value))
              }
            >
              {(() => {
                const def = powerDefaults?.idle_poweroff_minutes ?? 20
                const presets = [5, 10, 20, 30, 60, 0]
                const values = presets.includes(def) ? presets : [def, ...presets]
                const labels = {
                  5: "5 minutes",
                  10: "10 minutes",
                  20: "20 minutes",
                  30: "30 minutes",
                  60: "60 minutes",
                  0: "Off",
                }
                return values.map((v) => (
                  <option key={v} value={String(v)}>
                    {labels[v] || `${v} minutes`}
                    {v === def ? " (default)" : ""}
                  </option>
                ))
              })()}
            </select>
          </div>
        )}

        <div className="form-group">
          <label>Theme Color</label>
          <div style={{ display: 'flex', gap: '10px', marginTop: '5px' }}>
            {THEME_COLORS.map((c) => (
              <button
                key={c.name}
                onClick={() => handleChange("themeColor", c.value)}
                title={c.name}
                style={{
                  width: '30px',
                  height: '30px',
                  borderRadius: '50%',
                  backgroundColor: c.value,
                  border: config.themeColor === c.value ? '2px solid #000' : '2px solid transparent',
                  boxShadow: config.themeColor === c.value ? '0 0 0 2px #fff' : 'none',
                  cursor: 'pointer',
                  padding: 0
                }}
              />
            ))}
          </div>
        </div>

        <div className="form-group">
          <label>API Endpoint</label>
          <div className="input-inline">
            <input
              type="text"
              value={config.endpointUrl}
              onChange={(e) => handleChange("endpointUrl", e.target.value)}
            />
            <PressButton
              className="overlay-btn btn-sm"
              onClick={handleTestConnection}
              disabled={testState.status === "testing"}
            >
              {testState.status === "testing" ? "Testing..." : testState.status === "ok" ? "OK" : "Test"}
            </PressButton>
          </div>
          {testState.status !== "idle" && (
            <div
              className={`endpoint-test-status ${testState.status}`}
              role="status"
              aria-live="polite"
            >
              {testState.message}
            </div>
          )}
        </div>

        <div className="form-group">
          <label>Model Name</label>
          <input
            type="text"
            value={config.modelName}
            onChange={(e) => handleChange("modelName", e.target.value)}
            list="model-suggestions"
          />
          <datalist id="model-suggestions">
            <option value="gemma4-e2b"></option>
            <option value="gemma-4-2b"></option>
          </datalist>
        </div>

        <div className="form-group">
          <label>API Key</label>
          <input
            type="password"
            placeholder="Optional api key"
            value={config.apiKey}
            onChange={(e) => handleChange("apiKey", e.target.value)}
          />
        </div>

        <div className="form-group">
          <label>Touch Language Mode</label>
          <select
            value={config.touchLanguageMode}
            onChange={(e) => handleChange("touchLanguageMode", e.target.value)}
          >
            <option value="picker">Picker — tap opens a language list</option>
            <option value="cycle">Cycle — tap advances to the next</option>
          </select>
        </div>

        <div className="form-group">
          <label>Keyboard Mode</label>
          <select
            value={config.keyboardMode}
            onChange={(e) => handleChange("keyboardMode", e.target.value)}
          >
            <option value="landscape">
              Landscape — active person (Space / Z / ← →)
            </option>
            <option value="vertical">
              Vertical — two-hand (Z / X / ← → / − +)
            </option>
          </select>
        </div>

        <div className="form-group">
          <label>Translation Prompt</label>
          <select
            value={config.promptMode || "fast"}
            onChange={(e) => handleChange("promptMode", e.target.value)}
          >
            <option value="fast">Fast prompt — plain text (default)</option>
            <option value="slow">Slow prompt — JSON wrapper</option>
          </select>
          {config.promptMode === "slow" && (
            <div className="prompt-mode-warning" role="alert">
              Warning: Slow prompt is slower and less accurate on this model (and may fail to translate in simple-language mode).
            </div>
          )}
        </div>

        <div className="form-row-checkboxes">
          <label className="checkbox-container">
            <input
              type="checkbox"
              checked={config.enableTts}
              onChange={(e) => handleChange("enableTts", e.target.checked)}
            />
            <span className="checkbox-label">Enable Speech Output</span>
          </label>
        </div>

        <div className="form-group">
          <label>Visualizer</label>
          <div className="slider-row">
            <div className="slider-group">
              <label>
                Bars: <span>{config.visualizerBars}</span>
              </label>
              <input
                type="range"
                min="8"
                max="128"
                step="8"
                value={config.visualizerBars}
                onChange={(e) => handleChange("visualizerBars", e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// "76% · 3.92 V · on battery · about 1 h 45 min left"
function batterySummary(b) {
  if (b.stale) return "No recent reading (is x1200-monitor running?)"
  const parts = [`${Math.round(b.percent)}%`]
  if (typeof b.voltage === "number") parts.push(`${b.voltage.toFixed(2)} V`)
  parts.push(b.on_ac ? (b.charging ? "charging" : "plugged in") : "on battery")
  const left = formatMinutesLeft(b.minutes_left)
  if (left) parts.push(`about ${left} left`)
  return parts.join(" · ")
}
