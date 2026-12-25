/**
 * Nasdaqia Tactics Online v1 — Help & Keyboard Shortcuts Modal
 */

import React, { useRef } from 'react';
import { APP_VERSION_LABEL } from '../core';
import { useGameStore } from '../state/gameStore';
import { useDialogA11y } from './useDialogA11y';

const SHORTCUTS: ReadonlyArray<{ keys: string[]; desc: string }> = [
  { keys: ['1', '2', '3'], desc: 'Switch camera: Top-Down / 2.5D Orbit / Eye-Level' },
  { keys: ['Q', 'E'], desc: 'Rotate 2.5D camera smoothly (Right/Mid/Shift-drag or 2-finger twist)' },
  { keys: ['R'], desc: 'Reset 2.5D camera rotation back to 0° North' },
  { keys: ['L'], desc: 'Toggle Right Intel Rail Legend tab / drawer' },
  { keys: ['G'], desc: 'Select active Goddess / open Goddess drawer' },
  { keys: ['Tab'], desc: 'Cycle to next unacted ready unit' },
  { keys: ['Space'], desc: 'End Turn (when not inside a modal/input)' },
  { keys: ['U'], desc: 'Undo last Move (if unlocked)' },
  { keys: ['M'], desc: 'Mute / Unmute all audio' },
  { keys: ['Esc'], desc: 'Deselect unit, cancel skill target, or close overlay' },
  { keys: ['?'], desc: 'Open or close this Help reference' },
];

export const HelpModal: React.FC = () => {
  const { helpOpen, setHelpOpen, gameState } = useGameStore();
  const totalExchangePoints = gameState?.exchangePoints.length || 5;
  const modalCardRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open: helpOpen,
    onClose: () => setHelpOpen(false),
    containerRef: modalCardRef,
  });

  if (!helpOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setHelpOpen(false);
      }}
    >
      <div ref={modalCardRef} className="modal-card" style={{ maxWidth: 660 }}>
        <div className="modal-header">
          <div>
            <h2 id="help-modal-title" className="font-display" style={{ margin: 0, fontSize: '1.15rem' }}>
              HELP &amp; KEYBOARD SHORTCUTS
            </h2>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              Nasdaqia Tactics Online · {APP_VERSION_LABEL}
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => setHelpOpen(false)}
            aria-label="Close help"
          >
            ×
          </button>
        </div>

        <div className="modal-body">
          <section>
            <div className="rail-section-title" style={{ marginBottom: 6 }}>
              Keyboard Controls
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 6 }}>
              {SHORTCUTS.map((s) => (
                <div
                  key={s.keys.join('-')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    background: 'var(--surface-inset)',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--border-hairline)',
                    fontSize: 'var(--type-micro)',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                    {s.keys.map((k, idx) => (
                      <React.Fragment key={k}>
                        <kbd>{k}</kbd>
                        {idx < s.keys.length - 1 && <span className="text-muted">/</span>}
                      </React.Fragment>
                    ))}
                  </span>
                  <span className="text-secondary">{s.desc}</span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="rail-section-title" style={{ marginBottom: 6 }}>
              Core Canon Rules Cheat Sheet
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)', fontSize: 'var(--type-ui)', display: 'flex', flexDirection: 'column', gap: 5 }}>
              <li><strong>Three Flanks &amp; CP:</strong> Units spend 1 CP in their primary flank. Crossing a flank divider incurs a <strong>+3 MOV toll</strong> (waived by Alpha Bot / Metaverse Pivot).</li>
              <li><strong>Zero Counterattacks:</strong> Attacks deal one-way damage only. Check the Zero-Click Forecast before clicking!</li>
              <li><strong>Terrain Cover:</strong> <code>Grove</code> = +1 DEF / -10% Hit vs Ranged &amp; Siege. <code>Rubble</code> = +2 DEF / -15% Hit vs Ranged &amp; Siege. Melee ignores cover Hit penalty. <code>Road</code> = 1 MOV + <strong>+1 bonus MOV</strong> when starting on Road.</li>
              <li><strong>High Ground (^):</strong> 2 MOV to climb/exit. Ranged/SF/Siege/Range 2+ gain +1 Range &amp; +5% Hit from above; melee units must demolish the 2-HP structure (collapse deals 35% Max HP + 1T Stun).</li>
              <li><strong>Exchange Points ($):</strong> {`Sticky Capture: +1 Hype when taken (max once per Exchange Point per player per round). Hold all ${totalExchangePoints} for 3 consecutive turns for Market Monopoly.`}</li>
              <li><strong>Victory:</strong> KO the enemy Goddess (Hostile Takeover), hold all {totalExchangePoints} Exchange Points for 3 consecutive turns (Market Monopoly), or win the 4-level Market Close tiebreaker.</li>
              <li><strong>Closing Bell (Final 4 Rounds):</strong> All units gain <strong>+1 ATK</strong>, <strong>+4% Crit</strong>, and <strong>all healing is disabled</strong>.</li>
              <li><strong>Hyperscale Form (10H, 0 CP):</strong> Max 12 Hype, grants +2 ATK, +2 DEF, +1 MOV, and -1H Goddess skill costs (min 1H). Reverts at 0H on turns after activation grace.</li>
            </ul>
          </section>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary btn-touch" onClick={() => setHelpOpen(false)}>
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
