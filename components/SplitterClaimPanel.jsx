"use client";

import { useEffect, useState } from "react";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  decodeUint256Hex,
  encodeAvailableAllotmentCall,
  encodeWithdrawAllCall,
  getBrowserSolanaRpcUrl,
  isValidEvmAddress,
  isValidSolanaAddress,
} from "../lib/revenue/splitter";

function formatUsdc(microsBigInt) {
  const num = Number(microsBigInt || 0n) / 1_000_000;
  return `${num.toFixed(2)} USDC`;
}

const IS_PROD = process.env.NODE_ENV === "production";
const DEFAULT_SOLANA_NETWORK = IS_PROD ? "mainnet-beta" : "devnet";
const DEFAULT_EVM_CHAIN_ID = IS_PROD ? 8453 : 84532;

export function SplitterClaimPanel({ channelId }) {
  const [chainFamily, setChainFamily] = useState("solana");
  const [solanaNetwork, setSolanaNetwork] = useState(DEFAULT_SOLANA_NETWORK);
  const [evmChainId, setEvmChainId] = useState(DEFAULT_EVM_CHAIN_ID);
  const [destinationType, setDestinationType] = useState("splitter");
  const [address, setAddress] = useState("");
  const [tokenAddress, setTokenAddress] = useState(
    SOLANA_NETWORK_CONFIG[DEFAULT_SOLANA_NETWORK].usdcMint,
  );
  const [panoramaSplitPoolId, setPanoramaSplitPoolId] = useState("");
  const [epochIndex, setEpochIndex] = useState("1");
  const [merkleProof, setMerkleProof] = useState(null);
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
        const fam = d.chainFamily === "evm" ? "evm" : "solana";
        setChainFamily(fam);
        setDestinationType(d.destinationType || "splitter");
        setAddress(d.address || "");
        setPanoramaSplitPoolId(d.panoramaSplitPoolId || "");
        if (fam === "solana") {
          const net = d.network === "mainnet-beta" ? "mainnet-beta" : "devnet";
          setSolanaNetwork(net);
          setTokenAddress(d.tokenAddress || SOLANA_NETWORK_CONFIG[net].usdcMint);
        } else {
          const cid = Number(d.chainId || 84532);
          setEvmChainId(cid);
          setTokenAddress(d.tokenAddress || EVM_CHAIN_CONFIG[cid]?.usdcAddress || "");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [channelId]);

  function handleChainFamilyChange(nextFamily) {
    setChainFamily(nextFamily);
    setWalletAddress("");
    setAvailableMicros(null);
    setStatusMsg("");
    if (nextFamily === "solana") {
      setTokenAddress(SOLANA_NETWORK_CONFIG[solanaNetwork].usdcMint);
    } else {
      setTokenAddress(EVM_CHAIN_CONFIG[evmChainId]?.usdcAddress || "");
    }
  }

  async function saveDestination(e) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg("");
    try {
      const payload =
        chainFamily === "solana"
          ? {
              channelId,
              chainFamily: "solana",
              network: solanaNetwork,
              destinationType,
              address,
              tokenAddress,
              panoramaSplitPoolId: panoramaSplitPoolId.trim(),
              splitterProgramId: SOLANA_NETWORK_CONFIG[solanaNetwork]?.panoramaSplitterProgramId || "",
            }
          : {
              channelId,
              chainFamily: "evm",
              chainId: Number(evmChainId),
              destinationType,
              address,
              tokenAddress,
            };

      const res = await fetch("/api/revenue/splitter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatusMsg(json?.error || "Could not save USDC payout destination.");
      } else {
        setStatusMsg(
          json.syncedToPayouts
            ? `Saved ${chainFamily === "solana" ? "Solana" : "EVM"} USDC destination and synced with Streamy Payouts.`
            : `Saved ${chainFamily === "solana" ? "Solana" : "EVM"} USDC destination locally.`
        );
      }
    } catch (err) {
      setStatusMsg(err?.message || "Failed to save destination.");
    } finally {
      setBusy(false);
    }
  }

  async function connectWallet() {
    setStatusMsg("");
    if (chainFamily === "solana") {
      const provider = typeof window !== "undefined" ? window.solana || window.phantom?.solana : null;
      if (!provider) {
        setStatusMsg("No Solana wallet detected. Connect Phantom/Backpack or use your embedded Streamy wallet.");
        return;
      }
      try {
        const resp = await provider.connect();
        const pubkey = resp?.publicKey?.toString() || provider.publicKey?.toString() || "";
        if (pubkey) {
          setWalletAddress(pubkey);
          setStatusMsg(`Connected Solana wallet ${pubkey.slice(0, 6)}...${pubkey.slice(-4)}`);
        }
      } catch (err) {
        setStatusMsg(err?.message || "Solana wallet connection canceled.");
      }
      return;
    }

    if (typeof window === "undefined" || !window.ethereum) {
      setStatusMsg("No EVM wallet detected. Connect MetaMask/Coinbase Wallet or use your embedded Streamy wallet.");
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      if (accounts?.[0]) {
        setWalletAddress(accounts[0]);
        setStatusMsg(`Connected EVM wallet ${accounts[0].slice(0, 6)}...${accounts[0].slice(-4)}`);
      }
    } catch (err) {
      setStatusMsg(err?.message || "EVM wallet connection canceled.");
    }
  }

  async function checkClaimable() {
    if (chainFamily === "solana") {
      if (!isValidSolanaAddress(address)) {
        setStatusMsg("Enter a valid Solana splitter PDA or vault address first.");
        return;
      }
      setBusy(true);
      setStatusMsg("");
      try {
        const cfg = SOLANA_NETWORK_CONFIG[solanaNetwork];
        const rpcRes = await fetch(getBrowserSolanaRpcUrl(solanaNetwork), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTokenAccountsByOwner",
            params: [address, { mint: tokenAddress || cfg.usdcMint }, { encoding: "jsonParsed" }],
          }),
        });
        const rpcJson = await rpcRes.json();
        if (!rpcRes.ok || rpcJson?.error) {
          setStatusMsg(rpcJson?.error?.message || "Failed to query Solana SPL USDC balance.");
          return;
        }
        const accounts = rpcJson?.result?.value || [];
        const totalMicros = accounts.reduce(
          (sum, acc) => sum + BigInt(acc?.account?.data?.parsed?.info?.tokenAmount?.amount || "0"),
          0n
        );
        setAvailableMicros(totalMicros);
        setStatusMsg(`Solana SPL USDC vault balance: ${formatUsdc(totalMicros)}`);
      } catch (err) {
        setStatusMsg(err?.message || "Failed to query Solana SPL USDC balance.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!isValidEvmAddress(address) || !isValidEvmAddress(walletAddress)) {
      setStatusMsg("Enter a valid EVM splitter address and connect your wallet first.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const cfg = EVM_CHAIN_CONFIG[Number(evmChainId)] || EVM_CHAIN_CONFIG[84532];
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
      setStatusMsg(err?.message || "Failed to query EVM splitter balance.");
    } finally {
      setBusy(false);
    }
  }

  async function withdrawEvmOnChain() {
    if (typeof window === "undefined" || !window.ethereum) {
      setStatusMsg("Connect an EVM wallet (or your embedded Streamy wallet) to withdraw USDC.");
      return;
    }
    if (!isValidEvmAddress(address) || !isValidEvmAddress(walletAddress)) {
      setStatusMsg("Valid EVM splitter address and connected wallet required.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const cfg = EVM_CHAIN_CONFIG[Number(evmChainId)] || EVM_CHAIN_CONFIG[84532];
      const data = encodeWithdrawAllCall(walletAddress, tokenAddress || cfg.usdcAddress);
      const txHash = await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: walletAddress, to: address, data }],
      });
      setStatusMsg(`EVM USDC withdrawal submitted: ${txHash}`);
    } catch (err) {
      setStatusMsg(err?.message || "Withdrawal transaction rejected.");
    } finally {
      setBusy(false);
    }
  }

  async function fetchPanoramaMerkleProof() {
    const targetWallet = walletAddress || address;
    if (!panoramaSplitPoolId.trim() || !isValidSolanaAddress(targetWallet)) {
      setStatusMsg("Enter a Panorama streamy_video Pool ID and connect/enter a Solana wallet first.");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    setMerkleProof(null);
    try {
      const qs = new URLSearchParams({
        poolId: panoramaSplitPoolId.trim(),
        epochIndex: String(Math.max(1, parseInt(epochIndex || "1", 10) || 1)),
        wallet: targetWallet.trim(),
      });
      const res = await fetch(`/api/revenue/panorama-splits?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setStatusMsg(json?.error || "Could not fetch Panorama Merkle proof.");
      } else {
        setMerkleProof(json.proof);
        setStatusMsg(`Loaded Panorama streamy_video Merkle proof for epoch #${json.proof?.epochIndex || epochIndex}.`);
      }
    } catch (err) {
      setStatusMsg(err?.message || "Failed to fetch Panorama Merkle proof.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: "1.5rem", paddingTop: "1.25rem", borderTop: "1px solid rgba(255,255,255,0.12)" }}>
      <h4 style={{ marginTop: 0 }}>Dual-Chain USDC Payout Destination &amp; Splitter Claim</h4>
      <p style={{ opacity: 0.85, maxWidth: "66ch" }}>
        Route your 20% creator ad settlements in <strong>USDC</strong> to either{" "}
        <strong>Solana (SPL USDC — native to Panorama Protocol)</strong> or{" "}
        <strong>Ethereum / Base (ERC20 USDC)</strong>. Android TV sticks stay read-only and never
        hold wallet keys.
      </p>

      <form onSubmit={saveDestination} className="grid" style={{ maxWidth: 540, gap: "0.6rem" }}>
        <label>
          Settlement Rail (USDC-only)
          <select
            value={chainFamily}
            onChange={(e) => handleChainFamilyChange(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 4 }}
          >
            <option value="solana">Solana (SPL USDC — native to Panorama)</option>
            <option value="evm">Ethereum / Base (ERC20 USDC)</option>
          </select>
        </label>

        {chainFamily === "solana" ? (
          <label>
            Solana Cluster
            <select
              value={solanaNetwork}
              onChange={(e) => {
                const net = e.target.value;
                setSolanaNetwork(net);
                setTokenAddress(SOLANA_NETWORK_CONFIG[net]?.usdcMint || "");
              }}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            >
              <option value="devnet">Solana Devnet (Testnet)</option>
              <option value="mainnet-beta">Solana Mainnet-Beta</option>
            </select>
          </label>
        ) : (
          <label>
            EVM Network
            <select
              value={evmChainId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setEvmChainId(nextId);
                setTokenAddress(EVM_CHAIN_CONFIG[nextId]?.usdcAddress || "");
              }}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            >
              <option value={1}>Ethereum Mainnet (1)</option>
              <option value={8453}>Base Mainnet (8453)</option>
              <option value={11155111}>Ethereum Sepolia (11155111)</option>
              <option value={84532}>Base Sepolia (84532)</option>
            </select>
          </label>
        )}

        <label>
          Destination type
          <select
            value={destinationType}
            onChange={(e) => setDestinationType(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 4 }}
          >
            <option value="splitter">
              {chainFamily === "solana"
                ? "Panorama Audited Splitter / streamy_video Pool (Solana)"
                : "Collaborator MultiSplitter (StreamyAdminSplitter)"}
            </option>
            <option value="wallet">
              {chainFamily === "solana"
                ? "Solo Solana Wallet (Phantom / Squads / Embedded)"
                : "Solo EVM Wallet (EOA / Safe / Embedded)"}
            </option>
          </select>
        </label>

        <label>
          {destinationType === "splitter"
            ? chainFamily === "solana"
              ? "Solana Splitter PDA Address"
              : "EVM Splitter Contract Address"
            : chainFamily === "solana"
              ? "Solana Recipient Wallet Address"
              : "EVM Recipient Wallet Address"}
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={chainFamily === "solana" ? "Base58 public key..." : "0x..."}
            required
            style={{ display: "block", width: "100%", marginTop: 4 }}
          />
        </label>

        <label>
          {chainFamily === "solana" ? "SPL USDC Mint" : "ERC20 USDC Contract"}
          <input
            value={tokenAddress}
            onChange={(e) => setTokenAddress(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 4 }}
          />
        </label>

        {chainFamily === "solana" ? (
          <>
            <p style={{ margin: 0, fontSize: "0.82rem", opacity: 0.8 }}>
              Audited Panorama Splitter Program (<code>{solanaNetwork}</code>):{" "}
              <code>{SOLANA_NETWORK_CONFIG[solanaNetwork]?.panoramaSplitterProgramId}</code>
            </p>
            <label>
              Panorama <code>streamy_video</code> Pool ID (optional — for Collaborator &amp; Clipper Merkle splits)
              <input
                value={panoramaSplitPoolId}
                onChange={(e) => setPanoramaSplitPoolId(e.target.value)}
                placeholder="pool_..."
                style={{ display: "block", width: "100%", marginTop: 4 }}
              />
            </label>
          </>
        ) : null}

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.25rem" }}>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Save USDC Destination
          </button>
          <button className="btn btn-secondary" type="button" onClick={connectWallet} disabled={busy}>
            {walletAddress
              ? `Wallet: ${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`
              : chainFamily === "solana"
                ? "Connect Solana Wallet"
                : "Connect EVM Wallet"}
          </button>
        </div>
      </form>

      {destinationType === "splitter" ? (
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.85rem", alignItems: "center" }}>
          <button className="btn btn-secondary" type="button" onClick={checkClaimable} disabled={busy}>
            {chainFamily === "solana" ? "Check Solana USDC Vault" : "Check EVM USDC Allotment"}
          </button>
          {chainFamily === "solana" && panoramaSplitPoolId.trim() ? (
            <>
              <input
                type="number"
                min="1"
                value={epochIndex}
                onChange={(e) => setEpochIndex(e.target.value)}
                style={{ width: 76 }}
                aria-label="Panorama Epoch Index"
              />
              <button className="btn btn-primary" type="button" onClick={fetchPanoramaMerkleProof} disabled={busy}>
                Fetch Panorama Merkle Proof
              </button>
            </>
          ) : null}
          {chainFamily === "evm" ? (
            <button className="btn btn-primary" type="button" onClick={withdrawEvmOnChain} disabled={busy}>
              Withdraw Available USDC
            </button>
          ) : null}
          {availableMicros !== null ? (
            <span style={{ fontWeight: 600 }}>Balance: {formatUsdc(availableMicros)}</span>
          ) : null}
        </div>
      ) : null}

      {merkleProof ? (
        <pre style={{ marginTop: "0.75rem", fontSize: "0.8rem", overflowX: "auto", padding: "0.65rem", background: "rgba(0,0,0,0.28)", borderRadius: 6 }}>
          {JSON.stringify(merkleProof, null, 2)}
        </pre>
      ) : null}

      {statusMsg ? <p style={{ marginTop: "0.75rem", fontSize: "0.9rem" }}>{statusMsg}</p> : null}
    </div>
  );
}
