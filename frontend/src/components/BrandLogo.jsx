/** @format */

import React from 'react';

export default function BrandLogo({ variant = 'light', size = 24 }) {
  const isDarkSurface = variant === 'dark';
  const tileFill = isDarkSurface ? '#1e3a5f' : '#0f4c81';
  const ringStroke = '#ffffff';

  return (
    <span className="brand-lockup">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="brand-logo-mark"
      >
        <rect width="32" height="32" rx="8" fill={tileFill} />
        <circle cx="12.75" cy="16" r="5.75" stroke={ringStroke} strokeWidth="2.25" />
        <circle cx="19.25" cy="16" r="5.75" stroke={ringStroke} strokeWidth="2.25" strokeOpacity="0.88" />
        <circle cx="16" cy="16" r="1.5" fill="#93c5fd" />
      </svg>
      <span className="brand-lockup-text">
        meet<span className="brand-dot">.</span>me
      </span>
    </span>
  );
}
