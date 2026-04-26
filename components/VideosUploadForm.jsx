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
        body: JSON.stringify({ filename: file.name }),
      });
      if (!signRes.ok) {
        const j = await signRes.json().catch(() => ({}));
        throw new Error(j.error || "Could not sign upload");
      }
      const sign = await signRes.json();
      if (sign.provider !== "vercel-blob" || !sign.clientToken) {
        throw new Error(sign.note || "Blob is not configured for this deployment.");
      }
      const maxB = Number(sign.maxBytes || 0);
      if (maxB > 0 && file.size > maxB) {
        throw new Error(`File exceeds limit (${Math.round(maxB / (1024 * 1024))} MB).`);
      }
      const { upload } = await import("@vercel/blob/client");
      const uploaded = await upload(sign.storageKey, file, {
        access: "public",
        token: sign.clientToken,
      });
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
          blobUrl: uploaded.url,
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
        Or paste an existing storage key / URL (advanced):
      </p>
    </form>
  );
}
