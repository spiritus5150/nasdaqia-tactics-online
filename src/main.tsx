/**
 * Nasdaqia Tactics Online v1 — Entry Point
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import './styles/layout.css';
import './styles/screens.css';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount element "#root" not found');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Self-healing lazy-chunk recovery if a stale mobile tab requests an older hashed chunk after a deploy
const RELOAD_GUARD_KEY = 'nasdaqia_last_auto_reload_ms';
const safeAutoReloadOnce = (): void => {
  try {
    const now = Date.now();
    const prev = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (now - prev < 15000) return;
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
  } catch {
    // Proceed even if sessionStorage is unavailable
  }
  window.location.reload();
};

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    safeAutoReloadOnce();
  });
}

// Register minimal offline shell Service Worker in production with updateViaCache: 'none'
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        safeAutoReloadOnce();
      }
    });

    void navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        void reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) {
            void reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {
        // Offline SW registration optional in local previews
      });
  });
}
