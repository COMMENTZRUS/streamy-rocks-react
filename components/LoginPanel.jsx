"use client";

import { useCallback, useState } from "react";
import { useLogin, usePrivy } from "@privy-io/react-auth";

async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || "Failed to create session");
  }
}

function extractPrimaryWalletAddress(user) {
  if (user?.wallet?.address) return user.wallet.address;
  const linked = Array.isArray(user?.linkedAccounts) ? user.linkedAccounts : [];
  const solanaWallet = linked.find(
    (acc) => acc?.type === "wallet" && acc?.chainType === "solana" && acc?.address,
  );
  if (solanaWallet?.address) return solanaWallet.address;
  const anyWallet = linked.find((acc) => acc?.type === "wallet" && acc?.address);
  return anyWallet?.address ?? "";
}

function DemoLoginButton() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setLoading(true);
    setError("");
    try {
      await createServerSession({
        privyUserId: `demo_${crypto.randomUUID()}`,
        email: "",
        wallet: "",
      });
      window.location.href = "/dashboard";
    } catch (err) {
      setError(err?.message || "Failed to sign in.");
      setLoading(false);
    }
  };
  return (
    <div>
      <button className="btn btn-primary" onClick={run} disabled={loading}>
        {loading ? "Signing in..." : "Continue in Demo Mode"}
      </button>
      {error ? <p style={{ marginTop: "0.75rem", color: "#fca5a5" }}>{error}</p> : null}
    </div>
  );
}

function PrivyLoginButton() {
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const completeSession = useCallback(
    async (currentUser) => {
      if (!currentUser?.id) {
        setLoading(false);
        return;
      }
      try {
        const accessToken = (await getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: currentUser.id,
          email: currentUser.email?.address ?? "",
          wallet: extractPrimaryWalletAddress(currentUser),
          accessToken,
        });
        window.location.href = "/dashboard";
      } catch (err) {
        setError(err?.message || "Failed to establish creator session.");
        setLoading(false);
      }
    },
    [getAccessToken],
  );

  const { login } = useLogin({
    onComplete: ({ user: loggedInUser }) => {
      void completeSession(loggedInUser);
    },
    onError: (code) => {
      setLoading(false);
      if (code && code !== "exited_auth_flow") {
        setError("Sign-in did not complete. Please try again.");
      }
    },
  });

  const run = async () => {
    if (!ready) return;
    setLoading(true);
    setError("");
    if (authenticated && user?.id) {
      await completeSession(user);
      return;
    }
    login();
  };

  return (
    <div>
      <button className="btn btn-primary" onClick={run} disabled={!ready || loading}>
        {loading ? "Signing in..." : "Sign In"}
      </button>
      {error ? <p style={{ marginTop: "0.75rem", color: "#fca5a5" }}>{error}</p> : null}
    </div>
  );
}

export function LoginPanel() {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return <DemoLoginButton />;
  }
  return <PrivyLoginButton />;
}
