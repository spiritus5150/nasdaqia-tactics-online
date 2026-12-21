/**
 * Nasdaqia Tactics Online v1 — Local Hotseat Privacy Curtain
 * Conceals the tactical board between players when handing off a device.
 */

import React, { useRef } from 'react';
import { useGameStore } from '../state/gameStore';
import { useDialogA11y } from './useDialogA11y';

export const PrivacyCurtain: React.FC = () => {
  const { privacyCurtainOpen, dismissPrivacyCurtain, viewerPlayer } = useGameStore();
  const curtainCardRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open: privacyCurtainOpen,
    containerRef: curtainCardRef,
    disableEscape: true,
  });

  if (!privacyCurtainOpen) return null;

  const isP1 = viewerPlayer === 'p1';

  return (
    <div className="privacy-curtain" role="dialog" aria-modal="true" aria-label="Pass the device">
      <div ref={curtainCardRef} className={`privacy-curtain-card ${isP1 ? 'is-p1' : 'is-p2'}`}>
        <span className={`pill ${isP1 ? 'pill-p1' : 'pill-p2'}`} style={{ fontSize: '0.85rem', padding: '4px 12px' }}>
          <span className="pulse-dot" aria-hidden="true" />
          <span>{isP1 ? '▲ PLAYER 1' : '▼ PLAYER 2'} TURN READY</span>
        </span>
        <h2 className="font-display" style={{ margin: 0, fontSize: 'var(--type-h1)' }}>
          PASS DEVICE TO {isP1 ? 'PLAYER 1' : 'PLAYER 2'}
        </h2>
        <p className="text-secondary" style={{ maxWidth: 380, margin: 0, lineHeight: 1.45 }}>
          Board vision and concealed Forecast of War positions are hidden until you tap ready.
        </p>
        <button type="button" className="btn btn-cta btn-lg btn-touch" onClick={dismissPrivacyCurtain}>
          Reveal {isP1 ? 'P1' : 'P2'} Board
        </button>
      </div>
    </div>
  );
};
