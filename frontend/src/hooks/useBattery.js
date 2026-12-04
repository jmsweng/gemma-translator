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

import { useEffect, useState } from "react"

// Battery status from GET /api/battery (handheld case with the X1200 UPS;
// written by tools/x1200_monitor.py every 30 s).
//
// Returns the latest status object, or null before the first answer.
// { available: false } means no battery (desk setup): callers hide everything.
// Otherwise: { available, percent, voltage, on_ac, charging, minutes_left,
//              shutting_down, stale }
//
// Polls every 30 s, and every 10 s when the battery is nearly empty so the
// "shutting down" notice (shown 15 s before the monitor powers off) isn't
// missed. Pauses while the page is hidden.

const NORMAL_POLL_MS = 30000
const LOW_POLL_MS = 10000
const LOW_PERCENT = 10

export function useBattery() {
  const [battery, setBattery] = useState(null)

  useEffect(() => {
    let cancelled = false
    let timer = null
    let last = null

    const schedule = () => {
      const low =
        last?.available &&
        (last.shutting_down || (!last.on_ac && last.percent <= LOW_PERCENT))
      timer = setTimeout(poll, low ? LOW_POLL_MS : NORMAL_POLL_MS)
    }

    const poll = async () => {
      if (document.hidden) {
        schedule()
        return
      }
      try {
        const res = await fetch("/api/battery", { cache: "no-store" })
        // 404: older backend; 403: UI opened from another machine.
        last = res.ok ? await res.json() : { available: false }
      } catch {
        // Backend restarting: keep the last reading rather than flicker.
      }
      if (cancelled) return
      if (last) setBattery(last)
      schedule()
    }

    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer)
        poll()
      }
    }

    poll()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  return battery
}

// True when there's a battery reading worth showing.
export function hasBattery(battery) {
  return !!battery?.available
}

// "1 h 45 min" / "35 min", or null.
export function formatMinutesLeft(minutes) {
  if (minutes === null || minutes === undefined) return null
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`
}
