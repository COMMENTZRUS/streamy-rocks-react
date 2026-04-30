import { AuthButtons } from "../../components/AuthButtons";

export default function MarketingHome() {
  return (
    <main className="marketing-page">
      <div className="marketing-hero-card marketing-reveal marketing-reveal-1">
        <div className="marketing-hero-grid">
          <div className="marketing-hero-copy">
            <h1 className="marketing-hero-title">
              Streamy.Rocks
              <span className="marketing-hero-subtitle">
                Your videos flow from decentralized storage
              </span>
            </h1>
            <p className="marketing-hero-lede">
              Dive into the future of video streaming with streamy.rocks — decentralize your home
              theater with content straight from decentralized storage to your TV.
            </p>
            <div className="marketing-hero-ctas">
              <AuthButtons />
            </div>
          </div>

          <div className="marketing-hero-visual marketing-reveal marketing-reveal-2" aria-hidden="true">
            <div className="marketing-device">
              <div className="marketing-device-body">
                <span className="marketing-device-logo">streamy</span>
                <span className="marketing-device-tag">.rocks</span>
              </div>
              <p className="marketing-device-caption">From network to screen</p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
