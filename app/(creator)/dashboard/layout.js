import { redirect } from "next/navigation";
import { getSession } from "../../../lib/auth/session";
import { getSessionChannel } from "../../../lib/db/repositories";

export default async function DashboardLayout({ children }) {
  const session = await getSession();
  if (!session?.privyUserId) {
    redirect("/login");
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile) {
    redirect("/login");
  }

  return (
    <main className="container grid">
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Creator Dashboard</h2>
        <p>Channel: <strong>{profile.channel.name}</strong></p>
        <p>
          <a href={`/c/${profile.channel.slug}`}>Public channel</a> ·{" "}
          <a href="/dashboard/videos">Videos</a> ·{" "}
          <a href="/dashboard/revenue">Revenue</a> ·{" "}
          <a href="/admin">Admin</a>
        </p>
      </section>
      {children}
    </main>
  );
}
