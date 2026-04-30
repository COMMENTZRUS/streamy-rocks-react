import { AuthButtons } from "../../components/AuthButtons";

export default function MarketingHome() {
  return (
    <main className="container grid">
      <section
        className="card marketing-reveal marketing-reveal-1"
        style={{ background: "#92f6b3", color: "#081019" }}
      >
        <h1 style={{ marginTop: 0, fontSize: "clamp(2rem, 6vw, 4rem)", lineHeight: 1 }}>
          Streamy.Rocks
          <br />
          Your videos flow from decentralized storage
        </h1>
        <p style={{ maxWidth: "56ch" }}>
          Streamy web extends streamy-os into the browser: creators launch channels,
          upload content, serve Panorama video ads, and receive 20% channel ad revenue.
        </p>
        <div style={{ marginTop: "1rem" }}>
          <AuthButtons />
        </div>
      </section>

      <section className="card marketing-reveal marketing-reveal-2">
        <h2 style={{ marginTop: 0 }}>The future of streaming is decentralized</h2>
        <p>
          This web app extends the Streamy TV vision with creator-owned channels,
          ad monetization, and payout reporting in a standalone repo.
        </p>
      </section>
    </main>
  );
}
