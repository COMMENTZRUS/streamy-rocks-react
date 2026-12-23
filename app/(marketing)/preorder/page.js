export default async function PreorderPage({ searchParams }) {
  const resolved = (await searchParams) || {};
  const submitted = resolved.submitted === "1";

  return (
    <main className="container">
      <section className="card">
        <h1 style={{ marginTop: 0 }}>Pre-order Streamy</h1>
        <p>
          Reserve your Streamy web + TV launch bundle. Early access creators get channel
          verification and monetization setup support.
        </p>
        {submitted ? (
          <p
            role="status"
            style={{
              padding: "0.75rem 1rem",
              borderRadius: 8,
              background: "rgba(16, 185, 129, 0.16)",
              border: "1px solid rgba(16, 185, 129, 0.45)",
            }}
          >
            Pre-order interest received! We&apos;ll email you when your Streamy bundle is ready.
          </p>
        ) : null}
        <form
          action="/api/preorder"
          method="post"
          className="grid"
          style={{ marginTop: "1rem", maxWidth: 520 }}
        >
          <input name="name" placeholder="Name" maxLength={120} required />
          <input type="email" name="email" placeholder="Email" maxLength={254} required />
          <input name="organization" placeholder="Channel / Brand name" maxLength={160} />
          <button className="btn btn-primary" type="submit">
            Submit Pre-order Interest
          </button>
        </form>
      </section>
    </main>
  );
}
