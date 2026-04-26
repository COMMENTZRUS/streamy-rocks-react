import { LoginPanel } from "../../components/LoginPanel";
import { getPrivyConfigSummary } from "../../lib/auth/privy";

export default function LoginPage() {
  const summary = getPrivyConfigSummary();
  return (
    <main className="container">
      <section className="card">
        <h1 style={{ marginTop: 0 }}>Creator Login</h1>
        <p>
          Sign in to create your channel, upload videos, and monetize with Panorama ads.
        </p>
        <div style={{ marginTop: "1rem" }}>
          <LoginPanel />
        </div>
        {!summary.appIdConfigured && (
          <p style={{ marginTop: "1rem", opacity: 0.85 }}>
            Privy is not configured (`NEXT_PUBLIC_PRIVY_APP_ID` missing). Demo login is enabled.
          </p>
        )}
      </section>
    </main>
  );
}
