"use client";

import { useState } from "react";

export function CastToTvButton({ videoId, title, uri }) {
  const [deviceId, setDeviceId] = useState(() => {
    if (typeof window === "undefined") return "";
    return window.localStorage.getItem("streamy_last_tv_device_id") || "";
  });
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendCast(e) {
    e.preventDefault();
    if (!deviceId.trim()) {
      setStatus("Enter your paired Streamy Stick Device ID (or pair at /activate).");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem("streamy_last_tv_device_id", deviceId.trim());
      }
      const res = await fetch("/api/devices/cast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: deviceId.trim(),
          videoId,
          title,
          uri,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatus(json?.error || "Cast request failed.");
      } else {
        setStatus(`Casting "${title}" to ${deviceId.trim()}!`);
      }
    } catch (err) {
      setStatus(err?.message || "Failed to cast video.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: "1rem" }}>
      <button className="btn btn-secondary" type="button" onClick={() => setOpen((v) => !v)}>
        {open ? "Hide Cast to TV" : "Cast to Streamy TV"}
      </button>
      {open ? (
        <form onSubmit={sendCast} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.65rem" }}>
          <input
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            placeholder="Paired TV Device ID (e.g. stick-...)"
            required
          />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "Sending..." : "Play on TV"}
          </button>
          <a className="btn btn-secondary" href="/activate">
            Pair a TV
          </a>
        </form>
      ) : null}
      {status ? <p style={{ marginTop: "0.5rem", fontSize: "0.9rem" }}>{status}</p> : null}
    </div>
  );
}
