import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './design-system.css';
import { I18nProvider } from './i18n';
import { Capacitor } from '@capacitor/core';

createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <App />
  </I18nProvider>,
);

// Restore user-imported fonts after first paint so the font engine and JSZip
// stay out of the critical startup path.
const hydrateFonts = () => import('./fontEngine').then((m) => m.hydrateImportedFonts()).catch(() => {});
if ('requestIdleCallback' in window) window.requestIdleCallback(hydrateFonts, { timeout: 1500 });
else setTimeout(hydrateFonts, 250);

// Recover once cleanly if a stale cached tab requests a deleted hashed chunk after a deploy.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'docviewer-preload-reload';
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    event.preventDefault();
    window.location.reload();
  }
});

if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
