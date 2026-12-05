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
import { openMic } from "../hooks/useAudioRecorder"
import { getMergedSamples } from "../utils/audioHelpers"
import PressButton from "./PressButton"
import WifiOverlay from "./WifiOverlay"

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
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [showWifi, setShowWifi] = React.useState(false);
  const [systemInfo, setSystemInfo] = React.useState(null);
  const [micInfo, setMicInfo] = React.useState(null);
  const [micBusy, setMicBusy] = React.useState(false);
  const [micTest, setMicTest] = React.useState({
    phase: "idle", // "idle" | "recording" | "playing" | "done" | "error"
    level: 0,
    secondsLeft: 3,
    summary: "",
  });
  const [confirmAction, setConfirmAction] = React.useState(null);
  const [powerStatus, setPowerStatus] = React.useState("");

  const micTestRef = React.useRef({
    stream: null,
    ctx: null,
    proc: null,
    source: null,
    playSource: null,
    timer: null,
    raf: null,
    samples: null,
    sampleRate: 16000,
    chunks: [],
  });

  const stopMicTest = React.useCallback((keepResult = false) => {
    const t = micTestRef.current;
    if (t.timer) {
      clearInterval(t.timer);
      t.timer = null;
    }
    if (t.raf) {
      cancelAnimationFrame(t.raf);
      t.raf = null;
    }
    if (t.playSource) {
      try { t.playSource.stop(); } catch {}
      t.playSource = null;
    }
    if (t.proc) {
      try { t.proc.disconnect(); } catch {}
      t.proc.onaudioprocess = null;
      t.proc = null;
    }
    if (t.source) {
      try { t.source.disconnect(); } catch {}
      t.source = null;
    }
    if (t.stream) {
      t.stream.getTracks().forEach((tr) => tr.stop());
      t.stream = null;
    }
    if (t.ctx && t.ctx.state !== "closed") {
      t.ctx.close().catch(() => {});
    }
    t.ctx = null;
    if (!keepResult) {
      t.samples = null;
      t.chunks = [];
      setMicTest({ phase: "idle", level: 0, secondsLeft: 3, summary: "" });
    }
  }, []);

  const fetchMicInfo = React.useCallback(() => {
    fetch("/api/mic", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setMicInfo(data);
      })
      .catch(() => {});
  }, []);

  const fetchSystemInfo = React.useCallback(() => {
    fetch("/api/system", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setSystemInfo(data);
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (isActive) {
      onRefreshVolume();
      fetchSystemInfo();
      fetchMicInfo();
    } else {
      stopMicTest(false);
      setTestState({ status: "idle", message: "" });
      setShowAdvanced(false);
      setShowWifi(false);
      setConfirmAction(null);
      setPowerStatus("");
    }
  }, [isActive, onRefreshVolume, fetchSystemInfo, fetchMicInfo, stopMicTest]);

  React.useEffect(() => () => stopMicTest(false), [stopMicTest]);

  React.useEffect(() => {
    if (!confirmAction) return;
    const t = setTimeout(() => setConfirmAction(null), 5000);
    return () => clearTimeout(t);
  }, [confirmAction]);

  React.useEffect(() => {
    setTestState({ status: "idle", message: "" });
  }, [config.endpointUrl, config.apiKey]);

  if (!isActive) return null

  const handleChange = (key, value) => {
    setConfig((prev) => ({ ...prev, [key]: value }))
  }

  const updateMic = async (payload) => {
    setMicBusy(true);
    try {
      const res = await fetch("/api/mic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setMicInfo(data);
      }
    } catch {
      // Ignore transient errors.
    } finally {
      setMicBusy(false);
    }
  };

  const playMicBuffer = async (samples, sampleRate, summary) => {
    const t = micTestRef.current;
    if (!samples || samples.length === 0) {
      setMicTest({ phase: "done", level: 0, secondsLeft: 0, summary });
      return;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      t.ctx = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const buf = ctx.createBuffer(1, samples.length, sampleRate);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      t.playSource = src;
      setMicTest({ phase: "playing", level: 0, secondsLeft: 0, summary });
      src.onended = () => {
        t.playSource = null;
        if (t.ctx === ctx && ctx.state !== "closed") {
          ctx.close().catch(() => {});
          t.ctx = null;
        }
        setMicTest((prev) =>
          prev.phase === "playing" ? { ...prev, phase: "done" } : prev,
        );
      };
      src.start();
    } catch {
      setMicTest({ phase: "done", level: 0, secondsLeft: 0, summary });
    }
  };

  const finishMicRecording = () => {
    const t = micTestRef.current;
    const chunks = t.chunks;
    const sampleRate = t.sampleRate || 16000;
    stopMicTest(true);
    const merged = chunks.length ? getMergedSamples(chunks) : new Float32Array(0);
    t.chunks = [];
    t.samples = merged;
    let peak = 0;
    for (let i = 0; i < merged.length; i++) {
      const a = Math.abs(merged[i]);
      if (a > peak) peak = a;
    }
    let summary;
    if (peak < 0.002) {
      summary = "No audio detected — check mic or try higher gain";
    } else {
      const db = Math.round(20 * Math.log10(peak));
      if (db < -32) {
        summary = `Peak: ${db} dB · Quiet (try higher gain or Conference)`;
      } else if (db > -2) {
        summary = `Peak: ${db} dB · Very loud (lower gain)`;
      } else {
        summary = `Peak: ${db} dB · Good`;
      }
    }
    playMicBuffer(merged, sampleRate, summary);
  };

  const handleStartMicTest = async () => {
    if (micTest.phase === "recording") {
      finishMicRecording();
      return;
    }
    stopMicTest(false);
    const t = micTestRef.current;
    try {
      const stream = await openMic();
      t.stream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      t.ctx = ctx;
      t.sampleRate = ctx.sampleRate || 16000;
      if (ctx.state === "suspended") await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      t.source = source;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const proc = ctx.createScriptProcessor(4096, 1, 1);
      t.proc = proc;
      t.chunks = [];
      proc.onaudioprocess = (e) => {
        t.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      source.connect(proc);
      proc.connect(ctx.destination);

      const startedAt = Date.now();
      setMicTest({ phase: "recording", level: 0, secondsLeft: 3, summary: "" });

      const dataArr = new Float32Array(analyser.fftSize);
      const tickMeter = () => {
        if (!t.stream) return;
        analyser.getFloatTimeDomainData(dataArr);
        let maxAbs = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const a = Math.abs(dataArr[i]);
          if (a > maxAbs) maxAbs = a;
        }
        const pct = Math.min(100, Math.round(Math.sqrt(maxAbs) * 100));
        setMicTest((prev) => (prev.phase === "recording" ? { ...prev, level: pct } : prev));
        t.raf = requestAnimationFrame(tickMeter);
      };
      t.raf = requestAnimationFrame(tickMeter);

      t.timer = setInterval(() => {
        const elapsed = (Date.now() - startedAt) / 1000;
        const left = Math.max(0, Math.ceil(3 - elapsed));
        if (elapsed >= 3) {
          finishMicRecording();
        } else {
          setMicTest((prev) =>
            prev.phase === "recording" ? { ...prev, secondsLeft: left } : prev,
          );
        }
      }, 200);
    } catch (err) {
      stopMicTest(false);
      setMicTest({
        phase: "error",
        level: 0,
        secondsLeft: 0,
        summary: err?.message || "Microphone unavailable",
      });
    }
  };

  const handleKeepRadiosToggle = async (keepOn) => {
    try {
      const res = await fetch("/api/system", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keep_radios_on: keepOn }),
      });
      if (res.ok) {
        setSystemInfo(await res.json());
        setTimeout(fetchSystemInfo, 1000);
        setTimeout(fetchSystemInfo, 2500);
      }
    } catch {
      // Ignore transient errors.
    }
  };

  const handlePowerAction = async (action) => {
    if (confirmAction !== action) {
      setConfirmAction(action);
      return;
    }
    setConfirmAction(null);
    setPowerStatus(action === "reboot" ? "Rebooting..." : "Shutting down...");
    try {
      const res = await fetch("/api/poweroff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason: "manual" }),
      });
      if (!res.ok) {
        setPowerStatus("Request failed (is x1200-monitor running?)");
      }
    } catch {
      setPowerStatus("Request failed");
    }
  };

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
        <h2>Settings</h2>
        <PressButton className="overlay-close-btn" onClick={onClose} aria-label="Close settings">
          ✕
        </PressButton>
      </header>
      <div className="overlay-body">
        <div className="form-group" style={{ marginBottom: "6px" }}>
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

        {backlightAvailable && (
          <div className="form-group">
            <label>Screen Brightness</label>
            <div className="brightness-row">
              {[40, 60, 80, 100].map((lvl) => (
                <PressButton
                  key={lvl}
                  className={`overlay-btn${config.screenBrightness === lvl ? " active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => handleChange("screenBrightness", lvl)}
                >
                  {lvl}%
                </PressButton>
              ))}
            </div>
          </div>
        )}

        <div className="form-group">
          <label>Microphone</label>
          <div className="network-summary">
            {micInfo?.available
              ? micInfo.description || micInfo.source
              : "Microphone not detected"}
          </div>
          {micInfo?.available && (
            <>
              <div className="brightness-row" style={{ marginTop: "4px" }}>
                {[75, 100, 125, 150].map((g) => (
                  <PressButton
                    key={g}
                    className={`overlay-btn${typeof micInfo.gain === "number" && Math.abs(micInfo.gain - g) <= 3 ? " active" : ""}`}
                    style={{ flex: 1 }}
                    disabled={micBusy}
                    onClick={() => updateMic({ gain: g })}
                  >
                    {g}%
                  </PressButton>
                ))}
              </div>
              {micInfo.channel && (
                <>
                  <div className="brightness-row" style={{ marginTop: "4px" }}>
                    <PressButton
                      className={`overlay-btn${micInfo.channel === "asr" ? " active" : ""}`}
                      style={{ flex: 1 }}
                      disabled={micBusy}
                      onClick={() => updateMic({ channel: "asr" })}
                    >
                      {micBusy && micInfo.channel !== "asr" ? "Switching..." : "ASR (Ch 1)"}
                    </PressButton>
                    <PressButton
                      className={`overlay-btn${micInfo.channel === "conference" ? " active" : ""}`}
                      style={{ flex: 1 }}
                      disabled={micBusy}
                      onClick={() => updateMic({ channel: "conference" })}
                    >
                      {micBusy && micInfo.channel !== "conference" ? "Switching..." : "Conference (Ch 0)"}
                    </PressButton>
                  </div>
                  <div className="mic-hint">
                    ASR = cleaner speech recognition · Conference = stronger AGC for quiet/far voices
                  </div>
                </>
              )}
              <div className="mic-test-row" style={{ marginTop: "4px" }}>
                <PressButton
                  className={`overlay-btn${micTest.phase === "recording" ? " confirming" : ""}`}
                  style={{ flex: 1 }}
                  disabled={micBusy || micTest.phase === "playing"}
                  onClick={handleStartMicTest}
                >
                  {micTest.phase === "recording"
                    ? `Stop (${micTest.secondsLeft}s)`
                    : micTest.phase === "playing"
                      ? "Playing back..."
                      : "Test Mic (3s)"}
                </PressButton>
                {micTest.phase === "done" && micTestRef.current.samples?.length > 0 && (
                  <PressButton
                    className="overlay-btn"
                    onClick={() =>
                      playMicBuffer(
                        micTestRef.current.samples,
                        micTestRef.current.sampleRate,
                        micTest.summary,
                      )
                    }
                  >
                    Replay
                  </PressButton>
                )}
              </div>
              {micTest.phase === "recording" && (
                <div className="mic-meter" aria-label="Microphone level">
                  <div
                    className="mic-meter-fill"
                    style={{ width: `${micTest.level}%` }}
                  />
                </div>
              )}
              {micTest.summary && (
                <div className="network-summary">{micTest.summary}</div>
              )}
            </>
          )}
        </div>

        {hasBattery(battery) && (
          <div className="form-group">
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

        <div className="form-row-checkboxes">
          <label className="checkbox-container">
            <input
              type="checkbox"
              checked={config.enableTts}
              onChange={(e) => handleChange("enableTts", e.target.checked)}
            />
            <span className="checkbox-label">Enable Speech Output</span>
          </label>
          <label className="checkbox-container">
            <input
              type="checkbox"
              checked={config.enableBlips !== false}
              onChange={(e) => handleChange("enableBlips", e.target.checked)}
            />
            <span className="checkbox-label">Enable UI Sound Effects</span>
          </label>
        </div>

        {systemInfo && (
          <div className="form-group">
            <label>Network</label>
            <div className="network-summary">
              {systemInfo.wifi_ssid ? `Wi-Fi: ${systemInfo.wifi_ssid} · ` : ""}
              {systemInfo.ips?.length ? `IP: ${systemInfo.ips.join(", ")}` : "Offline (no IP)"}
              {systemInfo.wifi_blocked !== null &&
                ` · Wi-Fi ${systemInfo.wifi_blocked ? "blocked" : "on"}`}
            </div>
            {hasBattery(battery) && systemInfo.radios_off_on_battery && (
              <label className="checkbox-container" style={{ marginTop: "4px" }}>
                <input
                  type="checkbox"
                  checked={!!systemInfo.keep_radios_on}
                  onChange={(e) => handleKeepRadiosToggle(e.target.checked)}
                />
                <span className="checkbox-label">Keep Wi-Fi/BT on while on battery</span>
              </label>
            )}
            {systemInfo.wifi_available && (
              <div style={{ marginTop: "4px" }}>
                <PressButton
                  className="overlay-btn wifi-open-btn"
                  disabled={systemInfo.wifi_blocked === true}
                  onClick={() => setShowWifi(true)}
                >
                  Change Wi-Fi Network ▸
                </PressButton>
                {systemInfo.wifi_blocked === true && (
                  <div className="network-summary" style={{ marginTop: "3px" }}>
                    Enable Wi-Fi above to change networks.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="form-group">
          <label>Device</label>
          <div className="device-actions-row">
            <PressButton
              className="overlay-btn"
              style={{ flex: 1 }}
              onClick={() => window.location.reload()}
            >
              Reload UI
            </PressButton>
            {(systemInfo?.can_power_control || hasBattery(battery)) && (
              <>
                <PressButton
                  className={`overlay-btn${confirmAction === "reboot" ? " confirming" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => handlePowerAction("reboot")}
                >
                  {confirmAction === "reboot" ? "Confirm?" : "Reboot"}
                </PressButton>
                <PressButton
                  className={`overlay-btn${confirmAction === "poweroff" ? " confirming" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => handlePowerAction("poweroff")}
                >
                  {confirmAction === "poweroff" ? "Confirm?" : "Shut Down"}
                </PressButton>
              </>
            )}
          </div>
          {powerStatus && <div className="network-summary">{powerStatus}</div>}
        </div>

        <PressButton
          className="overlay-btn advanced-toggle-btn"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
        >
          {showAdvanced ? "Advanced ▾" : "Advanced ▸"}
        </PressButton>

        {showAdvanced && (
          <div className="advanced-section">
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
        )}
      </div>
      <WifiOverlay
        isActive={isActive && showWifi}
        onClose={() => {
          setShowWifi(false);
          fetchSystemInfo();
        }}
        onNetworkChanged={fetchSystemInfo}
      />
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
