"use client";

import { useState } from "react";
import { usePrivy } from "@privy-io/react-auth";

async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error("Failed to create session");
  }
}

function DemoLoginButton() {
  const [loading, setLoading] = useState(false);
  const run = async () => {
    setLoading(true);
    await createServerSession({
      privyUserId: `demo_${crypto.randomUUID()}`,
      email: "",
      wallet: "",
    });
    window.location.href = "/dashboard";
  };
  return (
    <button className="btn btn-primary" onClick={run} disabled={loading}>
      {loading ? "Signing in..." : "Continue in Demo Mode"}
    </button>
  );
}

function PrivyLoginButton() {
  const { login, authenticated, user, getAccessToken } = usePrivy();
  const [loading, setLoading] = useState(false);

  const run = async () => {
    setLoading(true);
    if (!authenticated) {
      await login();
    }
    const current = user;
    if (current?.id) {
      const accessToken = (await getAccessToken?.()) || "";
      await createServerSession({
        privyUserId: current.id,
        email: current.email?.address ?? "",
        wallet: current.wallet?.address ?? "",
        accessToken,
      });
      window.location.href = "/dashboard";
    }
    setLoading(false);
  };

  return (
    <button className="btn btn-primary" onClick={run} disabled={loading}>
      {loading ? "Connecting..." : "Login with Privy"}
    </button>
  );
}

export function LoginPanel() {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return <DemoLoginButton />;
  }
  return <PrivyLoginButton />;
}
