import React from "react"
import PressButton from "./PressButton"
import TouchKeyboard from "./TouchKeyboard"

function LockIcon() {
  return (
    <svg
      className="wifi-icon"
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="7" width="10" height="7" rx="1.2" />
      <path d="M5 7V5a3 3 0 0 1 6 0v2" />
    </svg>
  )
}

function SignalIcon({ signal = 0 }) {
  const bars = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1
  return (
    <svg
      className="wifi-icon"
      width="16"
      height="13"
      viewBox="0 0 16 13"
      fill="currentColor"
      aria-hidden="true"
    >
      {[1, 2, 3, 4].map((b) => (
        <rect
          key={b}
          x={(b - 1) * 4 + 1}
          y={13 - b * 3}
          width="2.5"
          height={b * 3}
          opacity={b <= bars ? 1 : 0.25}
        />
      ))}
    </svg>
  )
}

export default function WifiOverlay({
  isActive,
  onClose,
  onNetworkChanged = () => {},
}) {
  const [view, setView] = React.useState("list") // "list" | "detail" | "join" | "hidden"
  const [status, setStatus] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [selectedNet, setSelectedNet] = React.useState(null)
  const [password, setPassword] = React.useState("")
  const [showPassword, setShowPassword] = React.useState(true)
  const [hiddenSsid, setHiddenSsid] = React.useState("")
  const [hiddenField, setHiddenField] = React.useState("ssid") // "ssid" | "password"
  const [confirmForget, setConfirmForget] = React.useState(null)

  const fetchWifi = React.useCallback(async (rescan = false) => {
    setLoading(true)
    setError("")
    try {
      const res = await fetch(`/api/wifi${rescan ? "?rescan=1" : ""}`, {
        cache: "no-store",
      })
      const data = await res.json()
      setStatus(data)
      return data
    } catch {
      setError("Failed to read Wi-Fi status")
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (!isActive) {
      setView("list")
      setError("")
      setBusy(false)
      setSelectedNet(null)
      setPassword("")
      setHiddenSsid("")
      setHiddenField("ssid")
      setConfirmForget(null)
      return
    }
    let cancelled = false
    let retryTimer = null
    fetchWifi(true).then((data) => {
      if (
        !cancelled &&
        data &&
        data.available &&
        !data.wifi_blocked &&
        (!data.networks || data.networks.length === 0)
      ) {
        retryTimer = setTimeout(() => {
          if (!cancelled) fetchWifi(true)
        }, 2000)
      }
    })
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [isActive, fetchWifi])

  React.useEffect(() => {
    if (!confirmForget) return
    const t = setTimeout(() => setConfirmForget(null), 5000)
    return () => clearTimeout(t)
  }, [confirmForget])

  if (!isActive) return null

  const postWifi = async (body) => {
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/wifi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok || data.ok === false) {
        setError(data.error || "Wi-Fi request failed")
        return null
      }
      setStatus(data)
      onNetworkChanged()
      return data
    } catch {
      setError("Wi-Fi request failed")
      return null
    } finally {
      setBusy(false)
    }
  }

  const handleSelectNetwork = async (net) => {
    setError("")
    setConfirmForget(null)
    if (net.in_use || net.saved) {
      setSelectedNet(net)
      setView("detail")
      return
    }
    if (net.secured) {
      setSelectedNet(net)
      setPassword("")
      setShowPassword(true)
      setView("join")
      return
    }
    const ok = await postWifi({ action: "connect", ssid: net.ssid, password: "" })
    if (ok) {
      setView("list")
    }
  }

  const handleJoinSubmit = async () => {
    if (!selectedNet) return
    const ok = await postWifi({
      action: "connect",
      ssid: selectedNet.ssid,
      password,
    })
    if (ok) {
      setPassword("")
      setView("list")
    }
  }

  const handleHiddenSubmit = async () => {
    if (hiddenField === "ssid") {
      if (!hiddenSsid.trim()) return
      setHiddenField("password")
      return
    }
    const ssid = hiddenSsid.trim()
    if (!ssid) {
      setHiddenField("ssid")
      return
    }
    const ok = await postWifi({
      action: "connect",
      ssid,
      password,
      hidden: true,
    })
    if (ok) {
      setHiddenSsid("")
      setPassword("")
      setView("list")
    }
  }

  const handleForget = async (ssid) => {
    if (confirmForget !== ssid) {
      setConfirmForget(ssid)
      return
    }
    setConfirmForget(null)
    const ok = await postWifi({ action: "forget", ssid })
    if (ok) {
      setSelectedNet(null)
      setView("list")
    }
  }

  const handleDisconnect = async () => {
    const ok = await postWifi({ action: "disconnect" })
    if (ok) {
      setSelectedNet(null)
      setView("list")
    }
  }

  const handleConnectSaved = async () => {
    if (!selectedNet) return
    const ok = await postWifi({
      action: "connect",
      ssid: selectedNet.ssid,
      use_saved: true,
    })
    if (ok) {
      setSelectedNet(null)
      setView("list")
    }
  }

  const networks = status?.networks || []
  const savedOnly = status?.saved_only || []
  const currentNet = selectedNet
    ? networks.find((n) => n.ssid === selectedNet.ssid) || selectedNet
    : null

  return (
    <div className="wifi-overlay" role="dialog" aria-label="Wi-Fi Networks">
      {view === "list" && (
        <>
          <header className="wifi-header">
            <PressButton className="overlay-btn btn-sm" onClick={onClose}>
              ← Back
            </PressButton>
            <h2>Wi-Fi Networks</h2>
            <div className="wifi-header-actions">
              <PressButton
                className="overlay-btn btn-sm"
                disabled={loading || busy || status?.wifi_blocked === true}
                onClick={() => fetchWifi(true)}
              >
                {loading ? "Scanning..." : "Scan"}
              </PressButton>
              <PressButton
                className="overlay-close-btn"
                onClick={onClose}
                aria-label="Close Wi-Fi"
              >
                ✕
              </PressButton>
            </div>
          </header>

          <div className="wifi-status-bar">
            {status?.wifi_blocked
              ? "Wi-Fi is disabled (enable it in Settings)"
              : status?.current_ssid
                ? `Connected: ${status.current_ssid}${status.wifi_ip ? ` (${status.wifi_ip})` : ""}`
                : loading
                  ? "Scanning for networks..."
                  : "Not connected"}
          </div>

          {error && <div className="wifi-error">{error}</div>}

          <div className="wifi-list">
            {!status?.wifi_blocked && networks.length === 0 && !loading && (
              <div className="wifi-empty">No networks found. Tap Scan to retry.</div>
            )}

            {networks.map((net) => (
              <PressButton
                key={net.ssid}
                className={`wifi-row${net.in_use ? " connected" : ""}`}
                disabled={busy}
                onClick={() => handleSelectNetwork(net)}
              >
                <span className="wifi-row-main">
                  <span className="wifi-ssid">{net.ssid}</span>
                  {net.in_use && <span className="wifi-pill active">CONNECTED</span>}
                  {!net.in_use && net.saved && <span className="wifi-pill">SAVED</span>}
                </span>
                <span className="wifi-row-meta">
                  {net.secured && <LockIcon />}
                  <SignalIcon signal={net.signal} />
                  <span className="wifi-chevron">›</span>
                </span>
              </PressButton>
            ))}

            {!status?.wifi_blocked && (
              <PressButton
                className="wifi-row wifi-other-btn"
                disabled={busy}
                onClick={() => {
                  setError("")
                  setHiddenSsid("")
                  setPassword("")
                  setHiddenField("ssid")
                  setShowPassword(true)
                  setView("hidden")
                }}
              >
                <span className="wifi-row-main">+ Other Network...</span>
                <span className="wifi-chevron">›</span>
              </PressButton>
            )}

            {savedOnly.length > 0 && (
              <div className="wifi-saved-section">
                <div className="wifi-section-label">Saved (out of range)</div>
                {savedOnly.map((s) => (
                  <div key={s.ssid} className="wifi-saved-row">
                    <span className="wifi-ssid">{s.ssid}</span>
                    <PressButton
                      className={`overlay-btn btn-sm${confirmForget === s.ssid ? " confirming" : ""}`}
                      disabled={busy}
                      onClick={() => handleForget(s.ssid)}
                    >
                      {confirmForget === s.ssid ? "Confirm?" : "Forget"}
                    </PressButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {view === "detail" && currentNet && (
        <>
          <header className="wifi-header">
            <PressButton
              className="overlay-btn btn-sm"
              disabled={busy}
              onClick={() => {
                setError("")
                setConfirmForget(null)
                setView("list")
              }}
            >
              ← Back
            </PressButton>
            <h2>{currentNet.ssid}</h2>
            <PressButton
              className="overlay-close-btn"
              onClick={onClose}
              aria-label="Close Wi-Fi"
            >
              ✕
            </PressButton>
          </header>

          <div className="wifi-detail">
            <div className="wifi-detail-summary">
              <div>
                Status:{" "}
                <strong>
                  {currentNet.in_use ? "Connected" : currentNet.saved ? "Saved" : "Not connected"}
                </strong>
              </div>
              {typeof currentNet.signal === "number" && (
                <div>Signal: {currentNet.signal}%</div>
              )}
              <div>Security: {currentNet.security || "Open"}</div>
              {currentNet.in_use && status?.wifi_ip && (
                <div>IP Address: {status.wifi_ip}</div>
              )}
            </div>

            {error && <div className="wifi-error">{error}</div>}

            <div className="wifi-detail-actions">
              {currentNet.in_use ? (
                <PressButton
                  className="overlay-btn wifi-action-btn"
                  disabled={busy}
                  onClick={handleDisconnect}
                >
                  {busy ? "Working..." : "Disconnect"}
                </PressButton>
              ) : (
                <PressButton
                  className="overlay-btn wifi-action-btn"
                  disabled={busy}
                  onClick={handleConnectSaved}
                >
                  {busy ? "Connecting..." : "Connect"}
                </PressButton>
              )}

              {currentNet.secured && (
                <PressButton
                  className="overlay-btn wifi-action-btn"
                  disabled={busy}
                  onClick={() => {
                    setError("")
                    setPassword("")
                    setShowPassword(true)
                    setView("join")
                  }}
                >
                  Change Password
                </PressButton>
              )}

              <PressButton
                className={`overlay-btn wifi-action-btn${confirmForget === currentNet.ssid ? " confirming" : ""}`}
                disabled={busy}
                onClick={() => handleForget(currentNet.ssid)}
              >
                {confirmForget === currentNet.ssid ? "Confirm Forget?" : "Forget Network"}
              </PressButton>
            </div>
          </div>
        </>
      )}

      {view === "join" && currentNet && (
        <>
          <header className="wifi-header">
            <PressButton
              className="overlay-btn btn-sm"
              disabled={busy}
              onClick={() => {
                setError("")
                setView("list")
              }}
            >
              ← Back
            </PressButton>
            <h2>Join {currentNet.ssid}</h2>
            <PressButton
              className="overlay-close-btn"
              onClick={onClose}
              aria-label="Close Wi-Fi"
            >
              ✕
            </PressButton>
          </header>

          <div className="wifi-join-body">
            <div className="wifi-input-row">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                disabled={busy}
              />
              <PressButton
                className="overlay-btn btn-sm"
                onClick={() => setShowPassword((s) => !s)}
              >
                {showPassword ? "Hide" : "Show"}
              </PressButton>
            </div>
            {error && <div className="wifi-error">{error}</div>}
            <TouchKeyboard
              value={password}
              onChange={setPassword}
              onSubmit={handleJoinSubmit}
              submitLabel={busy ? "..." : "Join"}
              submitDisabled={busy || (currentNet.secured && password.length < 1)}
              disabled={busy}
            />
          </div>
        </>
      )}

      {view === "hidden" && (
        <>
          <header className="wifi-header">
            <PressButton
              className="overlay-btn btn-sm"
              disabled={busy}
              onClick={() => {
                setError("")
                setView("list")
              }}
            >
              ← Back
            </PressButton>
            <h2>Other Network</h2>
            <PressButton
              className="overlay-close-btn"
              onClick={onClose}
              aria-label="Close Wi-Fi"
            >
              ✕
            </PressButton>
          </header>

          <div className="wifi-join-body">
            <div className="wifi-hidden-fields">
              <button
                type="button"
                className={`wifi-field-btn${hiddenField === "ssid" ? " active" : ""}`}
                onClick={() => setHiddenField("ssid")}
              >
                <span className="wifi-field-label">SSID</span>
                <span className="wifi-field-val">{hiddenSsid || "Tap to enter"}</span>
              </button>
              <button
                type="button"
                className={`wifi-field-btn${hiddenField === "password" ? " active" : ""}`}
                onClick={() => setHiddenField("password")}
              >
                <span className="wifi-field-label">Pass</span>
                <span className="wifi-field-val">
                  {password
                    ? showPassword
                      ? password
                      : "•".repeat(password.length)
                    : "Optional"}
                </span>
              </button>
              <PressButton
                className="overlay-btn btn-sm"
                onClick={() => setShowPassword((s) => !s)}
              >
                {showPassword ? "Hide" : "Show"}
              </PressButton>
            </div>
            {error && <div className="wifi-error">{error}</div>}
            <TouchKeyboard
              value={hiddenField === "ssid" ? hiddenSsid : password}
              onChange={hiddenField === "ssid" ? setHiddenSsid : setPassword}
              onSubmit={handleHiddenSubmit}
              submitLabel={
                busy ? "..." : hiddenField === "ssid" ? "Next" : "Join"
              }
              submitDisabled={busy || !hiddenSsid.trim()}
              disabled={busy}
            />
          </div>
        </>
      )}
    </div>
  )
}
