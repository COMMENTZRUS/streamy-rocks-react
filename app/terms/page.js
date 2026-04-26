import Link from "next/link";

export default function TermsPage() {
  return (
    <main className="container card">
      <h1 style={{ marginTop: 0 }}>Terms of Service</h1>
      <p>
        Placeholder terms. Replace with counsel-approved terms covering UGC, copyright, monetization, ad measurement,
        termination, and dispute resolution.
      </p>
      <p>
        <Link href="/">Home</Link>
      </p>
    </main>
  );
}
