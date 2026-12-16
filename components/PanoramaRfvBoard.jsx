"use client";

import { useEffect, useState } from "react";

export function PanoramaRfvBoard({ channelSlug }) {
  const [requests, setRequests] = useState([]);
  const [selectedRfvId, setSelectedRfvId] = useState("");
  const [creatorHandle, setCreatorHandle] = useState(channelSlug ? `@${channelSlug}` : "");
  const [videoUrl, setVideoUrl] = useState("");
  const [payoutWallet, setPayoutWallet] = useState("");
  const [pitchNote, setPitchNote] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/rfv")
      .then((r) => r.json())
      .then((json) => {
        if (!active || !Array.isArray(json?.requests)) return;
        setRequests(json.requests);
        if (json.requests[0]?.id) setSelectedRfvId(json.requests[0].id);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function submitPitch(e) {
    e.preventDefault();
    if (!selectedRfvId) return;
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch("/api/rfv", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rfvId: selectedRfvId,
          creatorHandle,
          videoUrl,
          payoutWallet,
          pitchNote,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatusMsg(json?.error || "Could not submit RFV pitch.");
      } else {
        setStatusMsg(`Submitted video pitch (${json.submission?.id || "ok"}) to Panorama RFV Board.`);
        setVideoUrl("");
        setPitchNote("");
      }
    } catch (err) {
      setStatusMsg(err?.message || "RFV submission failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: "1rem", paddingTop: "1rem", borderTop: "1px solid rgba(255,255,255,0.12)" }}>
      <h4 style={{ marginTop: 0 }}>Panorama UGC Request for Video (RFV) Board</h4>
      <p style={{ opacity: 0.85, maxWidth: "66ch" }}>
        Browse open brand briefs from Panorama Protocol and pitch your Streamy videos for direct USDC bounties
        and ongoing rev-share splits.
      </p>

      {requests.length === 0 ? (
        <p style={{ opacity: 0.75 }}>No open RFV briefs available right now.</p>
      ) : (
        <form onSubmit={submitPitch} className="grid" style={{ maxWidth: 560, gap: "0.6rem" }}>
          <label>
            Brand Brief
            <select
              value={selectedRfvId}
              onChange={(e) => setSelectedRfvId(e.target.value)}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            >
              {requests.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.brandName}: {r.title} (${r.bountyUsd} USDC{r.revShareBps ? ` + ${(r.revShareBps / 100).toFixed(1)}% rev-share` : ""})
                </option>
              ))}
            </select>
          </label>

          <label>
            Creator Handle
            <input
              value={creatorHandle}
              onChange={(e) => setCreatorHandle(e.target.value)}
              placeholder="@yourchannel"
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>

          <label>
            Streamy Watch / Video URL (<code>https://</code>)
            <input
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="https://streamy.rocks/watch/..."
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>

          <label>
            Solana USDC Payout Wallet (optional)
            <input
              value={payoutWallet}
              onChange={(e) => setPayoutWallet(e.target.value)}
              placeholder="Base58 Solana wallet..."
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>

          <label>
            Pitch Note
            <input
              value={pitchNote}
              onChange={(e) => setPitchNote(e.target.value)}
              placeholder="Short description of your cut..."
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>

          <div>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "Submitting..." : "Submit Video Pitch"}
            </button>
          </div>
        </form>
      )}

      {statusMsg ? <p style={{ marginTop: "0.75rem", fontSize: "0.9rem" }}>{statusMsg}</p> : null}
    </div>
  );
}
