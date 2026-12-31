/** @format */

import React, { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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

const formatDate = (dateValue) => {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(dateValue));
  } catch {
    return '—';
  }
};

export default function Home() {
  const navigate = useNavigate();
  const {
    user,
    isAuthenticated,
    handleLogout,
    getHistoryOfUser,
    addToUserHistory,
  } = useContext(AuthContext);

  const [meetingCode, setMeetingCode] = useState('');
  const [meetingTitle, setMeetingTitle] = useState('');
  const [joinError, setJoinError] = useState('');

  const [meetings, setMeetings] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      if (!isAuthenticated) {
        setMeetings([]);
        return;
      }
      setLoadingHistory(true);
      setHistoryError('');
      try {
        const data = await getHistoryOfUser();
        if (active) {
          setMeetings(data);
        }
      } catch (err) {
        if (active) {
          setHistoryError(
            err?.response?.data?.message || 'Could not load meeting history.'
          );
        }
      } finally {
        if (active) {
          setLoadingHistory(false);
        }
      }
    };
    loadHistory();
    return () => {
      active = false;
    };
  }, [isAuthenticated, getHistoryOfUser]);

  const enterRoom = async (code, title = '') => {
    const clean = code.trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(clean)) {
      setJoinError('Meeting codes must be 3–64 letters, numbers, hyphens, or underscores.');
      return;
    }
    setJoinError('');
    if (isAuthenticated) {
      try {
        await addToUserHistory(clean, title);
      } catch {
        // Never block joining a call if history logging fails
      }
    }
    navigate(`/${clean}`);
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    if (!meetingCode.trim()) {
      setJoinError('Enter a meeting code to join.');
      return;
    }
    enterRoom(meetingCode, meetingTitle.trim());
  };

  const handleStartNew = () => {
    enterRoom(generateRoomCode(), meetingTitle.trim() || 'Instant meeting');
  };

  const onSignOut = async () => {
    await handleLogout();
    navigate('/');
  };

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter(
      (m) =>
        m.meetingCode.toLowerCase().includes(q) ||
        (m.title && m.title.toLowerCase().includes(q))
    );
  }, [meetings, searchQuery]);

  return (
    <div>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand-wordmark" aria-label="meet.me home">
            <BrandLogo size={26} />
          </Link>

          <nav className="header-nav" aria-label="Workspace navigation">
            <Link to="/home">Dashboard</Link>
            <button type="button" onClick={handleStartNew}>
              New Room
            </button>
          </nav>

          <div className="header-action">
            {isAuthenticated ? (
              <button type="button" className="btn-secondary" onClick={onSignOut}>
                Sign out
              </button>
            ) : (
              <Link to="/auth" className="btn-primary">
                Sign in
              </Link>
            )}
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
          <nav className="mobile-nav-sheet" aria-label="Mobile workspace navigation">
            <Link to="/home" onClick={() => setMobileMenuOpen(false)}>
              Dashboard
            </Link>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleStartNew();
              }}
            >
              New Instant Room
            </button>
          </nav>
        )}
      </header>

      <main className="home-main">
        <section className="home-top-grid">
          <div className="home-hero-card">
            <div>
              <h1>
                {isAuthenticated && user?.name
                  ? `Welcome back, ${user.name.split(' ')[0]}`
                  : 'Start or join a meeting'}
              </h1>
              <p style={{ marginTop: 6 }}>
                Create an instant room link or jump into an existing session by
                entering its code below.
              </p>
            </div>

            <div className="field-group">
              <label htmlFor="meeting-title-input" className="field-label">
                Meeting label (optional)
              </label>
              <input
                id="meeting-title-input"
                type="text"
                className="text-input"
                placeholder="Design review, sprint standup..."
                value={meetingTitle}
                onChange={(e) => setMeetingTitle(e.target.value)}
                maxLength={100}
              />
            </div>

            <form className="home-join-row" onSubmit={handleJoinSubmit} noValidate>
              <input
                type="text"
                className="text-input mono"
                placeholder="Enter room code"
                aria-label="Meeting code"
                value={meetingCode}
                onChange={(e) => {
                  setMeetingCode(e.target.value);
                  if (joinError) setJoinError('');
                }}
              />
              <button type="submit" className="btn-primary">
                Join Room
              </button>
            </form>

            {joinError && <p className="inline-error">{joinError}</p>}

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleStartNew}
              >
                Create Instant Room
              </button>
            </div>
          </div>

          <div className="home-meta-card">
            <h2>Session details</h2>
            <p>
              {isAuthenticated
                ? `Signed in as ${user?.username}. Every room you create or join is saved in your history below.`
                : 'You are browsing as a guest. Sign in to save meeting labels and quickly rejoin past rooms.'}
            </p>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Active rooms use peer-to-peer WebRTC with STUN traversal and
              real-time room chat via Socket.IO.
            </p>
            {!isAuthenticated && (
              <div style={{ marginTop: 4 }}>
                <Link to="/auth" className="btn-secondary">
                  Sign in to save history
                </Link>
              </div>
            )}
          </div>
        </section>

        <section className="history-section">
          <div className="history-header">
            <h2>Meeting history</h2>
            {isAuthenticated && meetings.length > 0 && (
              <input
                type="search"
                className="text-input history-search"
                placeholder="Search code or label..."
                aria-label="Search meeting history"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            )}
          </div>

          <div className="history-table-wrap">
            {!isAuthenticated ? (
              <div className="history-empty">
                <p>Sign in to record and revisit your previous video rooms.</p>
                <Link to="/auth" className="btn-primary">
                  Sign in
                </Link>
              </div>
            ) : loadingHistory ? (
              <table className="history-table">
                <tbody>
                  {[0, 1, 2].map((i) => (
                    <tr key={i}>
                      <td style={{ width: '30%' }}>
                        <div className="skeleton-row" />
                      </td>
                      <td style={{ width: '30%' }}>
                        <div className="skeleton-row" />
                      </td>
                      <td style={{ width: '25%' }}>
                        <div className="skeleton-row" />
                      </td>
                      <td style={{ width: '15%' }}>
                        <div className="skeleton-row" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : historyError ? (
              <div className="history-empty">
                <p className="inline-error">{historyError}</p>
              </div>
            ) : filteredMeetings.length === 0 ? (
              <div className="history-empty">
                <p>
                  {searchQuery
                    ? 'No past meetings match your search.'
                    : 'No meetings yet. Start an instant room to see it listed here.'}
                </p>
                {!searchQuery && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleStartNew}
                  >
                    Create Instant Room
                  </button>
                )}
              </div>
            ) : (
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Room code</th>
                    <th>Label</th>
                    <th>Last joined</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMeetings.map((meeting) => (
                    <tr key={meeting.id || meeting.meetingCode}>
                      <td data-label="Room code" className="mono">{meeting.meetingCode}</td>
                      <td data-label="Label">{meeting.title || 'Untitled room'}</td>
                      <td
                        data-label="Last joined"
                        className="tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {formatDate(meeting.date)}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ minHeight: 36, padding: '6px 14px', fontSize: '0.825rem' }}
                          onClick={() => enterRoom(meeting.meetingCode, meeting.title)}
                        >
                          Rejoin
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
