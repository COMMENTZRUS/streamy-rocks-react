"use client";

import { PrivyProvider } from "@privy-io/react-auth";

export function AppProviders({ children }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

  if (!appId) {
    return children;
  }

  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["wallet", "email", "google", "twitter"],
        appearance: {
          theme: "dark",
          accentColor: "#92f6b3",
        },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
