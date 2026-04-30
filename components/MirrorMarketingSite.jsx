import Link from "next/link";
import { MarketingHeroCard } from "./MarketingHeroCard";

export function MirrorMarketingSite() {
  return (
    <div className="mirror-site">
      <div className="mirror-hero-outer">
        <div className="marketing-page marketing-page--mirror-top">
          <MarketingHeroCard />
        </div>
      </div>

      <div className="mirror-scroll">
        <section className="mirror-section mirror-section--tight">
          <div className="mirror-container">
            <h2 className="mirror-h2">The future of streaming is decentralized</h2>
          </div>
        </section>

        <section className="mirror-section">
          <div className="mirror-container">
            <h2 className="mirror-h2">Why decentralized video?</h2>
            <p className="mirror-prose">
              Supporting decentralized video platforms helps protect creator independence and ensures content
              remains free from centralized control, giving viewers and creators more freedom in how they share
              and consume media.
            </p>
            <p className="mirror-prose mirror-prose--accent">
              We get it — change is scary. But so is running out of popcorn during the Ethereum film. Take the
              plunge and join streamers who have upgraded their home theater to run on decentralized rails.
            </p>
          </div>
        </section>

        <section className="mirror-section mirror-section--muted">
          <div className="mirror-container">
            <h2 className="mirror-h2">How Streamy works: it&apos;s not rocket science</h2>
            <ol className="mirror-steps">
              <li>
                <span className="mirror-step-num">1</span>
                <div>
                  <h3 className="mirror-h3">Upload and share token-gated video files</h3>
                  <p>
                    Streamy video content gets split into pieces and distributed across the network — fast,
                    resilient, and creator-controlled.
                  </p>
                </div>
              </li>
              <li>
                <span className="mirror-step-num">2</span>
                <div>
                  <h3 className="mirror-h3">Find videos by hash</h3>
                  <p>
                    When you hit play, streamy.rocks assembles the pieces back together — like a digital jigsaw
                    flowing straight to your screen.
                  </p>
                </div>
              </li>
              <li>
                <span className="mirror-step-num">3</span>
                <div>
                  <h3 className="mirror-h3">Stream and enjoy</h3>
                  <p>Sit back and watch as your video flows from creator to viewer.</p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section className="mirror-section">
          <div className="mirror-container">
            <h2 className="mirror-h2">What people are saying</h2>
            <div className="mirror-quotes">
              <blockquote className="mirror-quote">
                <p>
                  &ldquo;Streamy.rocks enables immediate global distribution for documentary filmmakers.&rdquo;
                </p>
                <footer>— Sarah, documentary enthusiast</footer>
              </blockquote>
              <blockquote className="mirror-quote">
                <p>
                  &ldquo;Finally, a streaming path that doesn&apos;t make me want to throw my router out the
                  window.&rdquo;
                </p>
                <footer>— Tim, tech</footer>
              </blockquote>
              <blockquote className="mirror-quote">
                <p>&ldquo;My gaming stream feels smooth — hard to sense lag.&rdquo;</p>
                <footer>— Kevin, gamer</footer>
              </blockquote>
            </div>
          </div>
        </section>

        <section className="mirror-section mirror-section--mint">
          <div className="mirror-container">
            <h2 className="mirror-h2 mirror-h2--dark">Streamy.Rocks</h2>
            <p className="mirror-prose mirror-prose--dark">
              Should algorithms decide who gets to see what? Imagine a world where your favorite creators can
              share content direct to the living room — without centralized streaming services in the middle.
            </p>
          </div>
        </section>

        <section className="mirror-section mirror-section--muted">
          <div className="mirror-container">
            <h2 className="mirror-h2">The Streamy.Rocks setup</h2>
            <ol className="mirror-setup">
              <li>
                <span className="mirror-setup-num">1</span> Sign up
              </li>
              <li>
                <span className="mirror-setup-num">2</span> Run Streamy
              </li>
              <li>
                <span className="mirror-setup-num">3</span> Stream
              </li>
              <li>
                <span className="mirror-setup-num">4</span> Enjoy
              </li>
            </ol>
          </div>
        </section>

        <section className="mirror-section mirror-cta">
          <div className="mirror-container mirror-container--center">
            <h2 className="mirror-h2">Ready to rock with Streamy?</h2>
            <p className="mirror-prose">Join the decentralized video movement.</p>
            <p className="mirror-shipping">Shipping spring 2025</p>
            <Link className="btn btn-primary mirror-cta-btn" href="/preorder">
              Pre-order here
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
