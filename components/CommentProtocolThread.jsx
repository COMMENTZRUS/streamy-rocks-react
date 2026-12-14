"use client";

import { useEffect, useRef } from "react";

const DEFAULT_EMBED_ORIGIN =
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_ORIGIN || "https://www.commentprotocol.com";
const DEFAULT_DOMAIN =
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_DOMAIN || "streamytv.xyz";

/**
 * Mounts Comment Protocol's consolidated embed.js loader scoped per video URL (`data-url="auto"`).
 * Comments are batch-anchored to Solana via Memo Merkle commits and support DNS-verified domain sponsors.
 */
export function CommentProtocolThread({ videoId, domain = DEFAULT_DOMAIN, theme = "dark" }) {
  const containerRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    container.innerHTML = "";
    const mountId = `streamy-cp-mount-${String(videoId || "video").replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const mountEl = document.createElement("div");
    mountEl.id = mountId;
    container.appendChild(mountEl);

    const script = document.createElement("script");
    script.src = `${DEFAULT_EMBED_ORIGIN.replace(/\/+$/, "")}/embed.js`;
    script.async = true;
    script.setAttribute("data-domain", domain);
    script.setAttribute("data-url", "auto");
    script.setAttribute("data-theme", theme === "light" ? "light" : "dark");
    script.setAttribute("data-auto-resize", "true");
    script.setAttribute("data-target", `#${mountId}`);
    container.appendChild(script);

    return () => {
      container.innerHTML = "";
    };
  }, [videoId, domain, theme]);

  return (
    <section
      className="card"
      style={{ marginTop: "1.25rem" }}
      aria-label="Comment Protocol Video Discussion"
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "0.75rem", flexWrap: "wrap" }}>
        <h3 style={{ marginTop: 0, marginBottom: "0.35rem" }}>Community Discussion</h3>
        <span style={{ fontSize: "0.82rem", opacity: 0.78 }}>
          Powered by Comment Protocol · USDC Tip Jar · Page Prize Pools · Solana Memo Anchored
        </span>
      </div>
      <div ref={containerRef} />
    </section>
  );
}
