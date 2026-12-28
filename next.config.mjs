/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === "production";

function extractHttpsOrigin(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const u = new URL(value);
    if (u.protocol === "https:") return u.origin;
  } catch {
    // Ignore invalid env URL
  }
  return "";
}

const extraMediaOrigins = [
  extractHttpsOrigin(process.env.CLOUDFLARE_R2_PUBLIC_BASE_URL),
  extractHttpsOrigin(process.env.NEXT_PUBLIC_VIDEO_CDN_BASE_URL),
  process.env.BUNNY_STREAM_CDN_HOSTNAME
    ? extractHttpsOrigin(`https://${String(process.env.BUNNY_STREAM_CDN_HOSTNAME).replace(/^https?:\/\//i, "")}`)
    : "",
].filter(Boolean);

const extraRpcOrigins = [
  extractHttpsOrigin(process.env.NEXT_PUBLIC_ETH_RPC_URL),
  extractHttpsOrigin(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL),
  extractHttpsOrigin(process.env.NEXT_PUBLIC_BASE_RPC_URL),
  extractHttpsOrigin(process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL),
].filter(Boolean);

const mediaSrcOrigins = Array.from(
  new Set([
    "'self'",
    "blob:",
    "https://*.b-cdn.net",
    "https://*.cloudflarestream.com",
    "https://*.r2.dev",
    "https://*.public.blob.vercel-storage.com",
    "https://*.blob.vercel-storage.com",
    ...extraMediaOrigins,
    "https:",
  ]),
).join(" ");

const connectSrcOrigins = Array.from(
  new Set([
    "'self'",
    "https://auth.privy.io",
    "https://*.privy.io",
    "wss://*.privy.io",
    "https://*.rpc.privy.systems",
    "https://*.b-cdn.net",
    "https://video.bunnycdn.com",
    "https://*.cloudflarestream.com",
    "https://*.r2.dev",
    "https://*.r2.cloudflarestorage.com",
    "https://*.public.blob.vercel-storage.com",
    "https://*.blob.vercel-storage.com",
    "https://blob.vercel-storage.com",
    "https://www.commentprotocol.com",
    "https://panorama-market-api-production.up.railway.app",
    "https://ftdp-node-production.up.railway.app",
    "https://api.mainnet-beta.solana.com",
    "https://api.devnet.solana.com",
    "https://eth.llamarpc.com",
    "https://rpc.sepolia.org",
    "https://mainnet.base.org",
    "https://sepolia.base.org",
    ...extraMediaOrigins,
    ...extraRpcOrigins,
  ]),
).join(" ");

const cspDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"} https://auth.privy.io https://*.privy.io https://challenges.cloudflare.com https://www.commentprotocol.com https://fairtradedata.org`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  `media-src ${mediaSrcOrigins}`,
  `connect-src ${connectSrcOrigins}`,
  "frame-src 'self' https://auth.privy.io https://*.privy.io https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com https://www.commentprotocol.com",
  "worker-src 'self' blob:",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const nextConfig = {
  typedRoutes: false,
  webpack(config) {
    config.resolve = config.resolve || {};
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      // Optional peer dependency referenced by @privy-io/react-auth v3 for Farcaster mini-apps
      "@farcaster/mini-app-solana": false,
    };
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Content-Security-Policy", value: cspDirectives },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
