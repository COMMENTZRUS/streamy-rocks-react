import { redirect } from "next/navigation";
import { getSession } from "../../../../lib/auth/session";
import { isStreamyAdmin } from "../../../../lib/auth/admin";
import {
  getChannelAvailableBalanceMicros,
  getRevenueForChannel,
  getSessionChannel,
  listPayouts,
} from "../../../../lib/db/repositories";
import { SplitterClaimPanel } from "../../../../components/SplitterClaimPanel";

function microsToUsd(micros) {
  return `$${(Number(micros || 0) / 1_000_000).toFixed(2)}`;
}

export default async function DashboardRevenuePage() {
  const session = await getSession();
  if (!session?.privyUserId) {
    redirect("/login");
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile) {
    redirect("/login");
  }

  const isAdmin = isStreamyAdmin(session.privyUserId);
  const [rows, payouts, availableMicros] = await Promise.all([
    getRevenueForChannel(profile.channel.id),
    listPayouts(profile.channel.id),
    getChannelAvailableBalanceMicros(profile.channel.id),
  ]);

  return (
    <section className="card">
      <h3 style={{ marginTop: 0 }}>Revenue ledger</h3>
      <p>
        Creator share is fixed at 20% of gross ad revenue per channel settlement. Available
        balance: <strong>{microsToUsd(availableMicros)}</strong>.
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <form action="/api/revenue/settle" method="post">
          <input type="hidden" name="channelId" value={profile.channel.id} />
          <button className="btn btn-primary" type="submit">Run Settlement</button>
        </form>
        <form action="/api/revenue/reconcile" method="post">
          <input type="hidden" name="channelId" value={profile.channel.id} />
          <button className="btn btn-secondary" type="submit">Reconcile with Panorama</button>
        </form>
      </div>
      <div style={{ marginTop: "1rem" }}>
        {rows.length === 0 ? (
          <p>No settlement rows yet.</p>
        ) : (
          <table width="100%">
            <thead>
              <tr>
                <th align="left">Period End</th>
                <th align="left">Gross</th>
                <th align="left">Creator (20%)</th>
                <th align="left">Platform</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{new Date(row.periodEnd || row.period_end).toLocaleString()}</td>
                  <td>{microsToUsd(row.grossMicros ?? row.gross_micros)}</td>
                  <td>{microsToUsd(row.creatorShareMicros ?? row.creator_share_micros)}</td>
                  <td>{microsToUsd(row.platformShareMicros ?? row.platform_share_micros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div style={{ marginTop: "1rem" }}>
        <h4>Payout requests</h4>
        <form action="/api/payouts" method="post" className="grid" style={{ maxWidth: 420 }}>
          <input type="hidden" name="channelId" value={profile.channel.id} />
          <input name="amountMicros" type="number" min="1" placeholder="Amount in micros" required />
          <input name="destination" placeholder="Wallet / account destination" />
          <button className="btn btn-secondary" type="submit">Request Payout</button>
        </form>
        {payouts.length === 0 ? <p>No payouts requested.</p> : (
          <ul>
            {payouts.map((payout) => (
              <li key={payout.id}>
                {microsToUsd(payout.amountMicros ?? payout.amount_micros)} - {payout.status}
                {" "}
                {isAdmin && payout.status === "pending" ? (
                  <>
                    <form action="/api/payouts" method="post" style={{ display: "inline", marginLeft: 8 }}>
                      <input type="hidden" name="action" value="execute" />
                      <input type="hidden" name="channelId" value={profile.channel.id} />
                      <input type="hidden" name="payoutId" value={payout.id} />
                      <button className="btn btn-secondary" type="submit">Mark Paid</button>
                    </form>
                    <form action="/api/payouts" method="post" style={{ display: "inline", marginLeft: 8 }}>
                      <input type="hidden" name="action" value="mark_failed" />
                      <input type="hidden" name="channelId" value={profile.channel.id} />
                      <input type="hidden" name="payoutId" value={payout.id} />
                      <button className="btn btn-secondary" type="submit">Mark Failed</button>
                    </form>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <SplitterClaimPanel channelId={profile.channel.id} />
    </section>
  );
}
