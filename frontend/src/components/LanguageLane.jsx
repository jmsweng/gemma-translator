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

// One person's lane: the vertical "revolver" language selector plus the
// recording highlight state. The ◀▶ arrows stay in the DOM for layout but are
// hidden via CSS (.rotator-arrow); on a touchscreen the readout itself is the
// control — tapping it fires onTapLanguage.
export default function LanguageLane({
  laneId,
  laneLabel,
  languages,
  currentIndex,
  isRecording,
  isActivePerson,
  onRotate,
  onTapLanguage,
}) {
  const drumRef = useRef(null)
  const [pressed, setPressed] = useState(false)
  const pressedAtRef = useRef(0)
  const pressTimerRef = useRef(null)

  useEffect(() => () => clearTimeout(pressTimerRef.current), [])

  const releasePress = () => {
    clearTimeout(pressTimerRef.current)
    const wait = Math.max(0, 140 - (Date.now() - pressedAtRef.current))
    if (wait === 0) {
      setPressed(false)
    } else {
      pressTimerRef.current = setTimeout(() => setPressed(false), wait)
    }
  }

  // Slide the drum so the current language row is in the viewport.
  // The 24px row height must match .revolver-item in style.css.
  useEffect(() => {
    if (drumRef.current) {
      drumRef.current.style.transform = `translateY(-${currentIndex * 24}px)`
    }
  }, [currentIndex])

  const handlePrev = (e) => {
    e.preventDefault()
    if (!isRecording) onRotate(-1)
  }

  const handleNext = (e) => {
    e.preventDefault()
    if (!isRecording) onRotate(1)
  }

  const currentLang = languages[currentIndex]
  const showEnglishSub =
    currentLang &&
    (currentLang.nativeName || "").toLowerCase() !== currentLang.name.toLowerCase()

  return (
    <section
      className={`language-lane lane-${laneId === 1 ? "one" : "two"} ${isRecording ? "recording" : ""} ${isActivePerson ? "selected" : ""}`}
      id={`lane-${laneId}`}
    >
      <div className="lane-header">
        <span className="lane-label">{laneLabel}</span>
      </div>
      <div className="revolver-stage">
        <button
          className="rotator-arrow"
          title="Previous language"
          onClick={handlePrev}
        >
          ◀
        </button>
        <div
          className={`revolver-viewport${pressed ? " pressed" : ""}`}
          role="button"
          onPointerDown={(e) => {
            e.preventDefault()
            if (isRecording) return
            clearTimeout(pressTimerRef.current)
            pressedAtRef.current = Date.now()
            setPressed(true)
            onTapLanguage?.()
          }}
          onPointerUp={releasePress}
          onPointerCancel={releasePress}
          onPointerLeave={releasePress}
        >
          <div className="revolver-drum" ref={drumRef}>
            {languages.map((l) => (
              <div
                key={l.code}
                className="revolver-item"
                lang={l.code}
                dir={l.rtl ? "rtl" : "ltr"}
              >
                {l.nativeName || l.name.split(" ")[0]}
              </div>
            ))}
          </div>
          <span className="lane-tap-hint" aria-hidden="true">▾</span>
        </div>
        <button
          className="rotator-arrow"
          title="Next language"
          onClick={handleNext}
        >
          ▶
        </button>
      </div>
      {showEnglishSub && (
        <span className="lane-sub-label">{currentLang.name.toUpperCase()}</span>
      )}
      <span className="language-name" style={{ display: "none" }}>
        {currentLang.name}
      </span>
      <div className="corner-brackets"></div>
    </section>
  )
}
