"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_CHAIN_CONFIG,
  decodeUint256Hex,
  encodeAvailableAllotmentCall,
  encodeWithdrawAllCall,
  isValidEvmAddress,
} from "../lib/revenue/splitter";

function formatUsdc(microsBigInt) {
  const num = Number(microsBigInt || 0n) / 1_000_000;
  return `${num.toFixed(2)} USDC`;
}

export function SplitterClaimPanel({ channelId }) {
  const [destinationType, setDestinationType] = useState("splitter");
  const [address, setAddress] = useState("");
  const [chainId, setChainId] = useState(84532);
  const [tokenAddress, setTokenAddress] = useState(DEFAULT_CHAIN_CONFIG[84532].usdcAddress);
  const [walletAddress, setWalletAddress] = useState("");
  const [availableMicros, setAvailableMicros] = useState(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/revenue/splitter?channelId=${encodeURIComponent(channelId)}`)
      .then((r) => r.json())
      .then((json) => {
        if (!active || !json?.destination) return;
        const d = json.destination;
        setDestinationType(d.destinationType || "splitter");
        setAddress(d.address || "");
        setChainId(Number(d.chainId || 84532));
        setTokenAddress(
          d.tokenAddress || DEFAULT_CHAIN_CONFIG[Number(d.chainId || 84532)]?.usdcAddress || ""
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [channelId]);

  async function saveDestination(e) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg("");
    try {
      const res = await fetch("/api/revenue/splitter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channelId,
          destinationType,
          address,
          chainId: Number(chainId),
          tokenAddress,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatusMsg(json?.error || "Could not save payout destination.");
      } else {
        setStatusMsg(
          json.syncedToPayouts
            ? "Saved payout destination and synced with Streamy Payouts."
            : "Saved payout destination locally."
        );
      }
    } catch (err) {
      setStatusMsg(err?.message || "Failed to save destination.");
    } finally {
      setBusy(false);
    }
  }

  async function connectWallet() {
    if (typeof window === "undefined" || !window.ethereum) {
      setStatusMsg("No browser wallet detected. Connect via Privy or an EVM wallet extension.");
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      if (accounts?.[0]) {
        setWalletAddress(accounts[0]);
        setStatusMsg(`Connected wallet ${accounts[0].slice(0, 6)}...${accounts[0].slice(-4)}`);
      }
    } catch (err) {
      setStatusMsg(err?.message || "Wallet connection canceled.");
    }
  }

  async function checkClaimable() {
    if (!isValidEvmAddress(address) || !isValidEvmAddress(walletAddress)) {
      setStatusMsg("Enter a valid splitter address and connect your wallet first.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const cfg = DEFAULT_CHAIN_CONFIG[Number(chainId)] || DEFAULT_CHAIN_CONFIG[84532];
      const data = encodeAvailableAllotmentCall(walletAddress, tokenAddress || cfg.usdcAddress);
      const rpcRes = await fetch(cfg.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: address, data }, "latest"],
        }),
      });
      const rpcJson = await rpcRes.json();
      if (rpcJson?.error) {
        setStatusMsg(`RPC error: ${rpcJson.error.message}`);
      } else {
        const amt = decodeUint256Hex(rpcJson?.result);
        setAvailableMicros(amt);
        setStatusMsg(`On-chain claimable balance: ${formatUsdc(amt)}`);
      }
    } catch (err) {
      setStatusMsg(err?.message || "Failed to query splitter balance.");
    } finally {
      setBusy(false);
    }
  }

  async function withdrawOnChain() {
    if (typeof window === "undefined" || !window.ethereum) {
      setStatusMsg("Connect an EVM wallet (or Privy embedded wallet) to withdraw.");
      return;
    }
    if (!isValidEvmAddress(address) || !isValidEvmAddress(walletAddress)) {
      setStatusMsg("Valid splitter address and connected wallet required.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const cfg = DEFAULT_CHAIN_CONFIG[Number(chainId)] || DEFAULT_CHAIN_CONFIG[84532];
      const data = encodeWithdrawAllCall(walletAddress, tokenAddress || cfg.usdcAddress);
      const txHash = await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: walletAddress, to: address, data }],
      });
      setStatusMsg(`Withdrawal submitted: ${txHash}`);
    } catch (err) {
      setStatusMsg(err?.message || "Withdrawal transaction rejected.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: "1.5rem", paddingTop: "1.25rem", borderTop: "1px solid rgba(255,255,255,0.12)" }}>
      <h4 style={{ marginTop: 0 }}>On-chain Payout Destination &amp; MultiSplitter Claim</h4>
      <p style={{ opacity: 0.85, maxWidth: "62ch" }}>
        Route your 20% creator ad settlements to a solo wallet or a deployed{" "}
        <code>StreamyAdminSplitter</code> clone for automatic multi-collaborator splits. Android TV
        sticks stay read-only and never hold wallet keys.
      </p>

      <form onSubmit={saveDestination} className="grid" style={{ maxWidth: 520, gap: "0.6rem" }}>
        <label>
          Destination type
          <select
            value={destinationType}
            onChange={(e) => setDestinationType(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 4 }}
          >
            <option value="splitter">Collaborator MultiSplitter (StreamyAdminSplitter)</option>
            <option value="wallet">Solo EVM Wallet (EOA / Safe / Privy)</option>
          </select>
        </label>

        <label>
          Network
          <select
            value={chainId}
            onChange={(e) => {
              const nextId = Number(e.target.value);
              setChainId(nextId);
              setTokenAddress(DEFAULT_CHAIN_CONFIG[nextId]?.usdcAddress || "");
            }}
            style={{ display: "block", width: "100%", marginTop: 4 }}
          >
            <option value={84532}>Base Sepolia (Testnet — 84532)</option>
            <option value={8453}>Base Mainnet (8453)</option>
          </select>
        </label>

        <label>
          {destinationType === "splitter" ? "Splitter Contract Address" : "Recipient Wallet Address"}
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="0x..."
            required
            style={{ display: "block", width: "100%", marginTop: 4 }}
          />
        </label>

        <label>
          Payout Token (USDC)
          <input
            value={tokenAddress}
            onChange={(e) => setTokenAddress(e.target.value)}
            placeholder="0x..."
            style={{ display: "block", width: "100%", marginTop: 4 }}
          />
        </label>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.25rem" }}>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Save Payout Destination
          </button>
          <button className="btn btn-secondary" type="button" onClick={connectWallet} disabled={busy}>
            {walletAddress ? `Wallet: ${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}` : "Connect Wallet"}
          </button>
        </div>
      </form>

      {destinationType === "splitter" ? (
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.85rem", alignItems: "center" }}>
          <button className="btn btn-secondary" type="button" onClick={checkClaimable} disabled={busy}>
            Check On-Chain Allotment
          </button>
          <button className="btn btn-primary" type="button" onClick={withdrawOnChain} disabled={busy}>
            Withdraw Available USDC
          </button>
          {availableMicros !== null ? (
            <span style={{ fontWeight: 600 }}>Claimable: {formatUsdc(availableMicros)}</span>
          ) : null}
        </div>
      ) : null}

      {statusMsg ? <p style={{ marginTop: "0.75rem", fontSize: "0.9rem" }}>{statusMsg}</p> : null}
    </div>
  );
}
