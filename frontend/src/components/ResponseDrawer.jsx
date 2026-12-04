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

import React, { useEffect } from "react"
import { useScrollHint } from "../hooks/useScrollHint"

// Result panel: transcription and translation bubbles in a chat-style layout,
// with a first-run placeholder before any recording.
//
// The bubbles mirror the hardware: whichever lane's push-to-talk button was
// held gets its transcription on that same side of the screen, and the
// translation lands on the listener's side. sourceLane 1 = left, 2 = right.
export default function ResponseDrawer({
  isActive,
  onClose,
  transcriptionSource,
  transcriptionText,
  translationTarget,
  translationText,
  metaText,
  placeholderText,
  sourceLane = 1,
  // Round-trip confirmation (simple mode only). When awaitingApproval is
  // true the source bubble holds the back-translation and the listener has
  // not heard anything yet — the translation is withheld until the speaker
  // ticks the box.
  awaitingApproval = false,
  isApproved = false,
  onApprove = () => {},
  // Cancel button beside the speaker's bubble, shown while a translation is
  // in progress or being spoken, for when the transcript shows the speech
  // was misheard.
  canCancel = false,
  onCancel = () => {},
  processingStage = null,
  sourceLang = null,
  targetLang = null,
}) {
  // Determine if we have any data to show (or if the drawer was explicitly activated)
  const hasData = isActive || transcriptionSource !== ""

  const { ref: panelRef, hasMore } = useScrollHint([
    transcriptionText,
    translationText,
    hasData,
  ])

  // A long transcription can push the translation below the fold. Scroll to
  // it as it arrives so the result is never silently off-screen — the
  // listener has no reason to suspect there is more to scroll to.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    panel.scrollTo({ top: panel.scrollHeight, behavior: "smooth" })
  }, [translationText])

  const sourceSide = sourceLane === 2 ? "right" : "left"
  const targetSide = sourceLane === 2 ? "left" : "right"
  const sourceWorking = processingStage === "transcribing"
  const targetWorking =
    processingStage === "translating" || processingStage === "checking"
  const targetBubbleLang =
    processingStage === "checking" || awaitingApproval ? sourceLang : targetLang

  return (
    <div
      className={`response-drawer ${isActive ? "active" : ""}`}
      id="response-drawer"
    >
      <div className="app-title">GEMLANG-1</div>
      <div
        className="drawer-handle"
        onClick={onClose}
        style={{ display: "none" }}
      ></div>
      <div className="scroll-hint-wrap">
        <div className="chat-panel" ref={panelRef}>
        {!hasData ? (
          <div className="initial-placeholder">
            {placeholderText || "Select languages, push to talk"}
          </div>
        ) : (
          <>
            <div className={`chat-row chat-row-${sourceSide}`}>
              <div className={`chat-bubble bubble-${sourceSide}${sourceWorking ? " bubble-working" : ""}`}>
                <div className="bubble-label">
                  {transcriptionSource || "LANG 1"}
                </div>
                <div
                  className="bubble-text"
                  lang={sourceLang?.code}
                  dir={sourceLang?.rtl ? "rtl" : "ltr"}
                >
                  {transcriptionText || "— listening —"}
                </div>
                {sourceWorking && (
                  <div className="working-bar" aria-hidden="true">
                    <div className="working-bar-fill" />
                  </div>
                )}
              </div>
              {awaitingApproval || isApproved ? (
                <button
                  className={`roundtrip-check ${isApproved ? "checked" : ""}`}
                  onClick={onApprove}
                  disabled={isApproved}
                  role="checkbox"
                  aria-checked={isApproved}
                  aria-label="Confirm this reads correctly, then speak the translation"
                >
                  {/* SVG rather than U+2713: this tick gates the whole
                      approval step, so it must not depend on a system font
                      being present. */}
                  {isApproved ? (
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M4 12.5l5.5 5.5L20 6.5" />
                    </svg>
                  ) : null}
                </button>
              ) : null}
              {canCancel ? (
                <button
                  className="cancel-translation"
                  onClick={onCancel}
                  aria-label="Cancel this translation"
                  title="Cancel (Esc)"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              ) : null}
            </div>
            <div className={`chat-row chat-row-${targetSide}`}>
              <div
                className={`chat-bubble bubble-${targetSide} bubble-translation${targetWorking ? " bubble-working" : ""}`}
              >
                <div className="bubble-label">
                  {translationTarget || "LANG 2"}
                </div>
                <div
                  className="bubble-text"
                  lang={targetBubbleLang?.code}
                  dir={targetBubbleLang?.rtl ? "rtl" : "ltr"}
                >
                  {translationText || "— waiting —"}
                </div>
                {targetWorking && (
                  <div className="working-bar" aria-hidden="true">
                    <div className="working-bar-fill" />
                  </div>
                )}
              </div>
            </div>
            <div className="chat-meta">{metaText}</div>
          </>
        )}
        </div>
        {hasMore ? (
          <div className="scroll-hint" aria-hidden="true">
            ▾
          </div>
        ) : null}
      </div>
    </div>
  )
}
