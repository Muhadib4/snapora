import "../../styles/home.css";

export default function HomePage() {
  return (
    <>
      <section className="home-hero" aria-labelledby="home-title">
        <div className="hero-copy">
          <p className="hero-context">Event capture for MACE 2027</p>
          <h1 id="home-title">Your event.<br />Your camera.</h1>
          <p className="hero-lead">
            Scan your event QR code to open the camera. Local captures stay on your device, and a copy uploads to the organizer's private gallery when connected.
          </p>
          <div className="hero-actions">
            <a className="button button-primary" href="#how-it-works">How to join an event</a>
          </div>
        </div>
        <div className="hero-device" role="img" aria-label="Snapora camera preview">
          <div className="device-top">
            <span>snapora</span>
            <span>Camera preview</span>
          </div>
          <div className="device-viewfinder">
            <span className="viewfinder-line horizontal" aria-hidden="true" />
            <span className="viewfinder-line vertical" aria-hidden="true" />
          </div>
          <div className="device-limits">
            <span><strong>10</strong> photos</span>
            <span><strong>3</strong> videos</span>
          </div>
        </div>
      </section>

      <section className="flow-section" id="how-it-works" aria-labelledby="flow-title">
        <div className="flow-heading">
          <p className="section-index">01 / Experience</p>
          <h2 id="flow-title">Capture, review, keep.</h2>
        </div>
        <ol className="flow-list">
          <li>
            <span>01</span>
            <h3>Scan the event QR code</h3>
            <p>It opens the camera for that event.</p>
          </li>
          <li>
            <span>02</span>
            <h3>Choose photo or video</h3>
            <p>The browser asks for camera access before preview starts.</p>
          </li>
          <li>
            <span>03</span>
            <h3>Keep a local copy</h3>
            <p>Review, download, or delete it. An event copy uploads to the organizer when connected.</p>
          </li>
        </ol>
      </section>
    </>
  );
}
