/**
 * Comma-separated Privy user IDs (`did:privy:...`) allowed to access `/admin` and admin APIs.
 * If unset or empty, admin surfaces stay locked (investor-grade default deny).
 * Demo user IDs (`demo_*`) are always rejected even if mistakenly placed in the allowlist.
 */
export function isStreamyAdmin(privyUserId) {
  const id = String(privyUserId || "").trim();
  if (!id || id.startsWith("demo_")) return false;
  const raw = process.env.STREAMY_ADMIN_PRIVY_USER_IDS || "";
  if (!raw.trim()) return false;
  const set = new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && !s.startsWith("demo_")),
  );
  return set.has(id);
}
