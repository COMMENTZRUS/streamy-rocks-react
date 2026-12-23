import { redirect } from "next/navigation";
import { getSession } from "../../../lib/auth/session";
import { getSessionChannel } from "../../../lib/db/repositories";

export default async function DashboardPage() {
  const session = await getSession();
  if (!session?.privyUserId) {
    redirect("/login");
  }
  const profile = await getSessionChannel(session.privyUserId);
  if (!profile) {
    redirect("/login");
  }
  const userId = profile.user.privyUserId || profile.user.privy_user_id || "unknown";

  return (
    <section className="card">
      <h3 style={{ marginTop: 0 }}>Welcome back</h3>
      <p>
        You are logged in as <code>{userId}</code>.
      </p>
      <p>
        Your channel slug is <code>{profile.channel.slug}</code>. Start by uploading your first video.
      </p>
    </section>
  );
}
