"use client";

import { useEffect, useRef, useState } from "react";

function isHlsSource(url) {
  return /\.m3u8(\?.*)?$/i.test(String(url || "").trim());
}

export function WatchPlayer({ videoId, channelId, title, src }) {
  const videoRef = useRef(null);
  const [adState, setAdState] = useState("idle");
  const [status, setStatus] = useState("");
  const [slotInfo, setSlotInfo] = useState(null);
  const [playbackMode, setPlaybackMode] = useState(() => (isHlsSource(src) ? "hls" : "progressive"));

  const isHls = isHlsSource(src);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !src) return;

    if (!isHls) {
      setPlaybackMode("progressive");
      return;
    }

    const canPlayNativeHls =
      Boolean(videoEl.canPlayType("application/vnd.apple.mpegurl")) ||
      Boolean(videoEl.canPlayType("application/x-mpegURL"));

    if (canPlayNativeHls) {
      if (videoEl.src !== src) {
        videoEl.src = src;
      }
      setPlaybackMode("hls-native");
      return;
    }

    // Optional browser-injected hls.js instance (when available on desktop Chrome/Firefox/Edge)
    const HlsCtor = typeof window !== "undefined" ? window.Hls : null;
    if (HlsCtor && typeof HlsCtor.isSupported === "function" && HlsCtor.isSupported()) {
      const hls = new HlsCtor({ enableWorker: true });
      hls.loadSource(src);
      hls.attachMedia(videoEl);
      setPlaybackMode("hls-js");
      return () => {
        try {
          hls.destroy();
        } catch {
          // Ignore teardown errors
        }
      };
    }

    setPlaybackMode("hls-fallback");
  }, [src, isHls]);

  const hit = async (eventType) => {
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
      await hit("impression");
      setAdState("served");
    } catch (e) {
      setAdState("idle");
      setStatus(e?.message || "Could not request ad slot");
    }
  };

  const complete = async () => {
    await hit("complete");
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
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
        <h1 style={{ margin: 0 }}>{title}</h1>
        {isHls ? (
          <span
            style={{
              fontSize: "0.75rem",
              padding: "0.2rem 0.55rem",
              borderRadius: 999,
              background: "rgba(56, 189, 248, 0.18)",
              color: "#7dd3fc",
            }}
          >
            HLS ABR ({playbackMode})
          </span>
        ) : null}
      </div>
      {!src ? (
        <p style={{ color: "#fca5a5" }}>
          No playable URL is stored for this video yet. Re-publish with Bunny Stream, Cloudflare Stream/R2, or a public HTTPS URL.
        </p>
      ) : (
        <video
          ref={videoRef}
          controls
          playsInline
          src={isHls ? undefined : src}
          style={{ width: "100%", borderRadius: 12, background: "#000" }}
        >
          {isHls ? <source src={src} type="application/x-mpegURL" /> : null}
        </video>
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
