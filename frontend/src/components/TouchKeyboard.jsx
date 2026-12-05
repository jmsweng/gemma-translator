import React from "react"
import PressButton from "./PressButton"

const LAYOUTS = {
  abc: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["SHIFT", "z", "x", "c", "v", "b", "n", "m", "DEL"],
    ["123", "SPACE", "CLR", "SUBMIT"],
  ],
  ABC: [
    ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
    ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
    ["SHIFT", "Z", "X", "C", "V", "B", "N", "M", "DEL"],
    ["123", "SPACE", "CLR", "SUBMIT"],
  ],
  123: [
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    ["-", "/", ":", ";", "(", ")", "$", "&", "@", "\""],
    ["#+= ", ".", ",", "?", "!", "'", "_", "+", "DEL"],
    ["ABC", "SPACE", "CLR", "SUBMIT"],
  ],
  sym: [
    ["[", "]", "{", "}", "#", "%", "^", "*", "=", "~"],
    ["\\", "|", "<", ">", "`", "'", "\"", ":", ";", "/"],
    ["123", "_", "-", "!", "?", ".", ",", "@", "DEL"],
    ["ABC", "SPACE", "CLR", "SUBMIT"],
  ],
}

export default function TouchKeyboard({
  value = "",
  onChange,
  onSubmit,
  submitLabel = "Join",
  submitDisabled = false,
  disabled = false,
}) {
  const [mode, setMode] = React.useState("abc")

  const rows = LAYOUTS[mode] || LAYOUTS.abc

  const handleKey = (key) => {
    if (disabled) return
    if (key === "SHIFT") {
      setMode((m) => (m === "ABC" ? "abc" : "ABC"))
      return
    }
    if (key === "123") {
      setMode("123")
      return
    }
    if (key === "#+= ") {
      setMode("sym")
      return
    }
    if (key === "ABC") {
      setMode("abc")
      return
    }
    if (key === "DEL") {
      onChange(value.slice(0, -1))
      return
    }
    if (key === "CLR") {
      onChange("")
      return
    }
    if (key === "SPACE") {
      onChange(value + " ")
      return
    }
    if (key === "SUBMIT") {
      if (!submitDisabled && onSubmit) onSubmit()
      return
    }
    onChange(value + key)
  }

  return (
    <div className="touch-kb" role="group" aria-label="On-screen keyboard">
      {rows.map((row, rIdx) => (
        <div
          key={rIdx}
          className={`touch-kb-row${row.length === 9 && rIdx === 1 ? " row-indent" : ""}`}
        >
          {row.map((key, kIdx) => {
            const isSubmit = key === "SUBMIT"
            const isSpace = key === "SPACE"
            const isAction =
              key === "SHIFT" ||
              key === "DEL" ||
              key === "123" ||
              key === "#+= " ||
              key === "ABC" ||
              key === "CLR"
            const isShiftActive = key === "SHIFT" && mode === "ABC"
            const label = isSubmit
              ? submitLabel
              : isSpace
                ? "SPACE"
                : key === "#+= "
                  ? "#+="
                  : key
            const keyDisabled = disabled || (isSubmit && submitDisabled)

            return (
              <PressButton
                key={`${rIdx}-${kIdx}-${key}`}
                type="button"
                className={[
                  "touch-kb-key",
                  isAction ? "key-fn" : "",
                  isSpace ? "key-space" : "",
                  isSubmit ? "key-submit" : "",
                  isShiftActive ? "active" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                disabled={keyDisabled}
                onClick={() => handleKey(key)}
              >
                {label}
              </PressButton>
            )
          })}
        </div>
      ))}
    </div>
  )
}
