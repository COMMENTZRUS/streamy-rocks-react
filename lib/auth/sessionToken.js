import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "streamy_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const DEV_FALLBACK_SECRET = "dev_streamy_secret_change_me_32bytes_min";

export function getSessionSecret() {
  const configured = String(process.env.SESSION_SECRET || "");
  if (process.env.NODE_ENV === "production") {
    if (!configured || Buffer.byteLength(configured, "utf8") < 32) {
      throw new Error(
        "SESSION_SECRET must be set to at least 32 bytes when NODE_ENV=production",
      );
    }
    return configured;
  }
  return configured || DEV_FALLBACK_SECRET;
}

export function signSessionToken(
  payload,
  { nowSec = Math.floor(Date.now() / 1000), ttlSeconds = SESSION_TTL_SECONDS } = {},
) {
  const secret = getSessionSecret();
  const body = {
    ...payload,
    iat: nowSec,
    exp: nowSec + Math.max(1, Math.floor(Number(ttlSeconds) || SESSION_TTL_SECONDS)),
  };
  const raw = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(raw).digest("base64url");
  return `${raw}.${sig}`;
}

export function verifySessionToken(
  token,
  { nowSec = Math.floor(Date.now() / 1000) } = {},
) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const [raw, sig] = parts;
  const secret = getSessionSecret();
  const expected = crypto.createHmac("sha256", secret).update(raw).digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp) || parsed.exp <= nowSec) {
    return null;
  }
  if (typeof parsed.iat !== "number" || !Number.isFinite(parsed.iat)) {
    return null;
  }
  return parsed;
}
