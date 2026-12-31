/** @format */

import React, { useContext, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import CloseIcon from '@mui/icons-material/Close';
import { AuthContext } from '../contexts/AuthContext';
import BrandLogo from '../components/BrandLogo';
import '../App.css';

const generateRoomCode = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const segment = () =>
    Array.from({ length: 3 }, () =>
      chars[Math.floor(Math.random() * chars.length)]
    ).join('');
  return `${segment()}-${segment()}-${segment()}`;
};

const extractRoomCode = (input) => {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed);
      return parsed.pathname.split('/').filter(Boolean).pop() || '';
    }
  } catch {
    // Not a full URL, treat as room code
  }
  return trimmed.replace(/^\/+/, '');
};

export default function LandingPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useContext(AuthContext);
  const [roomInput, setRoomInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [imgFailed, setImgFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    const code = extractRoomCode(roomInput);
    if (!code) {
      setJoinError('Enter a room code or meeting link to join.');
      return;
    }
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(code)) {
      setJoinError('Room codes must be 3–64 letters, numbers, hyphens, or underscores.');
      return;
    }
    setJoinError('');
    navigate(`/${code}`);
  };

  const handleInstantCall = () => {
    navigate(`/${generateRoomCode()}`);
  };

  return (
    <div>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand-wordmark" aria-label="meet.me home">
            <BrandLogo size={26} />
          </Link>

          <nav className="header-nav" aria-label="Primary navigation">
            <a href="#capabilities">Capabilities</a>
            <a href="#workflow">How it works</a>
            <a href="#security">Security</a>
            <button type="button" onClick={handleInstantCall}>
              Guest Room
            </button>
          </nav>

          <div className="header-action">
            <Link
              to={isAuthenticated ? '/home' : '/auth'}
              className="btn-primary"
            >
              {isAuthenticated ? 'Dashboard' : 'Sign in'}
            </Link>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <CloseIcon sx={{ fontSize: 20 }} /> : <MenuIcon sx={{ fontSize: 20 }} />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav className="mobile-nav-sheet" aria-label="Mobile navigation">
            <a href="#capabilities" onClick={() => setMobileMenuOpen(false)}>
              Capabilities
            </a>
            <a href="#workflow" onClick={() => setMobileMenuOpen(false)}>
              How it works
            </a>
            <a href="#security" onClick={() => setMobileMenuOpen(false)}>
              Security
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleInstantCall();
              }}
            >
              Start Guest Room
            </button>
          </nav>
        )}
      </header>

      <main className="landing-main">
        <section className="hero-section">
          <div className="hero-copy">
            <div className="hero-kicker">
              <span>Browser-based WebRTC</span>
              <span aria-hidden="true">·</span>
              <span>No downloads</span>
              <span aria-hidden="true">·</span>
              <span>Guest friendly</span>
            </div>

            <h1 className="hero-headline">
              Video calls that start with a single link.
            </h1>

            <p className="hero-subcopy">
              Host peer-to-peer video meetings, share your screen, and message
              in real time directly from your browser. Share a room code and
              meet in seconds.
            </p>

            <form className="hero-join-form" onSubmit={handleJoinSubmit} noValidate>
              <input
                type="text"
                className="text-input mono"
                placeholder="Enter room code (e.g. abc-123-xyz)"
                aria-label="Room code or meeting link"
                value={roomInput}
                onChange={(e) => {
                  setRoomInput(e.target.value);
                  if (joinError) setJoinError('');
                }}
              />
              <button type="submit" className="btn-primary">
                Join Call
              </button>
            </form>

            {joinError && <p className="inline-error">{joinError}</p>}

            <div className="hero-secondary-row">
              <button
                type="button"
                className="text-link-button"
                onClick={handleInstantCall}
              >
                Start an instant room
              </button>
              <span aria-hidden="true" style={{ color: 'var(--border-strong)' }}>
                ·
              </span>
              <Link
                to={isAuthenticated ? '/home' : '/auth'}
                className="text-link-button"
              >
                {isAuthenticated ? 'Open meeting history' : 'Create free account'}
              </Link>
            </div>
          </div>

          <div className="hero-media-frame">
            {!imgFailed ? (
              <img
                src="/images/hero_videocall_studio.jpg"
                alt="Laptop on a sunlit desk showing a two-person video call"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
              />
            ) : (
              <div className="media-fallback">
                <VideocamOutlinedIcon sx={{ fontSize: 36 }} />
                <span>Direct browser-to-browser video meetings</span>
              </div>
            )}
          </div>
        </section>

        <section id="capabilities" className="section-band">
          <div className="section-header">
            <h2>Built for clear, uninterrupted conversations.</h2>
            <p>
              Every meeting runs directly between browsers over WebRTC, with
              signaling, chat, and device controls designed to stay out of the
              way.
            </p>
          </div>

          <div className="capabilities-grid">
            <article className="capability-row">
              <span className="capability-index">01</span>
              <h3>Peer-to-peer video and audio</h3>
              <p>
                Media streams travel directly between participants using WebRTC
                and STUN negotiation, keeping latency low for small team calls
                and catch-ups.
              </p>
            </article>

            <article className="capability-row">
              <span className="capability-index">02</span>
              <h3>Pre-call device check</h3>
              <p>
                Preview your camera, mute your microphone, and pick a display
                name in the lobby before stepping into any room.
              </p>
            </article>

            <article className="capability-row">
              <span className="capability-index">03</span>
              <h3>Screen sharing without drops</h3>
              <p>
                Share a window, tab, or full display mid-call using live track
                replacement so participants stay connected without reloading.
              </p>
            </article>

            <article className="capability-row">
              <span className="capability-index">04</span>
              <h3>Room chat and history</h3>
              <p>
                Exchange links and notes during the call with real-time Socket.IO
                messaging. Signed-in users can review and rejoin past rooms from
                their dashboard.
              </p>
            </article>
          </div>
        </section>

        <section id="workflow" className="section-band">
          <div className="section-header">
            <h2>Three steps from idea to live call.</h2>
          </div>

          <div className="workflow-grid">
            <div className="workflow-step">
              <span className="capability-index">01</span>
              <h3>Create a room</h3>
              <p>
                Generate a fresh room code from the homepage or your dashboard
                in one click.
              </p>
            </div>
            <div className="workflow-step">
              <span className="capability-index">02</span>
              <h3>Share the link</h3>
              <p>
                Copy the room URL from the lobby or call bar and send it to
                anyone you want to invite.
              </p>
            </div>
            <div className="workflow-step">
              <span className="capability-index">03</span>
              <h3>Meet in the browser</h3>
              <p>
                Toggle audio, video, screen share, or room chat at any time and
                leave cleanly when you wrap up.
              </p>
            </div>
          </div>
        </section>

        <section id="security" className="cta-band">
          <div>
            <h2>Designed with safe defaults.</h2>
            <p>
              Salted password hashing, expiring bearer sessions held in memory,
              rate-limited auth endpoints, and room-scoped WebRTC signaling.
            </p>
          </div>
          <div className="cta-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={handleInstantCall}
            >
              Try as Guest
            </button>
            <Link
              to={isAuthenticated ? '/home' : '/auth'}
              className="btn-primary"
            >
              {isAuthenticated ? 'Go to Dashboard' : 'Get Started'}
            </Link>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span>meet.me · Peer-to-peer WebRTC meetings</span>
          <div className="footer-links">
            <a href="#capabilities">Capabilities</a>
            <a href="#workflow">How it works</a>
            <a href="#security">Security</a>
            <Link to="/auth">Sign in</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}