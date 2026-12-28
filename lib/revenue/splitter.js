import {
  PANORAMA_MARKET_PROGRAM_ID,
  isValidSolanaAddress as isSdkValidSolanaAddress,
} from "@commentzrus/protocol-sdk/browser";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SOLANA_SYSTEM_PROGRAM = "11111111111111111111111111111111";

export const PANORAMA_PROGRAM_IDS = {
  "mainnet-beta": {
    market: "ANaRsxFPsw6CSfsHw9iAb9qa85fCswDwy2gntK5qEpzA",
    splitter: "BraVN2Vj4poPhZubdhdfdh9WykVZKuwXz4pHFboAjkXZ",
  },
  devnet: {
    market: PANORAMA_MARKET_PROGRAM_ID,
    splitter: "E9q52F6RRPGMb4yatWW1AzyNEiMuB9FhMpDcWvwrQuJf",
  },
};

const EXECUTABLE_SOLANA_PROGRAM_IDS = new Set([
  SOLANA_SYSTEM_PROGRAM,
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
  "BPFLoaderUpgradeab1e11111111111111111111111",
  PANORAMA_PROGRAM_IDS["mainnet-beta"].market,
  PANORAMA_PROGRAM_IDS["mainnet-beta"].splitter,
  PANORAMA_PROGRAM_IDS.devnet.market,
  PANORAMA_PROGRAM_IDS.devnet.splitter,
]);

export const SPLITTER_SELECTORS = {
  availableAllotment: "0xaf8380b0", // availableAllotment(address,address)
  withdrawAll: "0x09cae2c8", // withdrawAll(address,address)
  totalShares: "0x3a98ef39", // totalShares()
  shares: "0xce7c2ac2", // shares(address)
  nonces: "0x7ecebe00", // nonces(address)
  owner: "0x8da5cb5b", // owner()
};

export const DEFAULT_EVM_RPC_URLS = {
  1: "https://eth.llamarpc.com",
  11155111: "https://rpc.sepolia.org",
  8453: "https://mainnet.base.org",
  84532: "https://sepolia.base.org",
};

function sanitizeRpcUrl(candidate, fallback) {
  const raw = String(candidate || "").trim();
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // Fall back to safe default
  }
  return fallback;
}

const STATIC_PUBLIC_EVM_RPCS = {
  1: process.env.NEXT_PUBLIC_ETH_RPC_URL,
  11155111: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL,
  8453: process.env.NEXT_PUBLIC_BASE_RPC_URL,
  84532: process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL,
};

export function getEvmRpcUrl(chainId, env = typeof process !== "undefined" ? process.env : {}) {
  const cid = Number(chainId);
  const fallback = DEFAULT_EVM_RPC_URLS[cid];
  if (!fallback) return "";
  const isDefaultProcessEnv = typeof process !== "undefined" && env === process.env;
  const envMap = {
    1: env?.NEXT_PUBLIC_ETH_RPC_URL || env?.ETH_RPC_URL || (isDefaultProcessEnv ? STATIC_PUBLIC_EVM_RPCS[1] : ""),
    11155111:
      env?.NEXT_PUBLIC_SEPOLIA_RPC_URL ||
      env?.SEPOLIA_RPC_URL ||
      (isDefaultProcessEnv ? STATIC_PUBLIC_EVM_RPCS[11155111] : ""),
    8453:
      env?.NEXT_PUBLIC_BASE_RPC_URL ||
      env?.BASE_RPC_URL ||
      (isDefaultProcessEnv ? STATIC_PUBLIC_EVM_RPCS[8453] : ""),
    84532:
      env?.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL ||
      env?.BASE_SEPOLIA_RPC_URL ||
      (isDefaultProcessEnv ? STATIC_PUBLIC_EVM_RPCS[84532] : ""),
  };
  return sanitizeRpcUrl(envMap[cid], fallback);
}

export function getEvmChainConfig(env = typeof process !== "undefined" ? process.env : {}) {
  return {
    1: {
      name: "Ethereum Mainnet",
      network: "ethereum",
      rpcUrl: getEvmRpcUrl(1, env),
      usdcAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      explorerBaseUrl: "https://etherscan.io",
    },
    11155111: {
      name: "Ethereum Sepolia",
      network: "sepolia",
      rpcUrl: getEvmRpcUrl(11155111, env),
      usdcAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
      explorerBaseUrl: "https://sepolia.etherscan.io",
    },
    8453: {
      name: "Base Mainnet",
      network: "base",
      rpcUrl: getEvmRpcUrl(8453, env),
      usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      explorerBaseUrl: "https://basescan.org",
    },
    84532: {
      name: "Base Sepolia",
      network: "base-sepolia",
      rpcUrl: getEvmRpcUrl(84532, env),
      usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      explorerBaseUrl: "https://sepolia.basescan.org",
    },
  };
}

export const EVM_CHAIN_CONFIG = getEvmChainConfig();

export const SOLANA_RPC_PROXY_PATH = "/api/solana/rpc";

