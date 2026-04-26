/**
 * Comma-separated Privy user IDs (`did:privy:...`) allowed to access `/admin` and admin APIs.
 * If unset or empty, admin surfaces stay locked (investor-grade default deny).
 */
export function isStreamyAdmin(privyUserId) {
  const raw = process.env.STREAMY_ADMIN_PRIVY_USER_IDS || "";
  if (!privyUserId || !raw.trim()) return false;
  const set = new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  return set.has(privyUserId);
}
