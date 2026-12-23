import net from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function isPrivateIpv4(ip) {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::" || ip === "::1") return true;
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice("::ffff:".length);
    if (net.isIPv4(tail)) return isPrivateIpv4(tail);
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateIpv4(v4);
    }
    return true;
  }
  const firstHextet = ip.split(":")[0] || "";
  const firstNum = parseInt(firstHextet, 16);
  if (!Number.isNaN(firstNum)) {
    // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast)
    if ((firstNum & 0xfe00) === 0xfc00) return true;
    if ((firstNum & 0xffc0) === 0xfe80) return true;
    if ((firstNum & 0xff00) === 0xff00) return true;
  }
  return false;
}

function isNumericOrEncodedIpHostname(hostname) {
  // Block single-integer / hex / octal IPv4 obfuscations like 2130706433, 0x7f000001, 0177.0.0.1
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) return true;
  const parts = hostname.split(".");
  if (parts.length > 1 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(p))) {
    return true;
  }
  return false;
}

function matchesHostAllowlist(hostname, allowlist) {
  if (!allowlist || allowlist.length === 0) return true;
  for (const rawEntry of allowlist) {
    const entry = String(rawEntry || "").trim().toLowerCase();
    if (!entry) continue;
    if (entry.startsWith(".")) {
      if (hostname.endsWith(entry) && hostname.length > entry.length) return true;
    } else if (hostname === entry || hostname.endsWith(`.${entry}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a URL is a safe public `https://` URL and blocks localhost, private IPs,
 * link-local/cloud metadata endpoints, credentials, and non-HTTPS schemes.
 */
export function isSafePublicHttpsUrl(value, { allowedHosts } = {}) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 2048) return false;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!hostname) return false;
  if (BLOCKED_HOSTNAMES.has(hostname)) return false;
  if (BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return false;

  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4) {
    if (isPrivateIpv4(hostname)) return false;
  } else if (ipVersion === 6) {
    if (isPrivateIpv6(hostname)) return false;
  } else if (isNumericOrEncodedIpHostname(hostname)) {
    return false;
  }

  if (!hostname.includes(".") && ipVersion === 0) {
    return false;
  }

  if (allowedHosts && allowedHosts.length > 0) {
    return matchesHostAllowlist(hostname, allowedHosts);
  }
  return true;
}

export function getAllowedMediaHosts() {
  const raw = String(process.env.STREAMY_ALLOWED_MEDIA_HOSTS || "").trim();
  if (!raw) return null;
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null;
}

export function isSafeMediaUrl(value) {
  const allowedHosts = getAllowedMediaHosts();
  return isSafePublicHttpsUrl(value, { allowedHosts });
}
