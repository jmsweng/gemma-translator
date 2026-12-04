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

import React, { useEffect, useRef, useState } from "react"

// Button wrapper that holds a `.pressed` class for at least MIN_PRESS_MS so
// taps visibly invert even on a 31 fps resistive SPI touchscreen.
const MIN_PRESS_MS = 140

export default function PressButton({
  className = "",
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  children,
  ...rest
}) {
  const [pressed, setPressed] = useState(false)
  const pressedAtRef = useRef(0)
  const timerRef = useRef(null)

  useEffect(() => {
    return () => clearTimeout(timerRef.current)
  }, [])

  const release = () => {
    clearTimeout(timerRef.current)
    const elapsed = Date.now() - pressedAtRef.current
    const wait = Math.max(0, MIN_PRESS_MS - elapsed)
    if (wait === 0) {
      setPressed(false)
    } else {
      timerRef.current = setTimeout(() => setPressed(false), wait)
    }
  }

  return (
    <button
      {...rest}
      className={`${className}${pressed ? " pressed" : ""}`.trim()}
      onPointerDown={(e) => {
        clearTimeout(timerRef.current)
        pressedAtRef.current = Date.now()
        setPressed(true)
        onPointerDown?.(e)
      }}
      onPointerUp={(e) => {
        release()
        onPointerUp?.(e)
      }}
      onPointerCancel={(e) => {
        release()
        onPointerCancel?.(e)
      }}
      onPointerLeave={(e) => {
        release()
        onPointerLeave?.(e)
      }}
    >
      {children}
    </button>
  )
}
