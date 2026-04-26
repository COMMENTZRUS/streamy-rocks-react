import './App.css'

function App() {
  return (
    <main className="site">
      <section className="hero">
        <div className="hero-card">
          <h1>Streamy.Rocks<br />Your videos<br />Flow from Decentralized<br />Storage</h1>
          <p>
            Dive into the future of video streaming with streamy.rocks.
            Decentralize your home theater with content straight from
            decentralized storage to your TV.
          </p>
          <div className="actions">
            <button type="button" className="btn dark">Start Streaming</button>
            <button type="button" className="btn accent">Pre-Order</button>
          </div>
        </div>
        <div className="hero-image" aria-hidden="true"></div>
      </section>

      <section className="panel mint">
        <h2>The Future of Streaming is Decentralized</h2>
        <div className="columns">
          <p>Why decentralized video? Supporting decentralized video platforms helps creators stay independent.</p>
          <p>It lets content move directly from creators to viewers without centralized gatekeepers.</p>
        </div>
      </section>

      <section className="panel dark">
        <h2>How Streamy Works: It&apos;s Not Rocket Science</h2>
        <ol>
          <li><strong>1</strong> Upload and Share Token Gated Video Files</li>
          <li><strong>2</strong> Find Videos by Hash</li>
          <li><strong>3</strong> Stream and Enjoy</li>
        </ol>
      </section>

      <section className="panel testimonials">
        <h2>What Our Users Are Saying</h2>
        <div className="cards">
          <article><h3>Sarah</h3><p>&quot;streamy.rocks enables immediate global distribution for documentary filmmakers.&quot;</p></article>
          <article><h3>Tim</h3><p>&quot;Finally, a streaming service that doesn&apos;t make me want to throw my router out the window.&quot;</p></article>
          <article><h3>Kevin</h3><p>&quot;My gaming stream is so smooth on Streamy, I can&apos;t sense any lag.&quot;</p></article>
        </div>
      </section>

      <section className="panel dark">
        <h2>The Streamy.Rocks Setup:</h2>
        <div className="setup">
          <div>1 Sign Up</div>
          <div>2 Run Streamy</div>
          <div>3 Stream</div>
          <div>4 Enjoy</div>
        </div>
      </section>

      <section className="panel mint cta">
        <h2>Ready to Rock with Streamy?</h2>
        <p>Join the decentralized video movement</p>
      </section>
    </main>
  )
}

export default App
