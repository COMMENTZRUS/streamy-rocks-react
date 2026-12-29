import Script from "next/script";
import "./globals.css";
import { AppProviders } from "../components/AppProviders";

export const metadata = {
  title: "Streamy Web",
  description: "Web companion for streamy-os with creator channels and monetization.",
};

export default function RootLayout({ children }) {
  const ftdpDeploymentId =
    process.env.NEXT_PUBLIC_FTDP_DEPLOYMENT_ID || "0xcfc0f64a64efd7f4d85bc95c29d3cbf8fa64e9cd9ad07856df8094b06f54050f";
  const ftdpSolanaWallet =
    process.env.NEXT_PUBLIC_FTDP_SOLANA_WALLET || "dga7yi2pqYoMghGa21GrikdGiHNXZirx9gKSHfGRFmr";

  return (
    <html lang="en">
      <body>
        <AppProviders>{children}</AppProviders>
        <Script
          src="https://fairtradedata.org/sdk/ftdp-snippet.js"
          strategy="afterInteractive"
        />
        <Script id="ftdp-init" strategy="afterInteractive">{`
          (function initFtdp() {
            var config = {
              endpoint: "https://ftdp-node-production.up.railway.app",
              deploymentId: ${JSON.stringify(ftdpDeploymentId)},
              namespace: "app.streamy.rocks",
              consentFlags: "11",
              payoutRail: "solana-usdc",
              contributorSolanaWallet: ${JSON.stringify(ftdpSolanaWallet)},
              autoCapture: { pageViews: true, clicks: true, scrollDepth: true, forms: true, cookies: true, ecommerce: true },
              compliance: {
                plan: "free-community",
                policyVersion: "2026-04",
                jurisdiction: "AUTO",
                defaultListSlug: "default-contacts"
              }
            };
            var initialized = false;
            function boot() {
              if (initialized) return true;
              if (window.FTDP && typeof window.FTDP.init === "function") {
                initialized = true;
                window.FTDP.init(config);
                return true;
              }
              return false;
            }
            if (boot()) return;
            var sdkScript = document.querySelector('script[src="https://fairtradedata.org/sdk/ftdp-snippet.js"]');
            if (sdkScript) {
              sdkScript.addEventListener("load", boot, { once: true });
            }
            var attempts = 0;
            var timer = setInterval(function () {
              attempts += 1;
              if (boot() || attempts >= 50) {
                clearInterval(timer);
              }
            }, 200);
          })();
        `}</Script>
      </body>
    </html>
  );
}
