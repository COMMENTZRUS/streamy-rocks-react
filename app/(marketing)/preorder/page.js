export default function PreorderPage() {
  return (
    <main className="container">
      <section className="card">
        <h1 style={{ marginTop: 0 }}>Pre-order Streamy</h1>
        <p>
          Reserve your Streamy web + TV launch bundle. Early access creators get channel
          verification and monetization setup support.
        </p>
        <form
          action="/api/preorder"
          method="post"
          className="grid"
          style={{ marginTop: "1rem", maxWidth: 520 }}
        >
          <input name="name" placeholder="Name" required />
          <input type="email" name="email" placeholder="Email" required />
          <input name="organization" placeholder="Channel / Brand name" />
          <button className="btn btn-primary" type="submit">
            Submit Pre-order Interest
          </button>
        </form>
      </section>
    </main>
  );
}
