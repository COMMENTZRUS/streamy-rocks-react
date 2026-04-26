import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="container card">
      <h1 style={{ marginTop: 0 }}>Privacy</h1>
      <p>
        This page is a baseline investor-grade placeholder. Replace with counsel-approved text describing data
        categories, processors (Privy, Vercel, Neon, Panorama), retention, user rights, and contact.
      </p>
      <p>
        <Link href="/">Home</Link>
      </p>
    </main>
  );
}
