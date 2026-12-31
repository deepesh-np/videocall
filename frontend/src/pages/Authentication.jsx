/** @format */

import React, { useContext, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import { AuthContext } from '../contexts/AuthContext';
import BrandLogo from '../components/BrandLogo';
import '../App.css';

export default function Authentication() {
  const navigate = useNavigate();
  const { handleRegister, handleLogin } = useContext(AuthContext);

  const [formState, setFormState] = useState(0); // 0 = Sign In, 1 = Sign Up
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const switchMode = (nextMode) => {
    setFormState(nextMode);
    setError('');
    setMessage('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const cleanUsername = username.trim();
    const cleanName = name.trim();

    if (formState === 1 && cleanName.length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (cleanUsername.length < 3) {
      setError('Username must be at least 3 characters long.');
      return;
    }
    if (formState === 1 && password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (formState === 0) {
        await handleLogin(cleanUsername, password);
        navigate('/home');
      } else {
        const result = await handleRegister(cleanName, cleanUsername, password);
        setMessage(result || 'Account created. You can now sign in.');
        setName('');
        setPassword('');
        setFormState(0);
      }
    } catch (err) {
      const serverMessage =
        err?.response?.data?.message ||
        err?.message ||
        'Something went wrong. Please try again.';
      setError(serverMessage);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-layout">
      <aside className="auth-visual-panel">
        {!imgFailed ? (
          <img
            src="/images/auth_workspace_backdrop.jpg"
            alt="Quiet studio meeting room with natural daylight"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="media-fallback" style={{ color: '#cbd5e1' }}>
            <VideocamOutlinedIcon sx={{ fontSize: 40 }} />
          </div>
        )}
        <div className="auth-visual-scrim">
          <h2>Clear conversations from anywhere.</h2>
          <p>
            Save your recent meeting rooms, rejoin past sessions in one click,
            or invite teammates straight into your browser.
          </p>
        </div>
      </aside>

      <main className="auth-form-panel">
        <div className="auth-card">
          <Link to="/" className="auth-back-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span>←</span>
            <BrandLogo size={22} />
          </Link>

          <div className="auth-heading">
            <h1>{formState === 0 ? 'Sign in' : 'Create account'}</h1>
            <p>
              {formState === 0
                ? 'Access your dashboard and saved meeting history.'
                : 'Set up your profile to track and rejoin rooms.'}
            </p>
          </div>

          <div className="segmented-control" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={formState === 0}
              className={`segmented-btn ${formState === 0 ? 'active' : ''}`}
              onClick={() => switchMode(0)}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={formState === 1}
              className={`segmented-btn ${formState === 1 ? 'active' : ''}`}
              onClick={() => switchMode(1)}
            >
              Sign Up
            </button>
          </div>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {formState === 1 && (
              <div className="field-group">
                <label htmlFor="auth-fullname" className="field-label">
                  Full name
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  className="text-input"
                  placeholder="Aarav Mehta"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                />
              </div>
            )}

            <div className="field-group">
              <label htmlFor="auth-username" className="field-label">
                Username
              </label>
              <input
                id="auth-username"
                type="text"
                className="text-input"
                placeholder="aarav.mehta"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="auth-password" className="field-label">
                Password
              </label>
              <div className="password-input-wrap">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  className="text-input"
                  placeholder={formState === 1 ? 'At least 8 characters' : 'Enter your password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={formState === 0 ? 'current-password' : 'new-password'}
                  required
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <VisibilityOffOutlinedIcon sx={{ fontSize: 18 }} />
                  ) : (
                    <VisibilityOutlinedIcon sx={{ fontSize: 18 }} />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {message && (
              <p className="form-success" role="status">
                {message}
              </p>
            )}

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%', marginTop: 4 }}
              disabled={submitting}
            >
              {submitting
                ? formState === 0
                  ? 'Signing in...'
                  : 'Creating account...'
                : formState === 0
                  ? 'Sign In'
                  : 'Create Account'}
            </button>
          </form>

          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Just joining a meeting?{' '}
            <Link to="/" style={{ color: 'var(--accent)', fontWeight: 500 }}>
              Enter a room code as guest
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}