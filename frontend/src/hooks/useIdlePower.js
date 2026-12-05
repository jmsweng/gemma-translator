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

import { useCallback, useEffect, useRef, useState } from "react"

// Phase 4 idle power management:
//   - Dim the backlight at half the idle screen-off time (when PWM is supported)
//   - Turn the backlight off at idle_screen_off_seconds
//   - Swallow the waking touch so it doesn't press any control underneath
//   - After idle_poweroff_minutes on battery, show a 30 s countdown and
//     request a clean shutdown via POST /api/poweroff.

const COUNTDOWN_SECONDS = 30
const WAKE_GRACE_MS = 350

export function useIdlePower({
  battery,
  busy = false,
  idleScreenOffSeconds = null,
  idlePoweroffMinutes = null,
  activeBrightness = 100,
}) {
  const fullBrightness = Math.max(20, Math.min(100, Number(activeBrightness) || 100))
  const [defaults, setDefaults] = useState({
    available: false,
    pwm_supported: false,
    dim_percent: 20,
    idle_screen_off_seconds: 120,
    idle_poweroff_minutes: 20,
  })
  const [stage, setStage] = useState("active") // "active" | "dim" | "off" | "countdown"
  const [countdownSeconds, setCountdownSeconds] = useState(COUNTDOWN_SECONDS)
  const [waking, setWaking] = useState(false)

  const stageRef = useRef(stage)
  stageRef.current = stage
  const lastActivityRef = useRef(Date.now())
  const lastBrightnessRef = useRef(100)
  const poweroffSentRef = useRef(false)
  const wakeTimerRef = useRef(null)

  const screenOffSec =
    idleScreenOffSeconds !== null && idleScreenOffSeconds !== undefined
      ? Number(idleScreenOffSeconds)
      : defaults.idle_screen_off_seconds
  const poweroffMin =
    idlePoweroffMinutes !== null && idlePoweroffMinutes !== undefined
      ? Number(idlePoweroffMinutes)
      : defaults.idle_poweroff_minutes

  const setBrightness = useCallback(
    (level) => {
      if (!defaults.available) return
      if (lastBrightnessRef.current === level) return
      lastBrightnessRef.current = level
      fetch("/api/backlight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brightness: level }),
      }).catch(() => {})
    },
    [defaults.available],
  )

  useEffect(() => {
    let cancelled = false
    fetch("/api/backlight", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return
        setDefaults({
          available: !!data.available,
          pwm_supported: !!data.pwm_supported,
          dim_percent: typeof data.dim_percent === "number" ? data.dim_percent : 20,
          idle_screen_off_seconds:
            typeof data.idle_screen_off_seconds === "number" ? data.idle_screen_off_seconds : 120,
          idle_poweroff_minutes:
            typeof data.idle_poweroff_minutes === "number" ? data.idle_poweroff_minutes : 20,
        })
        if (typeof data.brightness === "number") {
          lastBrightnessRef.current = data.brightness
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const wake = useCallback(() => {
    const prevStage = stageRef.current
    lastActivityRef.current = Date.now()
    poweroffSentRef.current = false
    setBrightness(fullBrightness)
    setStage("active")
    if (prevStage === "off" || prevStage === "countdown") {
      setWaking(true)
      clearTimeout(wakeTimerRef.current)
      wakeTimerRef.current = setTimeout(() => setWaking(false), WAKE_GRACE_MS)
    }
  }, [setBrightness, fullBrightness])

  useEffect(() => {
    return () => clearTimeout(wakeTimerRef.current)
  }, [])

  // Apply active screen brightness immediately when adjusted in Settings.
  useEffect(() => {
    if (stageRef.current === "active" || stageRef.current === "countdown") {
      setBrightness(fullBrightness)
    }
  }, [fullBrightness, setBrightness])

  // Keep awake and reset idle timer while recording, translating, speaking, or booting.
  useEffect(() => {
    if (busy || battery?.shutting_down) {
      lastActivityRef.current = Date.now()
      if (stageRef.current !== "active") {
        setBrightness(fullBrightness)
        setStage("active")
      }
    }
  }, [busy, battery?.shutting_down, setBrightness, fullBrightness])

  // Global user activity listeners (capture phase).
  useEffect(() => {
    const onPointerDown = () => {
      if (stageRef.current === "active" || stageRef.current === "dim") {
        lastActivityRef.current = Date.now()
        if (stageRef.current === "dim") {
          setBrightness(fullBrightness)
          setStage("active")
        }
      }
    }
    const onKeyDown = (e) => {
      if (stageRef.current === "off" || stageRef.current === "countdown") {
        e.preventDefault()
        e.stopImmediatePropagation()
        wake()
        return
      }
      lastActivityRef.current = Date.now()
      if (stageRef.current === "dim") {
        setBrightness(fullBrightness)
        setStage("active")
      }
    }
    const onWheel = () => {
      if (stageRef.current === "active" || stageRef.current === "dim") {
        lastActivityRef.current = Date.now()
        if (stageRef.current === "dim") {
          setBrightness(fullBrightness)
          setStage("active")
        }
      }
    }
    window.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("wheel", onWheel, true)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("wheel", onWheel, true)
    }
  }, [setBrightness, wake, fullBrightness])

  // 1-second idle state machine.
  useEffect(() => {
    const timer = setInterval(() => {
      if (busy || battery?.shutting_down) {
        lastActivityRef.current = Date.now()
        return
      }
      const idleSec = (Date.now() - lastActivityRef.current) / 1000
      const onBattery =
        !!battery?.available && !battery.stale && battery.on_ac === false

      if (stageRef.current === "countdown") {
        if (!onBattery || poweroffMin <= 0) {
          poweroffSentRef.current = false
          setStage("active")
          return
        }
        setCountdownSeconds((prev) => {
          const next = Math.max(0, prev - 1)
          if (next === 0 && !poweroffSentRef.current) {
            poweroffSentRef.current = true
            fetch("/api/poweroff", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ reason: "idle" }),
            }).catch(() => {})
          }
          return next
        })
        return
      }

      if (onBattery && poweroffMin > 0 && idleSec >= poweroffMin * 60) {
        poweroffSentRef.current = false
        setCountdownSeconds(COUNTDOWN_SECONDS)
        setBrightness(fullBrightness)
        setStage("countdown")
        return
      }

      if (defaults.available && screenOffSec > 0) {
        if (idleSec >= screenOffSec) {
          setBrightness(0)
          setStage("off")
          return
        }
        if (defaults.pwm_supported && idleSec >= screenOffSec / 2) {
          setBrightness(Math.min(defaults.dim_percent, fullBrightness))
          setStage("dim")
          return
        }
      }

      if (stageRef.current !== "active") {
        setBrightness(fullBrightness)
        setStage("active")
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [
    busy,
    battery?.available,
    battery?.stale,
    battery?.on_ac,
    battery?.shutting_down,
    defaults.available,
    defaults.pwm_supported,
    defaults.dim_percent,
    screenOffSec,
    poweroffMin,
    fullBrightness,
    setBrightness,
  ])

  const shieldActive = stage === "off" || waking

  return {
    available: defaults.available,
    defaults,
    stage,
    shieldActive,
    waking,
    countdownSeconds,
    wake,
  }
}
