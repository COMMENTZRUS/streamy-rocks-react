"use client";

import { useEffect, useRef, useState } from "react";
import {
  computeTargetHashAsync,
  normalizeUrlTarget,
  validateCustomIndexerOrigin,
} from "@commentzrus/protocol-sdk/browser";

const FALLBACK_EMBED_ORIGIN = "https://www.commentprotocol.com";
const DEFAULT_EMBED_ORIGIN =
  validateCustomIndexerOrigin(
    process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_ORIGIN || FALLBACK_EMBED_ORIGIN,
    { allowDevLocalhost: process.env.NODE_ENV !== "production" },
  ) || FALLBACK_EMBED_ORIGIN;
const DEFAULT_DOMAIN =
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_DOMAIN || "streamy.rocks";
const EMBED_SRI_INTEGRITY = String(
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_EMBED_SRI || "",
).trim();

function buildCanonicalThreadUrl(videoId, domain) {
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      return normalizeUrlTarget(window.location.href);
    } catch {
      // Fall back to deterministic domain + watch path below.
    }
  }
  const cleanDomain = String(domain || DEFAULT_DOMAIN)
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  return normalizeUrlTarget(
    `https://${cleanDomain}/watch/${encodeURIComponent(String(videoId || "video").trim())}`,
  );
}

/**
 * Mounts Comment Protocol's consolidated embed.js loader with SDK-validated origin,
 * canonical target URL normalization, optional SRI enforcement, and `@commentzrus/protocol-sdk/browser`
 * target hash derivation. Comments are batch-anchored to Solana via Memo Merkle commits.
 */
export function CommentProtocolThread({ videoId, domain = DEFAULT_DOMAIN, theme = "dark" }) {
  const containerRef = useRef(null);
  const [targetHash, setTargetHash] = useState("");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    let cancelled = false;
    container.replaceChildren();

    const safeOrigin =
      validateCustomIndexerOrigin(DEFAULT_EMBED_ORIGIN, {
        allowDevLocalhost: process.env.NODE_ENV !== "production",
      }) || FALLBACK_EMBED_ORIGIN;

    const mountId = `streamy-cp-mount-${String(videoId || "video").replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const mountEl = document.createElement("div");
    mountEl.id = mountId;
    container.appendChild(mountEl);

    const canonicalUrl = buildCanonicalThreadUrl(videoId, domain);
    const script = document.createElement("script");
    script.src = `${safeOrigin.replace(/\/+$/, "")}/embed.js`;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.referrerPolicy = "strict-origin-when-cross-origin";
    if (EMBED_SRI_INTEGRITY && /^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(EMBED_SRI_INTEGRITY)) {
      script.integrity = EMBED_SRI_INTEGRITY;
    }
    script.setAttribute("data-domain", String(domain || DEFAULT_DOMAIN).slice(0, 128));
    script.setAttribute("data-url", canonicalUrl || "auto");
    script.setAttribute("data-theme", theme === "light" ? "light" : "dark");
    script.setAttribute("data-auto-resize", "true");
    script.setAttribute("data-target", `#${mountId}`);

    computeTargetHashAsync("url", canonicalUrl)
      .then((hash) => {
        if (cancelled) return;
        setTargetHash(hash);
        script.setAttribute("data-target-hash", hash);
        container.appendChild(script);
      })
      .catch(() => {
        if (cancelled) return;
        container.appendChild(script);
      });

    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [videoId, domain, theme]);

  return (
    <section
      className="card"
      style={{ marginTop: "1.25rem" }}
      aria-label="Comment Protocol Video Discussion"
      data-target-hash={targetHash || undefined}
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
