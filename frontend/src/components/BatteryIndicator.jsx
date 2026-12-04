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

// Small battery icon + percentage for the top-right corner, next to the
// simple-mode and settings buttons. Hidden when there's no battery (desk
// setup without the X1200), so the UI looks the same as before.
//
// The UI is drawn in one colour on the theme background, so low states use
// the theme's inversion instead of red/amber: inverted at 20 % and below,
// inverted and blinking at 10 % and below. A lightning bolt shows when the
// charger is connected.
export default function BatteryIndicator({ battery }) {
  if (!hasBattery(battery)) return null

  const stale = !!battery.stale
  const percent = Math.max(0, Math.min(100, Math.round(battery.percent ?? 0)))
  const onAc = !!battery.on_ac
  const level = stale || onAc ? "normal" : percent <= 10 ? "critical" : percent <= 20 ? "low" : "normal"

  // Inside of the battery body is 16 px wide.
  const fillWidth = stale ? 0 : Math.max(1, Math.round((percent / 100) * 16))
  const left = formatMinutesLeft(battery.minutes_left)
  const title = stale
    ? "Battery: no recent reading"
    : `Battery ${percent}%${onAc ? (battery.charging ? ", charging" : ", plugged in") : ""}${
        left ? `, about ${left} left` : ""
      }`

  return (
    <div
      className={`battery-indicator battery-${level}`}
      title={title}
      aria-label={title}
      role="img"
    >
      <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true">
        <rect x="1" y="1" width="20" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="22" y="4.5" width="2.5" height="5" rx="1" fill="currentColor" />
        <rect x="3" y="3" width={fillWidth} height="8" rx="0.5" fill="currentColor" />
        {onAc && !stale && (
          // Bolt drawn in the background colour so it reads on any fill level.
          <path
            d="M12.5 1.5 L7.5 7.6 H10.6 L9.4 12.5 L14.5 6.4 H11.4 Z"
            className="battery-bolt"
            strokeWidth="0.8"
          />
        )}
      </svg>
      <span className="battery-percent">{stale ? "--%" : `${percent}%`}</span>
    </div>
  )
}
