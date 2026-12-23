"use client";

import { PrivyProvider } from "@privy-io/react-auth";

const PRIVY_CLIENT_CONFIG = {
  loginMethods: ["wallet", "email", "google", "twitter"],
  appearance: {
    theme: "dark",
    accentColor: "#92f6b3",
    walletChainType: "ethereum-and-solana",
  },
  embeddedWallets: {
    ethereum: {
      createOnLogin: "users-without-wallets",
    },
    solana: {
      createOnLogin: "users-without-wallets",
    },
  },
};

export function AppProviders({ children }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

  if (!appId) {
    return children;
  }

  return (
    <PrivyProvider appId={appId} config={PRIVY_CLIENT_CONFIG}>
      {children}
    </PrivyProvider>
  );
}
