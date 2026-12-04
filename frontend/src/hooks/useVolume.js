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

import { useCallback, useEffect, useState } from "react"

// Shared system volume state backed by /api/volume so the top-left main UI
// controls and Developer Settings stay in sync.
export function useVolume(reachable = true) {
  const [volume, setVolume] = useState(null)
  const [volumeMax, setVolumeMax] = useState(100)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/volume", { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      if (typeof data.volume === "number") setVolume(data.volume)
      if (typeof data.max === "number") setVolumeMax(data.max)
    } catch {
      // Backend starting or unreachable.
    }
  }, [])

  useEffect(() => {
    if (reachable) {
      refresh()
    }
  }, [reachable, refresh])

  const changeVolume = useCallback(async (action) => {
    try {
      const res = await fetch("/api/volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) return
      const data = await res.json()
      if (typeof data.volume === "number") setVolume(data.volume)
      if (typeof data.max === "number") setVolumeMax(data.max)
    } catch {
      // Ignore transient errors.
    }
  }, [])

  return { volume, volumeMax, changeVolume, refresh }
}
