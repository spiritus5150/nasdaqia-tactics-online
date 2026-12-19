/**
 * Nasdaqia Tactics Online v1 — Entry Point
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import './styles/layout.css';
import './styles/screens.css';
import { registerNasdaqiaAI } from './ai';
import { registerNasdaqiaNetplay } from './net';
import { App } from './App';

registerNasdaqiaAI();
registerNasdaqiaNetplay();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount element "#root" not found');
}

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Register lightweight offline Service Worker in production builds when available
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline SW registration optional in local previews
    });
  });
}
