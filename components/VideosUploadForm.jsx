"use client";

import { useState } from "react";

export function VideosUploadForm({ channelSlug }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function publish(e) {
    e.preventDefault();
    setMsg("");
    if (!title.trim()) {
      setMsg("Title is required.");
      return;
    }
    if (!file) {
      setMsg("Choose a video file (.mp4, .webm, .mov, .mkv).");
      return;
    }
    setBusy(true);
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ filename: file.name, title: title.trim() }),
      });
      if (!signRes.ok) {
        const j = await signRes.json().catch(() => ({}));
        throw new Error(j.error || "Could not sign upload");
      }
      const sign = await signRes.json();
      const maxB = Number(sign.maxBytes || 0);
      if (maxB > 0 && file.size > maxB) {
        throw new Error(`File exceeds limit (${Math.round(maxB / (1024 * 1024))} MB).`);
      }

      let mediaUrl = sign.playbackUrl || "";

      if (sign.provider === "bunny-stream" && sign.tusEndpoint && sign.tusHeaders) {
        const createRes = await fetch(sign.tusEndpoint, {
          method: "POST",
          headers: {
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(file.size),
            ...sign.tusHeaders,
          },
        });
        if (!createRes.ok) {
          throw new Error(`Bunny Stream upload init failed (${createRes.status})`);
        }
        const location = createRes.headers.get("Location");
        if (!location) {
          throw new Error("Bunny Stream did not return a Tus upload Location");
        }
        const patchUrl = new URL(location, sign.tusEndpoint).toString();
        const patchRes = await fetch(patchUrl, {
          method: "PATCH",
          headers: {
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": "0",
            "Content-Type": "application/offset+octet-stream",
            ...sign.tusHeaders,
          },
          body: file,
        });
        if (!patchRes.ok) {
          throw new Error(`Bunny Stream upload failed (${patchRes.status})`);
        }
      } else if (sign.provider === "cloudflare-stream" && sign.uploadUrl) {
        const form = new FormData();
        form.append("file", file);
        const cfRes = await fetch(sign.uploadUrl, {
          method: "POST",
          body: form,
        });
        if (!cfRes.ok) {
          throw new Error(`Cloudflare Stream upload failed (${cfRes.status})`);
        }
      } else if (sign.provider === "cloudflare-r2" && sign.uploadUrl) {
        const r2Res = await fetch(sign.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type || "video/mp4" },
          body: file,
        });
        if (!r2Res.ok) {
          throw new Error(`Cloudflare R2 upload failed (${r2Res.status})`);
        }
      } else if (sign.provider === "vercel-blob" && sign.clientToken) {
        const { upload } = await import("@vercel/blob/client");
        const uploaded = await upload(sign.storageKey, file, {
          access: "public",
          token: sign.clientToken,
        });
        mediaUrl = uploaded.url;
      } else {
        throw new Error(
          sign.note ||
            "No video storage provider is configured (configure Bunny Stream, Cloudflare Stream/R2, or legacy Blob).",
        );
      }

      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "include",
        body: JSON.stringify({
          channelSlug,
          title: title.trim(),
          description: description.trim(),
          storageKey: sign.storageKey,
          blobUrl: mediaUrl,
        }),
      });
      if (!vRes.ok) {
        const j = await vRes.json().catch(() => ({}));
        throw new Error(j.error || "Publish failed");
      }
      const data = await vRes.json();
      window.location.href = `/watch/${data.videoId}`;
    } catch (err) {
      setMsg(err?.message || "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="grid" onSubmit={publish}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Video title" required />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Description"
        rows={4}
      />
      <input type="file" accept=".mp4,.webm,.mov,.mkv,video/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Uploading…" : "Upload & publish"}
      </button>
      {msg ? <p style={{ color: "#fca5a5" }}>{msg}</p> : null}
      <p style={{ opacity: 0.75, fontSize: "0.85rem" }}>
        Or paste an existing storage key / HLS or HTTPS URL (advanced):
      </p>
    </form>
  );
}
