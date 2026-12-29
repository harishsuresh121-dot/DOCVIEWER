import React from 'react';

export const DEFAULT_APP_LOGO = 'default';

export const APP_LOGOS = [
  { id: 'default', label: 'DOCVIEWER', src: '/logos/docviewer-logo-default.png' },
];

export default function AppLogo({ size = 32, className = '' }) {
  return (
    <img
      className={className}
      src="/logos/docviewer-logo-default.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable="false"
      style={{ objectFit: 'contain' }}
    />
  );
}
