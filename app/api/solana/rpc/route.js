import { getSession } from "../../../../lib/auth/session";
import { handleSolanaRpcRequest } from "../../../../lib/solana/rpcProxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Same-origin / authenticated server-side Solana JSON-RPC proxy.
 * Routes browser Solana reads/sends through server-side Helius (`SOLANA_RPC_URL`)
 * with public RPC fallback, without exposing RPC API keys to browsers.
 */
export async function POST(req) {
  return handleSolanaRpcRequest(req, { getSession });
}
