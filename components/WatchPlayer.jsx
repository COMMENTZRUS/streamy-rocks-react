"use client";

import { useState } from "react";

export function WatchPlayer({ videoId, channelId, title, src }) {
  const [adState, setAdState] = useState("idle");
  const [status, setStatus] = useState("");
  const [slotInfo, setSlotInfo] = useState(null);

  const hit = async (eventType, revenueMicros) => {
    await fetch("/api/ad-events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": `${videoId}:${eventType}:${Date.now()}`,
      },
      body: JSON.stringify({
        videoId,
        channelId,
        eventType,
        revenueMicros,
        viewerSession: `viewer_${crypto.randomUUID()}`,
      }),
    });
  };

  const requestAd = async () => {
    setAdState("requesting");
    setStatus("");
    try {
      const res = await fetch("/api/ads/request-slot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId, channelId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Slot request failed");
      }
      setSlotInfo(data.slot || null);
      await hit("impression", 150000);
      setAdState("served");
    } catch (e) {
      setAdState("idle");
      setStatus(e?.message || "Could not request ad slot");
    }
  };

  const complete = async () => {
    await hit("complete", 300000);
    setAdState("completed");
  };

  const curate = async (action) => {
    const res = await fetch("/api/channel-items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoId, action }),
    });
    setStatus(res.ok ? `${action}d to your channel` : `Could not ${action} this video`);
  };

  const report = async () => {
    const reason = window.prompt("Reason for report (min 3 chars)", "policy concern");
    if (!reason || reason.length < 3) return;
    const res = await fetch("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetType: "video", targetId: videoId, reason }),
    });
    setStatus(res.ok ? "Report submitted. Thank you." : "Report could not be submitted.");
  };

  return (
    <section className="card grid">
      <h1 style={{ marginTop: 0 }}>{title}</h1>
      {!src ? (
        <p style={{ color: "#fca5a5" }}>
          No playable URL is stored for this video yet. Re-publish with a Blob upload or HTTPS URL.
        </p>
      ) : (
        <video controls src={src} style={{ width: "100%", borderRadius: 12, background: "#000" }} />
      )}
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        <button className="btn btn-secondary" type="button" onClick={requestAd} disabled={adState === "requesting"}>
          Request Panorama Ad Slot
        </button>
        <button className="btn btn-primary" type="button" onClick={complete}>
          Mark Ad Completion
        </button>
        <button className="btn btn-secondary" type="button" onClick={() => curate("save")}>
          Save to My Channel
        </button>
        <button className="btn btn-secondary" type="button" onClick={() => curate("like")}>
          Like (Add to Channel)
        </button>
        <button className="btn btn-secondary" type="button" onClick={report}>
          Report video
        </button>
      </div>
      <p>Ad state: {adState}</p>
      {slotInfo ? (
        <pre style={{ fontSize: "0.8rem", opacity: 0.85, overflow: "auto" }}>{JSON.stringify(slotInfo, null, 2)}</pre>
      ) : null}
      {status ? <p>{status}</p> : null}
    </section>
  );
}
