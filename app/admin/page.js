import Link from "next/link";
import { getSession } from "../../lib/auth/session";
import { isStreamyAdmin } from "../../lib/auth/admin";
import { listChannels, listAdEvents, listContentReports } from "../../lib/db/repositories";

export default async function AdminPage() {
  const session = await getSession();
  const allow = (process.env.STREAMY_ADMIN_PRIVY_USER_IDS || "").trim();
  if (!allow) {
    return (
      <main className="container grid">
        <section className="card">
          <h1 style={{ marginTop: 0 }}>Admin locked</h1>
          <p>
            Set <code>STREAMY_ADMIN_PRIVY_USER_IDS</code> to a comma-separated list of Privy user IDs (same values as{" "}
            <code>privyUserId</code> in your session) to enable moderation and channel controls.
          </p>
          <p>
            <Link href="/">Home</Link>
          </p>
        </section>
      </main>
    );
  }
  if (!session?.privyUserId || !isStreamyAdmin(session.privyUserId)) {
    return (
      <main className="container grid">
        <section className="card">
          <h1 style={{ marginTop: 0 }}>Forbidden</h1>
          <p>Your account is not allow-listed for admin access.</p>
          <p>
            <Link href="/">Home</Link>
          </p>
        </section>
      </main>
    );
  }

  const channels = await listChannels();
  const events = await listAdEvents();
  const reports = await listContentReports(200);
  const suspicious = events.filter((e) => e.revenueMicros > 1_000_000).length;

  return (
    <main className="container grid">
      <section className="card">
        <h1 style={{ marginTop: 0 }}>Admin Controls</h1>
        <p>Moderation, trust & safety queue, and traffic-quality signals.</p>
        <p>
          <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
        </p>
      </section>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Channel moderation</h2>
        {channels.length === 0 ? (
          <p>No channels yet.</p>
        ) : (
          <ul>
            {channels.map((channel) => (
              <li key={channel.id} style={{ marginBottom: 8 }}>
                {channel.name} ({channel.status})
                <form action="/api/admin/channel-status" method="post" style={{ display: "inline", marginLeft: 8 }}>
                  <input type="hidden" name="channelId" value={channel.id} />
                  <input type="hidden" name="status" value={channel.status === "active" ? "disabled" : "active"} />
                  <button className="btn btn-secondary" type="submit">
                    {channel.status === "active" ? "Disable" : "Re-enable"}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Content reports</h2>
        {reports.length === 0 ? (
          <p>No reports yet.</p>
        ) : (
          <ul style={{ paddingLeft: "1.1rem" }}>
            {reports.map((r) => (
              <li key={r.id} style={{ marginBottom: 12 }}>
                <strong>{r.status}</strong> · {r.target_type} <code>{r.target_id}</code>
                <div style={{ opacity: 0.9 }}>{r.reason}</div>
                {r.notes ? <div style={{ fontSize: "0.85rem" }}>{r.notes}</div> : null}
                <div style={{ fontSize: "0.8rem", opacity: 0.75 }}>{r.created_at || r.createdAt}</div>
                {r.status === "open" ? (
                  <form action="/api/admin/report-status" method="post" style={{ marginTop: 6 }}>
                    <input type="hidden" name="reportId" value={r.id} />
                    <input type="hidden" name="status" value="reviewed" />
                    <button className="btn btn-secondary" type="submit">
                      Mark reviewed
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Risk monitor</h2>
        <p>Total ad events: {events.length}</p>
        <p>High-value events flagged: {suspicious}</p>
        <p>Rule of thumb: investigate bursts, repeated viewer sessions, and improbable completion rates.</p>
      </section>
    </main>
  );
}
