"use client";

import { useEffect, useState } from "react";

export function ActivateDevicePanel({ initialCode = "" }) {
  const [userCode, setUserCode] = useState(initialCode);
  const [devices, setDevices] = useState([]);
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/devices/activate")
      .then((r) => r.json())
      .then((json) => {
        if (Array.isArray(json?.devices)) setDevices(json.devices);
      })
      .catch(() => {});
  }, []);

  async function submitActivation(e) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch("/api/devices/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userCode }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatusMsg(json?.error || "Could not activate TV device.");
      } else {
        setStatusMsg(`Paired ${json.device?.deviceName || "Streamy Stick"} (${json.device?.deviceId})!`);
        setUserCode("");
        if (json.device?.deviceId && typeof window !== "undefined") {
          window.localStorage.setItem("streamy_last_tv_device_id", json.device.deviceId);
        }
        setDevices((prev) => [json.device, ...prev.filter((d) => d.deviceId !== json.device.deviceId)]);
      }
    } catch (err) {
      setStatusMsg(err?.message || "Activation request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ maxWidth: 520, margin: "2rem auto" }}>
      <h1 style={{ marginTop: 0 }}>Activate Your Streamy TV Stick</h1>
      <p style={{ opacity: 0.88 }}>
        Enter the 6-character code displayed on your television screen to link your account, sync
        Continue Watching, and enable Cast-from-Phone.
      </p>

      <form onSubmit={submitActivation} className="grid" style={{ gap: "0.75rem", marginTop: "1rem" }}>
        <label>
          TV Activation Code
          <input
            value={userCode}
            onChange={(e) => setUserCode(e.target.value.toUpperCase())}
            placeholder="ABC-234"
            maxLength={12}
            required
            style={{
              display: "block",
              width: "100%",
              marginTop: 6,
              fontSize: "1.4rem",
              letterSpacing: "0.15em",
              textTransform: "uppercase",
            }}
          />
        </label>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Activating..." : "Link Streamy TV"}
        </button>
      </form>

      {statusMsg ? <p style={{ marginTop: "1rem", fontWeight: 600 }}>{statusMsg}</p> : null}

      {devices.length > 0 ? (
        <div style={{ marginTop: "1.5rem", paddingTop: "1rem", borderTop: "1px solid rgba(255,255,255,0.12)" }}>
          <h3 style={{ marginTop: 0 }}>Paired TV Devices</h3>
          <ul>
            {devices.map((d) => (
              <li key={d.deviceId}>
                <strong>{d.deviceName || "Streamy Stick"}</strong> — <code>{d.deviceId}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
