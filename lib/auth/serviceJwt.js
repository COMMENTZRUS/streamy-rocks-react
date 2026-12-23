import crypto from "node:crypto";

const DEFAULT_ISSUER = "streamy-os";
const DEFAULT_SUBJECT = "streamy-web";
const DEFAULT_SCOPES = ["internal:write", "internal:read"];
const DEFAULT_TTL_SECONDS = 300; // 5 minutes

function base64UrlEncode(input) {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input);
  return buf.toString("base64url");
}

function base64UrlDecodeJson(segment) {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function getServiceJwtSecret() {
  return String(
    process.env.STREAMY_SERVICE_JWT_SECRET || process.env.SERVICE_JWT_SECRET || "",
  ).trim();
}

export function signServiceJwt({
  secret = getServiceJwtSecret(),
  issuer = DEFAULT_ISSUER,
  subject = DEFAULT_SUBJECT,
  role = "service",
  scope = DEFAULT_SCOPES,
  audience,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  nowSec = Math.floor(Date.now() / 1000),
} = {}) {
  const trimmedSecret = String(secret || "").trim();
  if (!trimmedSecret) {
    throw new Error("STREAMY_SERVICE_JWT_SECRET (or SERVICE_JWT_SECRET) is required to sign service JWTs");
  }
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: issuer,
    sub: subject,
    role,
    scope: Array.isArray(scope) ? scope : DEFAULT_SCOPES,
    iat: nowSec,
    exp: nowSec + Math.max(1, Math.floor(Number(ttlSeconds) || DEFAULT_TTL_SECONDS)),
    ...(audience ? { aud: audience } : {}),
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac("sha256", trimmedSecret)
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${signature}`;
}

export function verifyServiceJwt(
  token,
  {
    secret = getServiceJwtSecret(),
    issuer = DEFAULT_ISSUER,
    requiredScopes = [],
    nowSec = Math.floor(Date.now() / 1000),
  } = {},
) {
  const trimmedSecret = String(secret || "").trim();
  if (!trimmedSecret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return null;

  const [encodedHeader, encodedPayload, sig] = parts;
  const header = base64UrlDecodeJson(encodedHeader);
  if (!header || header.alg !== "HS256") return null;

  const expected = crypto
    .createHmac("sha256", trimmedSecret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  const payload = base64UrlDecodeJson(encodedPayload);
  if (!payload || typeof payload !== "object") return null;
  if (issuer && payload.iss !== issuer) return null;
  if (payload.role !== "service") return null;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;

  if (Array.isArray(requiredScopes) && requiredScopes.length > 0) {
    const tokenScopes = Array.isArray(payload.scope) ? payload.scope : [];
    if (!requiredScopes.every((s) => tokenScopes.includes(s))) {
      return null;
    }
  }
  return payload;
}

/**
 * Builds outbound inter-service auth headers for streamy-os backends.
 * Prefers HS256 Bearer JWT using `STREAMY_SERVICE_JWT_SECRET || SERVICE_JWT_SECRET`.
 * Falls back to `x-streamy-key` ONLY when no JWT secret is configured.
 */
export function buildServiceAuthHeaders({
  scope = DEFAULT_SCOPES,
  subject = DEFAULT_SUBJECT,
  audience,
  ttlSeconds = DEFAULT_TTL_SECONDS,
} = {}) {
  const jwtSecret = getServiceJwtSecret();
  if (jwtSecret) {
    const token = signServiceJwt({
      secret: jwtSecret,
      scope,
      subject,
      audience,
      ttlSeconds,
    });
    return { Authorization: `Bearer ${token}` };
  }
  const apiKey = String(process.env.STREAMY_SERVICE_API_KEY || "").trim();
  if (apiKey) {
    return { "x-streamy-key": apiKey };
  }
  return {};
}