/**
 * Browser-safe Solana JSON-RPC endpoint routed through Streamy's server-side proxy
 * (`/api/solana/rpc`), which prioritizes server-side `SOLANA_RPC_URL` (Helius)
 * without exposing API keys or triggering public RPC 403/429 errors in browsers.
 */
export function getBrowserSolanaRpcUrl(network = "mainnet-beta") {
  const cluster = String(network || "").trim().toLowerCase() === "devnet" ? "devnet" : "mainnet-beta";
  return `${SOLANA_RPC_PROXY_PATH}?network=${encodeURIComponent(cluster)}`;
}

export const SOLANA_NETWORK_CONFIG = {
  "mainnet-beta": {
    name: "Solana Mainnet",
    network: "mainnet-beta",
    // Non-browser / explorer fallback only — browsers should use `getBrowserSolanaRpcUrl("mainnet-beta")`
    rpcUrl: "https://api.mainnet-beta.solana.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    panoramaMarketProgramId: PANORAMA_PROGRAM_IDS["mainnet-beta"].market,
    panoramaSplitterProgramId: PANORAMA_PROGRAM_IDS["mainnet-beta"].splitter,
    explorerBaseUrl: "https://explorer.solana.com",
  },
  devnet: {
    name: "Solana Devnet",
    network: "devnet",
    // Non-browser / explorer fallback only — browsers should use `getBrowserSolanaRpcUrl("devnet")`
    rpcUrl: "https://api.devnet.solana.com",
    usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    panoramaMarketProgramId: PANORAMA_PROGRAM_IDS.devnet.market,
    panoramaSplitterProgramId: PANORAMA_PROGRAM_IDS.devnet.splitter,
    explorerBaseUrl: "https://explorer.solana.com?cluster=devnet",
  },
};

export const DEFAULT_CHAIN_CONFIG = EVM_CHAIN_CONFIG;

export function isValidEvmAddress(addr) {
  const s = String(addr || "").trim();
  return EVM_ADDRESS_RE.test(s) && s.toLowerCase() !== ZERO_ADDRESS;
}

export function isValidSolanaAddress(addr) {
  const s = String(addr || "").trim();
  return s !== SOLANA_SYSTEM_PROGRAM && isSdkValidSolanaAddress(s);
}

export function isClaimableSolanaWallet(addr) {
  const s = String(addr || "").trim();
  return isValidSolanaAddress(s) && !EXECUTABLE_SOLANA_PROGRAM_IDS.has(s);
}

export function isValidAddressForFamily(chainFamily, addr) {
  return chainFamily === "solana" ? isClaimableSolanaWallet(addr) : isValidEvmAddress(addr);
}

function padAddress(addr) {
  return String(addr).trim().toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

export function encodeAvailableAllotmentCall(shareholder, tokenAddress) {
  if (!isValidEvmAddress(shareholder)) throw new Error("Invalid shareholder address");
  const token = tokenAddress ? padAddress(tokenAddress) : "0".repeat(64);
  return `${SPLITTER_SELECTORS.availableAllotment}${padAddress(shareholder)}${token}`;
}

export function encodeWithdrawAllCall(shareholder, tokenAddress) {
  if (!isValidEvmAddress(shareholder)) throw new Error("Invalid shareholder address");
  const token = tokenAddress ? padAddress(tokenAddress) : "0".repeat(64);
  return `${SPLITTER_SELECTORS.withdrawAll}${padAddress(shareholder)}${token}`;
}

export function encodeNoncesCall(ownerAddress) {
  if (!isValidEvmAddress(ownerAddress)) throw new Error("Invalid owner address");
  return `${SPLITTER_SELECTORS.nonces}${padAddress(ownerAddress)}`;
}

export function decodeUint256Hex(hex) {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

/**
 * Builds canonical EIP-712 typed data for StreamyAdminSplitter.setSharesMultiMeta.
 * Matches exact contract typehash order: (updates, nonce, deadline).
 */
export function buildSetSharesTypedData({ chainId, splitterAddress, updates, nonce, deadline }) {
  if (!isValidEvmAddress(splitterAddress)) {
    throw new Error("Invalid splitter address");
  }
  const normalizedUpdates = updates.map((u) => {
    if (!isValidEvmAddress(u.shareholder)) {
      throw new Error(`Invalid collaborator address: ${u.shareholder}`);
    }
    const shares = BigInt(u.shares);
    if (shares < 0n) throw new Error("Share count must be non-negative");
    return {
      shareholder: String(u.shareholder).trim(),
      shares: shares.toString(),
    };
  });

  return {
    domain: {
      name: "StreamyAdminSplitter",
      version: "1",
      chainId: Number(chainId),
      verifyingContract: String(splitterAddress).trim(),
    },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      HolderAndShares: [
        { name: "shareholder", type: "address" },
        { name: "shares", type: "uint256" },
      ],
      SetSharesMulti: [
        { name: "updates", type: "HolderAndShares[]" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "SetSharesMulti",
    message: {
      updates: normalizedUpdates,
      nonce: BigInt(nonce).toString(),
      deadline: BigInt(deadline).toString(),
    },
  };
}
