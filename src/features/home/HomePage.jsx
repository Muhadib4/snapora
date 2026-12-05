import { Link } from "react-router-dom";
import "../../styles/home.css";

export default function HomePage() {
  return (
    <>
      <section className="home-hero" aria-labelledby="home-title">
        <div className="hero-copy">
          <p className="hero-context">Event capture for MACE 2027</p>
          <h1 id="home-title">Your event.<br />Your camera.</h1>
          <p className="hero-lead">
            Open Snapora, capture the moment, and keep every photo or video on your device.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" to="/capture">Open camera</Link>
            <a className="button button-secondary" href="#how-it-works">View the flow</a>
          </div>
        </div>
        <div className="hero-device" role="img" aria-label="Snapora camera preview">
          <div className="device-top">
            <span>snapora</span>
            <span>Live preview</span>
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
            <h3>Open the event camera</h3>
            <p>Use the QR code or event link on your phone.</p>
          </li>
          <li>
            <span>02</span>
            <h3>Choose photo or video</h3>
            <p>The browser asks for camera access before preview starts.</p>
          </li>
          <li>
            <span>03</span>
            <h3>Keep it on your device</h3>
            <p>Review, download, or delete from your local gallery.</p>
          </li>
        </ol>
      </section>
    </>
  );
}
