import "./globals.css";
import { AppProviders } from "../components/AppProviders";

export const metadata = {
  title: "Streamy Web",
  description: "Web companion for streamy-os with creator channels and monetization.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
